// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite reads OpenCode's native SQLite database read-only.
import * as NodeSqlite from "node:sqlite";

import type { ProviderImportModelSuggestion } from "@t3tools/contracts";
import {
  ProviderImportDriverError,
  type ProviderImportChatMessage,
  type ProviderImportChatRecord,
  type ProviderImportDiscoveredChatMeta,
  type ProviderImporter,
} from "@t3tools/provider-core/server/importer";
import {
  capImportMessages,
  deriveImportTitle,
  discoverAgentFileInventory,
  discoverSkillInventory,
  epochMsToIso,
  isWithinImportWindow,
  matchesImportWorkspace,
} from "@t3tools/provider-core/server/importer-utils";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { OpenCodeSettings } from "../settings.ts";

const MAX_OPENCODE_SESSIONS = 1500;
const MAX_OPENCODE_MESSAGES_PER_SESSION = 5000;

const OpenCodeJsonConfig = Schema.Struct({
  model: Schema.optionalKey(Schema.String),
});
const decodeOpenCodeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(OpenCodeJsonConfig));

function resolveOpenCodeDataDirsSync(
  environment: NodeJS.ProcessEnv,
  homeDir: string,
  platform: NodeJS.Platform,
  path: Path.Path,
): ReadonlyArray<string> {
  const configured = environment["OPENCODE_DATA_DIR"]
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured && configured.length > 0) {
    return configured.map((root) => path.resolve(expandHomePath(root, homeDir)));
  }
  const dirs: Array<string> = [];
  const dataHome = environment["XDG_DATA_HOME"]?.trim();
  if (dataHome && path.isAbsolute(dataHome)) {
    dirs.push(path.join(dataHome, "opencode"));
  } else {
    dirs.push(path.join(homeDir, ".local", "share", "opencode"));
  }
  if (platform === "win32") {
    const localAppData = environment["LOCALAPPDATA"]?.trim();
    const appData = environment["APPDATA"]?.trim();
    if (localAppData) dirs.push(path.join(localAppData, "opencode"));
    if (appData) dirs.push(path.join(appData, "opencode"));
  }
  return [...new Set(dirs.map((dir) => path.resolve(dir)))];
}

function resolveOpenCodeConfigDirsSync(
  environment: NodeJS.ProcessEnv,
  homeDir: string,
  platform: NodeJS.Platform,
  path: Path.Path,
): ReadonlyArray<string> {
  const configured = environment["OPENCODE_CONFIG_DIR"]?.trim();
  if (configured) {
    return [path.resolve(expandHomePath(configured, homeDir))];
  }
  const dirs: Array<string> = [];
  const configHome = environment["XDG_CONFIG_HOME"]?.trim();
  if (configHome && path.isAbsolute(configHome)) {
    dirs.push(path.join(configHome, "opencode"));
  } else {
    dirs.push(path.join(homeDir, ".config", "opencode"));
  }
  if (platform === "win32" && environment["APPDATA"]?.trim()) {
    dirs.push(path.join(environment["APPDATA"].trim(), "opencode"));
  }
  return [...new Set(dirs.map((dir) => path.resolve(dir)))];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isSqliteLockError(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : String(cause);
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(message);
}

interface ParsedOpenCodeSessionMeta {
  readonly id: string;
  readonly cwd: string;
  readonly title: string;
  readonly createdAtMs: number | null;
  readonly updatedAtMs: number | null;
  readonly schemaVersion: "v1" | "v2";
}

function extractTextFromJsonPayload(raw: string): {
  readonly role: "user" | "assistant" | null;
  readonly text: string;
  readonly model: string | null;
  readonly createdAtMs: number | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { role: null, text: "", model: null, createdAtMs: null };
  }
  const obj = asRecord(parsed);
  const rawRole = asString(obj.role);
  const role = rawRole === "user" || rawRole === "assistant" ? rawRole : null;
  const modelRef = asRecord(obj.model);
  const model =
    asString(modelRef.id) || asString(modelRef.modelID) || asString(obj.modelID) || null;
  const timeObj = asRecord(obj.time);
  const createdAtMs = asNumber(timeObj.created);

  const textParts: Array<string> = [];
  if (typeof obj.text === "string" && obj.text.trim().length > 0) {
    textParts.push(obj.text.trim());
  }
  if (typeof obj.content === "string" && obj.content.trim().length > 0) {
    textParts.push(obj.content.trim());
  } else if (Array.isArray(obj.content)) {
    for (const part of obj.content) {
      const p = asRecord(part);
      if (
        (p.type === "text" || p.type === "input_text" || p.type === "output_text") &&
        typeof p.text === "string"
      ) {
        const trimmed = p.text.trim();
        if (trimmed.length > 0) textParts.push(trimmed);
      }
    }
  }
  if (Array.isArray(obj.parts)) {
    for (const part of obj.parts) {
      const p = asRecord(part);
      if (p.type === "text" && typeof p.text === "string") {
        const trimmed = p.text.trim();
        if (trimmed.length > 0) textParts.push(trimmed);
      }
    }
  }
  return { role, text: textParts.join("\n").trim(), model, createdAtMs };
}

function extractTextFromPartData(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "";
  }
  const obj = asRecord(parsed);
  if (obj.type === "text" && typeof obj.text === "string") return obj.text.trim();
  return "";
}

function readSessionsFromDb(dbPath: string): ReadonlyArray<ParsedOpenCodeSessionMeta> {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 100");
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => asString((row as Record<string, unknown>).name)),
    );
    const sessions: Array<ParsedOpenCodeSessionMeta> = [];
    const seen = new Set<string>();

    const columnsOf = (table: string) =>
      new Set(
        db
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((row) => asString((row as Record<string, unknown>).name)),
      );

    // OpenCode 2.x schema: session_v2
    if (tables.has("session_v2")) {
      const cols = columnsOf("session_v2");
      const dirCol = cols.has("directory") ? "directory" : cols.has("cwd") ? "cwd" : null;
      if (cols.has("id") && dirCol !== null) {
        const titleExpr = cols.has("title") ? "title" : "NULL AS title";
        const createdExpr = cols.has("time_created") ? "time_created" : "NULL AS time_created";
        const updatedExpr = cols.has("time_updated") ? "time_updated" : "NULL AS time_updated";
        const rows = db
          .prepare(
            `SELECT id, ${dirCol} AS cwd, ${titleExpr}, ${createdExpr}, ${updatedExpr}
             FROM session_v2
             ORDER BY COALESCE(time_updated, time_created, 0) DESC
             LIMIT ?`,
          )
          .all(MAX_OPENCODE_SESSIONS);
        for (const rawRow of rows) {
          const row = asRecord(rawRow);
          const id = asString(row.id);
          const cwd = asString(row.cwd);
          if (!id || !cwd || seen.has(id)) continue;
          seen.add(id);
          sessions.push({
            id,
            cwd,
            title: deriveImportTitle(asString(row.title), "Untitled session"),
            createdAtMs: asNumber(row.time_created),
            updatedAtMs: asNumber(row.time_updated) ?? asNumber(row.time_created),
            schemaVersion: "v2",
          });
        }
      }
    }

    // OpenCode 1.x schema: session
    if (tables.has("session")) {
      const cols = columnsOf("session");
      const dirCol = cols.has("directory") ? "directory" : cols.has("cwd") ? "cwd" : null;
      if (cols.has("id") && dirCol !== null) {
        const titleExpr = cols.has("title") ? "title" : "NULL AS title";
        const createdExpr = cols.has("time_created") ? "time_created" : "NULL AS time_created";
        const updatedExpr = cols.has("time_updated") ? "time_updated" : "NULL AS time_updated";
        const rows = db
          .prepare(
            `SELECT id, ${dirCol} AS cwd, ${titleExpr}, ${createdExpr}, ${updatedExpr}
             FROM session
             ORDER BY COALESCE(time_updated, time_created, 0) DESC
             LIMIT ?`,
          )
          .all(MAX_OPENCODE_SESSIONS);
        for (const rawRow of rows) {
          const row = asRecord(rawRow);
          const id = asString(row.id);
          const cwd = asString(row.cwd);
          if (!id || !cwd || seen.has(id)) continue;
          seen.add(id);
          sessions.push({
            id,
            cwd,
            title: deriveImportTitle(asString(row.title), "Untitled session"),
            createdAtMs: asNumber(row.time_created),
            updatedAtMs: asNumber(row.time_updated) ?? asNumber(row.time_created),
            schemaVersion: "v1",
          });
        }
      }
    }

    return sessions;
  } finally {
    db.close();
  }
}

const OPENCODE_DB_FILE_PATTERN = /^opencode(?:-[a-zA-Z0-9_-]+)?\.db$/;
const MAX_OPENCODE_CONFIG_BYTES = 256 * 1024;

function readMessagesForSessionFromOpenDb(
  db: NodeSqlite.DatabaseSync,
  tables: ReadonlySet<string>,
  session: ParsedOpenCodeSessionMeta,
  fallbackIso: string,
): {
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly model: string | null;
} {
  const table =
    session.schemaVersion === "v2" && tables.has("session_message")
      ? "session_message"
      : tables.has("message")
        ? "message"
        : null;
  if (table === null) return { messages: [], model: null };

  const cols = new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => asString((row as Record<string, unknown>).name)),
  );
  if (!cols.has("session_id") || !cols.has("data")) return { messages: [], model: null };

  const idExpr = cols.has("id") ? "id" : "rowid AS id";
  const typeExpr = cols.has("type") ? "type" : "NULL AS type";
  const createdExpr = cols.has("time_created") ? "time_created" : "NULL AS time_created";
  const orderBy = cols.has("seq")
    ? "seq ASC, rowid ASC"
    : cols.has("time_created")
      ? "time_created ASC, rowid ASC"
      : "rowid ASC";

  const msgRows = db
    .prepare(
      `SELECT ${idExpr}, ${typeExpr}, ${createdExpr}, data
         FROM ${table}
         WHERE session_id = ?
         ORDER BY ${orderBy}
         LIMIT ?`,
    )
    .all(session.id, MAX_OPENCODE_MESSAGES_PER_SESSION);

  // Optional OpenCode 1.x `part` table carrying message text chunks.
  const partsByMessageId = new Map<string, Array<string>>();
  if (tables.has("part")) {
    const partCols = new Set(
      db
        .prepare("PRAGMA table_info(part)")
        .all()
        .map((row) => asString((row as Record<string, unknown>).name)),
    );
    if (partCols.has("message_id") && partCols.has("data") && partCols.has("session_id")) {
      const partRows = db
        .prepare(
          "SELECT message_id, data FROM part WHERE session_id = ? ORDER BY rowid ASC LIMIT ?",
        )
        .all(session.id, MAX_OPENCODE_MESSAGES_PER_SESSION * 4);
      for (const rawPart of partRows) {
        const part = asRecord(rawPart);
        const messageId = asString(part.message_id);
        const partText = extractTextFromPartData(asString(part.data));
        if (!messageId || partText.length === 0) continue;
        const bucket = partsByMessageId.get(messageId) ?? [];
        bucket.push(partText);
        partsByMessageId.set(messageId, bucket);
      }
    }
  }

  const messages: Array<ProviderImportChatMessage> = [];
  let model: string | null = null;
  for (const rawRow of msgRows) {
    const row = asRecord(rawRow);
    const id = asString(row.id);
    const extracted = extractTextFromJsonPayload(asString(row.data));
    const rowType = asString(row.type);
    const role = extracted.role ?? (rowType === "user" || rowType === "assistant" ? rowType : null);
    if (role === null) continue;
    if (extracted.model) model = extracted.model;
    const partTexts = partsByMessageId.get(id) ?? [];
    const text = (partTexts.length > 0 ? partTexts.join("\n") : extracted.text).trim();
    if (text.length === 0) continue;
    const tsMs = extracted.createdAtMs ?? asNumber(row.time_created) ?? session.updatedAtMs;
    messages.push({
      role,
      text,
      createdAt: epochMsToIso(tsMs, fallbackIso),
    });
  }
  return { messages, model };
}

function readMatchedChatRecordsFromDb(
  dbPath: string,
  matchedSessions: ReadonlyArray<ParsedOpenCodeSessionMeta>,
  nowMs: number,
  fallbackIso: string,
): ReadonlyArray<ProviderImportChatRecord> {
  if (matchedSessions.length === 0) return [];
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 100");
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => asString((row as Record<string, unknown>).name)),
    );
    const records: Array<ProviderImportChatRecord> = [];
    for (const session of matchedSessions) {
      const updatedMs = session.updatedAtMs ?? nowMs;
      const extracted = readMessagesForSessionFromOpenDb(db, tables, session, fallbackIso);
      if (extracted.messages.length === 0) continue;
      const capped = capImportMessages(extracted.messages);
      const firstUser = capped.messages.find((msg) => msg.role === "user")?.text;
      records.push({
        sessionId: session.id,
        nativeThreadId: session.id,
        resumability: "native",
        resumeCursor: { sessionId: session.id },
        cwd: session.cwd,
        worktreePath: null,
        worktreeBranch: null,
        title: session.title !== "Untitled session" ? session.title : deriveImportTitle(firstUser),
        model: extracted.model,
        createdAt: epochMsToIso(session.createdAtMs ?? updatedMs, fallbackIso),
        updatedAt: epochMsToIso(updatedMs, fallbackIso),
        messages: capped.messages,
        omittedMessageCount: capped.omittedMessageCount,
        filePath: dbPath,
        sourceFingerprint: `opencode:${session.id}:${updatedMs}`,
      });
    }
    return records;
  } finally {
    db.close();
  }
}

const listOpenCodeDbFiles = Effect.fn("openCodeImporter.listDbFiles")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
  const matched = entries.filter((name) => OPENCODE_DB_FILE_PATTERN.test(name)).toSorted();
  const dbPaths: Array<string> = [];
  for (const name of matched) {
    const dbPath = path.join(dir, name);
    const stat = yield* fs.stat(dbPath).pipe(Effect.option);
    if (Option.isSome(stat) && stat.value.type === "File") {
      dbPaths.push(dbPath);
    }
  }
  return dbPaths;
});

export const openCodeImporter: ProviderImporter<OpenCodeSettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "native",
    discoversSkillsInventory: true,
    suggestsModelPreferences: true,
    hostAppLockName: "OpenCode",
  },

  resolveHomes: Effect.fn("openCodeImporter.resolveHomes")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    return resolveOpenCodeDataDirsSync(ctx.environment, homeDir, platform, path);
  }),

  discover: Effect.fn("openCodeImporter.discover")(function* (ctx, options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const fallbackIso = DateTime.formatIso(yield* DateTime.now);
    const dataDirs = resolveOpenCodeDataDirsSync(ctx.environment, homeDir, platform, path);
    const configDirs = resolveOpenCodeConfigDirsSync(ctx.environment, homeDir, platform, path);

    const chats: Array<ProviderImportDiscoveredChatMeta> = [];
    let truncated = false;
    let lockedRemediation = false;

    const seenSessionIds = new Set<string>();
    for (const dir of dataDirs) {
      const dbPaths = yield* listOpenCodeDbFiles(dir);
      for (const dbPath of dbPaths) {
        const stat = yield* fs.stat(dbPath).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "File") continue;

        const sessions = yield* Effect.try({
          try: () => readSessionsFromDb(dbPath),
          catch: (cause) =>
            new ProviderImportDriverError({
              driver: "opencode",
              stage: "discover",
              category: isSqliteLockError(cause) ? "locked" : "parse",
              ...(isSqliteLockError(cause) ? { appName: "OpenCode" } : {}),
              cause,
            }),
        }).pipe(
          Effect.catch((error) => {
            if (error.category === "locked") lockedRemediation = true;
            return Effect.succeed<ReadonlyArray<ParsedOpenCodeSessionMeta>>([]);
          }),
        );

        if (sessions.length >= MAX_OPENCODE_SESSIONS) truncated = true;
        const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
          Option.getOrElse(() => nowMs),
        );
        for (const session of sessions) {
          if (seenSessionIds.has(session.id)) continue;
          const updatedMs = session.updatedAtMs ?? mtimeMs;
          if (!isWithinImportWindow(updatedMs, nowMs, options.windowDays)) continue;
          seenSessionIds.add(session.id);
          chats.push({
            sessionId: session.id,
            cwd: session.cwd,
            title: session.title,
            model: null,
            updatedAt: epochMsToIso(updatedMs, fallbackIso),
            resumability: "native",
            worktreeBranch: null,
            filePath: dbPath,
            sourceFingerprint: `opencode:${session.id}:${updatedMs}`,
          });
        }
      }
    }

    const skills = yield* discoverSkillInventory(
      configDirs.map((dir) => path.join(dir, "skills")),
      "user",
    );
    const agents = yield* discoverAgentFileInventory(
      configDirs.map((dir) => path.join(dir, "agents")),
      "user",
    );

    const modelSuggestions: Array<ProviderImportModelSuggestion> = [];
    const seenSuggestionIds = new Set<string>();
    for (const dir of configDirs) {
      const configPath = path.join(dir, "opencode.json");
      const stat = yield* fs.stat(configPath).pipe(Effect.option);
      if (
        Option.isNone(stat) ||
        stat.value.type !== "File" ||
        Number(stat.value.size) > MAX_OPENCODE_CONFIG_BYTES
      ) {
        continue;
      }
      const raw = yield* fs.readFileString(configPath).pipe(Effect.orElseSucceed(() => ""));
      if (!raw) continue;
      const decoded = decodeOpenCodeConfig(raw);
      if (Option.isNone(decoded)) continue;
      const modelSlug = decoded.value.model?.trim();
      if (modelSlug && modelSlug.length > 0) {
        const id = `opencode:favorite:${ctx.instanceId}:${modelSlug}`;
        if (seenSuggestionIds.has(id)) continue;
        seenSuggestionIds.add(id);
        modelSuggestions.push({
          id,
          instanceId: ctx.instanceId,
          driver: ctx.driverKind,
          kind: "favorite_model",
          modelSlug,
          modelName: modelSlug,
          alreadyApplied: false,
        });
      }
    }

    return {
      chats,
      inventory: [...skills, ...agents],
      modelSuggestions,
      truncated,
      ...(lockedRemediation
        ? { remediation: { kind: "quit_app" as const, appName: "OpenCode" } }
        : {}),
    };
  }),

  readChats: (ctx, request) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const homeDir = yield* HostProcess.HomeDirectory;
        const platform = yield* HostProcess.Platform;
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const fallbackIso = DateTime.formatIso(yield* DateTime.now);
        const sessionFilter =
          request.sessionIds !== undefined && request.sessionIds.length > 0
            ? new Set(request.sessionIds)
            : null;
        const dataDirs = resolveOpenCodeDataDirsSync(ctx.environment, homeDir, platform, path);

        const records: Array<ProviderImportChatRecord> = [];
        const seenSessionIds = new Set<string>();
        for (const dir of dataDirs) {
          const dbPaths = yield* listOpenCodeDbFiles(dir);
          for (const dbPath of dbPaths) {
            const sessions = yield* Effect.try({
              try: () => readSessionsFromDb(dbPath),
              catch: (cause) =>
                new ProviderImportDriverError({
                  driver: "opencode",
                  stage: "read_chats",
                  category: isSqliteLockError(cause) ? "locked" : "parse",
                  ...(isSqliteLockError(cause) ? { appName: "OpenCode" } : {}),
                  cause,
                }),
            });

            const matched = sessions.filter((session) => {
              if (seenSessionIds.has(session.id)) return false;
              if (!matchesImportWorkspace(session.cwd, request, homeDir, path)) return false;
              if (sessionFilter !== null && !sessionFilter.has(session.id)) return false;
              const updatedMs = session.updatedAtMs ?? nowMs;
              return isWithinImportWindow(updatedMs, nowMs, request.windowDays);
            });
            for (const session of matched) seenSessionIds.add(session.id);

            const dbRecords = yield* Effect.try({
              try: () => readMatchedChatRecordsFromDb(dbPath, matched, nowMs, fallbackIso),
              catch: (cause) =>
                new ProviderImportDriverError({
                  driver: "opencode",
                  stage: "read_chats",
                  category: isSqliteLockError(cause) ? "locked" : "parse",
                  ...(isSqliteLockError(cause) ? { appName: "OpenCode" } : {}),
                  cause,
                }),
            });
            records.push(...dbRecords);
          }
        }
        return Stream.fromIterable(records);
      }),
    ),
};

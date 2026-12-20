// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite and node:url read native Antigravity session metadata read-only.
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import type { AntigravitySettings } from "@t3tools/contracts";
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
  discoverSkillInventory,
  epochMsToIso,
  isWithinImportWindow,
  matchesImportWorkspace,
  normalizeIsoTimestamp,
} from "@t3tools/provider-core/server/importer-utils";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { protoFields } from "../acp/AntigravityChildWork.ts";
import {
  antigravityUserSkillDirectories,
  resolveAntigravityUserHome,
} from "./AntigravitySkills.ts";

const MAX_ANTIGRAVITY_CONVERSATIONS = 500;
const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024;
const MAX_METADATA_BLOB_BYTES = 1024 * 1024;
const TRAJECTORY_WORKSPACES = 1;
const WORKSPACE_URI = 1;
const TRAJECTORY_WORKSPACE_URIS = 7;

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function resolveAntigravityDataRootsSync(
  environment: NodeJS.ProcessEnv,
  homeDir: string,
  platform: NodeJS.Platform,
  path: Path.Path,
): ReadonlyArray<string> {
  const userHome = resolveAntigravityUserHome(platform, environment, homeDir);
  const configured = environment["ANTIGRAVITY_DATA_DIR"]
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const defaults = [
    ...["antigravity", "antigravity-cli", "antigravity-ide", "antigravity-backup"].map((name) =>
      path.join(userHome, ".gemini", name),
    ),
    path.join(userHome, ".config", "antigravity"),
  ];
  return [
    ...new Set(
      (configured && configured.length > 0 ? configured : defaults).map((root) =>
        path.resolve(expandHomePath(root, userHome)),
      ),
    ),
  ];
}

function isSqliteLockError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i.test(message);
}

function decodeUtf8Safe(bytes: Uint8Array): string | null {
  try {
    return utf8Decoder.decode(bytes).trim();
  } catch {
    return null;
  }
}

function readWorkspacePathsFromConversationDb(dbPath: string): {
  readonly paths: ReadonlyArray<string>;
  readonly locked: boolean;
} {
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 100");
    const hasMeta =
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trajectory_metadata_blob'",
        )
        .get() !== undefined;
    if (!hasMeta) return { paths: [], locked: false };
    const rows = db
      .prepare("SELECT data FROM trajectory_metadata_blob WHERE length(data) <= ? LIMIT 2")
      .all(MAX_METADATA_BLOB_BYTES);
    const uris: Array<string> = [];
    for (const row of rows) {
      if (
        row === null ||
        typeof row !== "object" ||
        !("data" in row) ||
        !(row.data instanceof Uint8Array)
      ) {
        continue;
      }
      for (const [field, value] of protoFields(row.data)) {
        if (field === TRAJECTORY_WORKSPACES) {
          for (const [nestedField, nestedValue] of protoFields(value)) {
            if (nestedField !== WORKSPACE_URI) continue;
            const uri = decodeUtf8Safe(nestedValue);
            if (uri && uri.startsWith("file://")) uris.push(uri);
          }
        } else if (field === TRAJECTORY_WORKSPACE_URIS) {
          const uri = decodeUtf8Safe(value);
          if (uri && uri.startsWith("file://")) uris.push(uri);
        }
      }
    }
    const paths: Array<string> = [];
    for (const uri of uris) {
      try {
        paths.push(NodeURL.fileURLToPath(uri));
      } catch {
        continue;
      }
    }
    return { paths: [...new Set(paths)], locked: false };
  } catch (error) {
    return { paths: [], locked: isSqliteLockError(error) };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors on failed read-only handle
    }
  }
}

const USER_REQUEST_PATTERN = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/;
const ADDITIONAL_METADATA_PATTERN = /<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g;
/** Model lines that are scheduler or system chatter, not something the assistant said. */
const NON_CONVERSATION_PREFIX = /^\s*<(?:SYSTEM_MESSAGE|WAITING_FOR_MESSAGES)>/;

/**
 * One transcript line as a conversation turn, or null when it is not one. Antigravity writes
 * `USER_INPUT` (the prompt, wrapped in `<USER_REQUEST>` with an `<ADDITIONAL_METADATA>` block after
 * it) and `PLANNER_RESPONSE` (the model's reply). Tool output (`GENERIC`), system lines and errors
 * are skipped. The generic `role` / `text` shape is still accepted.
 */
function readTranscriptTurn(
  record: Record<string, unknown>,
): { readonly role: "user" | "assistant"; readonly text: string } | null {
  const kind =
    typeof record.type === "string"
      ? record.type
      : typeof record.role === "string"
        ? record.role
        : "";
  const raw =
    typeof record.content === "string"
      ? record.content
      : typeof record.text === "string"
        ? record.text
        : "";
  if (kind === "USER_INPUT") {
    const request =
      USER_REQUEST_PATTERN.exec(raw)?.[1] ?? raw.replace(ADDITIONAL_METADATA_PATTERN, "");
    const text = request.trim();
    return text.length > 0 ? { role: "user", text } : null;
  }
  if (kind === "PLANNER_RESPONSE") {
    const text = raw.trim();
    return text.length > 0 && !NON_CONVERSATION_PREFIX.test(text)
      ? { role: "assistant", text }
      : null;
  }
  const role =
    kind === "user" || kind === "user_message"
      ? "user"
      : kind === "assistant" || kind === "model" || kind === "assistant_message"
        ? "assistant"
        : null;
  const text = raw.trim();
  return role !== null && text.length > 0 ? { role, text } : null;
}

function parseAntigravityTranscriptJsonl(
  raw: string,
  fallbackIso: string,
): {
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly omittedMessageCount: number;
  readonly cwd: string | null;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
} | null {
  const allMessages: Array<ProviderImportChatMessage> = [];
  let cwd: string | null = null;
  let createdAt: string | null = null;
  let updatedAt: string | null = null;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) continue;
    const record = parsed as Record<string, unknown>;
    if (cwd === null && typeof record.cwd === "string" && record.cwd.trim().length > 0) {
      cwd = record.cwd.trim();
    }
    const turn = readTranscriptTurn(record);
    if (turn === null) continue;
    const { role, text } = turn;
    const ts = normalizeIsoTimestamp(record.created_at ?? record.timestamp, fallbackIso);
    if (createdAt === null) createdAt = ts;
    updatedAt = ts;
    allMessages.push({ role, text, createdAt: ts });
  }
  if (allMessages.length === 0) return null;
  const capped = capImportMessages(allMessages);
  const firstUser = capped.messages.find((msg) => msg.role === "user")?.text;
  return {
    messages: capped.messages,
    omittedMessageCount: capped.omittedMessageCount,
    cwd,
    title: deriveImportTitle(firstUser),
    createdAt: createdAt ?? fallbackIso,
    updatedAt: updatedAt ?? fallbackIso,
  };
}

/**
 * Passive read-only importer for standalone Antigravity profiles.
 * Reads `conversations/<id>.db` workspace metadata and `brain/<id>/.system_generated/logs/transcript.jsonl`
 * transcripts as portable handoffs without touching or symlinking outside T3's managed profile.
 */
export const antigravityImporter: ProviderImporter<AntigravitySettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "portable_handoff",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },

  resolveHomes: Effect.fn("antigravityImporter.resolveHomes")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    return resolveAntigravityDataRootsSync(ctx.environment, homeDir, platform, path);
  }),

  discover: Effect.fn("antigravityImporter.discover")(function* (ctx, options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const fallbackIso = DateTime.formatIso(yield* DateTime.now);
    const roots = resolveAntigravityDataRootsSync(ctx.environment, homeDir, platform, path);
    const chats: Array<ProviderImportDiscoveredChatMeta> = [];
    const seen = new Set<string>();
    let truncated = false;
    let lockedDbDetected = false;

    for (const root of roots) {
      const brainDir = path.join(root, "brain");
      const convIds = yield* fs.readDirectory(brainDir).pipe(Effect.orElseSucceed(() => []));
      for (const convId of convIds) {
        if (chats.length >= MAX_ANTIGRAVITY_CONVERSATIONS) {
          truncated = true;
          break;
        }
        if (seen.has(convId)) continue;
        const transcriptPath = path.join(
          brainDir,
          convId,
          ".system_generated",
          "logs",
          "transcript.jsonl",
        );
        const stat = yield* fs.stat(transcriptPath).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "File") continue;
        if (Number(stat.value.size) === 0 || Number(stat.value.size) > MAX_TRANSCRIPT_BYTES) {
          continue;
        }
        const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
          Option.getOrElse(() => nowMs),
        );
        if (!isWithinImportWindow(mtimeMs, nowMs, options.windowDays)) continue;

        const raw = yield* fs.readFileString(transcriptPath).pipe(Effect.orElseSucceed(() => ""));
        const parsed = parseAntigravityTranscriptJsonl(raw, epochMsToIso(mtimeMs, fallbackIso));
        if (parsed === null) continue;

        const dbPath = path.join(root, "conversations", `${convId}.db`);
        const dbResult = yield* Effect.sync(() => readWorkspacePathsFromConversationDb(dbPath));
        if (dbResult.locked) lockedDbDetected = true;
        const cwd = dbResult.paths[0] ?? parsed.cwd;
        if (!cwd) continue;
        seen.add(convId);

        chats.push({
          sessionId: convId,
          cwd,
          title: parsed.title,
          model: null,
          updatedAt: parsed.updatedAt,
          resumability: "portable_handoff",
          worktreeBranch: null,
          filePath: transcriptPath,
          sourceFingerprint: `antigravity:${convId}:${Number(stat.value.size)}:${mtimeMs}`,
        });
      }
    }

    const userHome = resolveAntigravityUserHome(platform, ctx.environment, homeDir);
    const geminiHome = ctx.environment["GEMINI_HOME"]?.trim()
      ? path.resolve(expandHomePath(ctx.environment["GEMINI_HOME"].trim(), userHome))
      : path.join(userHome, ".gemini");
    const inventory = yield* discoverSkillInventory(
      antigravityUserSkillDirectories(path, geminiHome),
      "user",
    );

    return {
      chats,
      inventory,
      modelSuggestions: [],
      truncated,
      ...(lockedDbDetected && chats.length === 0
        ? { remediation: { kind: "quit_app" as const, appName: "Antigravity" } }
        : {}),
    };
  }),

  readChats: (ctx, request) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const homeDir = yield* HostProcess.HomeDirectory;
        const platform = yield* HostProcess.Platform;
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const fallbackIso = DateTime.formatIso(yield* DateTime.now);
        const sessionFilter =
          request.sessionIds !== undefined && request.sessionIds.length > 0
            ? new Set(request.sessionIds)
            : null;
        const roots = resolveAntigravityDataRootsSync(ctx.environment, homeDir, platform, path);

        const records: Array<ProviderImportChatRecord> = [];
        const seen = new Set<string>();

        for (const root of roots) {
          const brainDir = path.join(root, "brain");
          const convIds = yield* fs.readDirectory(brainDir).pipe(Effect.orElseSucceed(() => []));
          for (const convId of convIds) {
            if (seen.has(convId)) continue;
            if (sessionFilter !== null && !sessionFilter.has(convId)) continue;
            const transcriptPath = path.join(
              brainDir,
              convId,
              ".system_generated",
              "logs",
              "transcript.jsonl",
            );
            const stat = yield* fs.stat(transcriptPath).pipe(Effect.option);
            if (Option.isNone(stat) || stat.value.type !== "File") continue;
            if (Number(stat.value.size) === 0 || Number(stat.value.size) > MAX_TRANSCRIPT_BYTES) {
              continue;
            }
            const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
              Option.getOrElse(() => nowMs),
            );
            if (!isWithinImportWindow(mtimeMs, nowMs, request.windowDays)) continue;

            const raw = yield* fs.readFileString(transcriptPath).pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderImportDriverError({
                    driver: "antigravity",
                    stage: "read_chats",
                    category: "io",
                    cause,
                  }),
              ),
            );
            const parsed = parseAntigravityTranscriptJsonl(raw, epochMsToIso(mtimeMs, fallbackIso));
            if (parsed === null) continue;

            const dbPath = path.join(root, "conversations", `${convId}.db`);
            const dbResult = yield* Effect.sync(() => readWorkspacePathsFromConversationDb(dbPath));
            const cwd = dbResult.paths[0] ?? parsed.cwd;
            if (!cwd || !matchesImportWorkspace(cwd, request, homeDir, path)) continue;
            seen.add(convId);

            records.push({
              sessionId: convId,
              nativeThreadId: convId,
              resumability: "portable_handoff",
              cwd,
              worktreePath: null,
              worktreeBranch: null,
              title: parsed.title,
              model: null,
              createdAt: parsed.createdAt,
              updatedAt: parsed.updatedAt,
              messages: parsed.messages,
              omittedMessageCount: parsed.omittedMessageCount,
              filePath: transcriptPath,
              sourceFingerprint: `antigravity:${convId}:${Number(stat.value.size)}:${mtimeMs}`,
            });
          }
        }
        return Stream.fromIterable(records);
      }),
    ),
};

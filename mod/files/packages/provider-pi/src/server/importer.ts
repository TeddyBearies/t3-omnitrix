import type {
  ProviderImportChatMessage,
  ProviderImportChatRecord,
  ProviderImportDiscoveredChatMeta,
  ProviderImporter,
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

import type { PiSettings } from "../settings.ts";
import { piHome, resolvePiSessionsDir } from "./usage.ts";

const MAX_PI_FILES = 1500;
const MAX_PI_FILE_BYTES = 16 * 1024 * 1024;
const MAX_PI_RECORDS = 100_000;

interface PiRawEntry {
  readonly type?: string;
  readonly id?: string;
  readonly parentId?: string | null;
  readonly cwd?: string;
  readonly timestamp?: string;
  readonly name?: string;
  readonly message?: {
    readonly role?: string;
    readonly content?: unknown;
    readonly model?: string;
    readonly responseModel?: string;
    readonly timestamp?: string;
  };
}

function extractPiText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts: Array<string> = [];
  for (const part of content) {
    if (typeof part !== "object" || part === null) continue;
    const rec = part as Record<string, unknown>;
    if (rec.type === "text" && typeof rec.text === "string") {
      parts.push(rec.text);
    }
  }
  return parts.join("\n").trim();
}

/** Walks Pi's active branch from the last non-session entry back to root, preserving linear v1 sessions. */
function activePiBranch(entries: ReadonlyArray<PiRawEntry>): ReadonlyArray<PiRawEntry> {
  const nonSession = entries.filter((entry) => entry.type !== "session");
  const leaf = nonSession.at(-1);
  if (!leaf?.id) return nonSession;
  const byId = new Map<string, PiRawEntry>();
  for (const entry of nonSession) {
    if (entry.id) byId.set(entry.id, entry);
  }
  const branch: Array<PiRawEntry> = [];
  for (
    let cursor: PiRawEntry | undefined = leaf;
    cursor !== undefined && branch.length < nonSession.length;
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
  ) {
    branch.push(cursor);
  }
  return branch.toReversed();
}

function parsePiTranscript(
  raw: string,
  filePath: string,
  mtimeMs: number,
  fallbackIso: string,
): {
  readonly sessionId: string;
  readonly cwd: string;
  readonly title: string;
  readonly model: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly omittedMessageCount: number;
} | null {
  const lines = raw.split(/\r?\n/);
  if (lines.length > MAX_PI_RECORDS) return null;

  const entries: Array<PiRawEntry> = [];
  let sessionId: string | undefined;
  let cwd: string | undefined;
  let sessionInfoTitle: string | undefined;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) continue;
    const entry = parsed as PiRawEntry;
    entries.push(entry);
    if (entry.type === "session") {
      if (typeof entry.id === "string" && entry.id.trim().length > 0) sessionId = entry.id.trim();
      if (typeof entry.cwd === "string" && entry.cwd.trim().length > 0) cwd = entry.cwd.trim();
    } else if (entry.type === "session_info") {
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      sessionInfoTitle = name.length > 0 ? name : undefined;
    }
  }
  if (!cwd) return null;

  const branch = activePiBranch(entries);
  const allMessages: Array<ProviderImportChatMessage> = [];
  let model: string | null = null;
  let createdAt: string | null = null;
  let updatedAt: string | null = null;
  let firstUserText: string | undefined;

  for (const entry of branch) {
    if (entry.type !== "message" || !entry.message) continue;
    const role = entry.message.role;
    if (role !== "user" && role !== "assistant") continue;
    const text = extractPiText(entry.message.content);
    if (text.length === 0) continue;
    const mtimeIso = epochMsToIso(mtimeMs, fallbackIso);
    const ts = normalizeIsoTimestamp(entry.timestamp ?? entry.message.timestamp, mtimeIso);
    if (createdAt === null) createdAt = ts;
    updatedAt = ts;
    if (role === "user" && firstUserText === undefined) firstUserText = text;
    if (role === "assistant") {
      const candidateModel = entry.message.responseModel ?? entry.message.model;
      if (typeof candidateModel === "string" && candidateModel.trim().length > 0) {
        model = candidateModel.trim();
      }
    }
    allMessages.push({ role, text, createdAt: ts });
  }
  if (allMessages.length === 0) return null;

  const capped = capImportMessages(allMessages);
  const resolvedUpdatedAt = updatedAt ?? epochMsToIso(mtimeMs, fallbackIso);
  const resolvedCreatedAt = createdAt ?? resolvedUpdatedAt;
  const fallbackName =
    filePath
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\.jsonl$/i, "") ?? "pi-session";

  return {
    sessionId: sessionId ?? fallbackName,
    cwd,
    title: sessionInfoTitle ?? deriveImportTitle(firstUserText),
    model,
    createdAt: resolvedCreatedAt,
    updatedAt: resolvedUpdatedAt,
    messages: capped.messages,
    omittedMessageCount: capped.omittedMessageCount,
  };
}

const collectPiSessionFiles = Effect.fn("piImporter.collectSessionFiles")(function* (
  sessionsDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const results: Array<{
    readonly filePath: string;
    readonly mtimeMs: number;
    readonly size: number;
  }> = [];
  let truncated = false;

  const stack: Array<{ readonly dir: string; readonly depth: number }> = [
    { dir: sessionsDir, depth: 0 },
  ];

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    if (current.depth > 4 || results.length >= MAX_PI_FILES) {
      if (results.length >= MAX_PI_FILES) truncated = true;
      continue;
    }
    const names = yield* fs.readDirectory(current.dir).pipe(Effect.orElseSucceed(() => []));
    for (const name of names) {
      if (results.length >= MAX_PI_FILES) {
        truncated = true;
        break;
      }
      const full = path.join(current.dir, name);
      const stat = yield* fs.stat(full).pipe(Effect.option);
      if (Option.isNone(stat)) continue;
      if (stat.value.type === "Directory") {
        stack.push({ dir: full, depth: current.depth + 1 });
      } else if (stat.value.type === "File" && name.endsWith(".jsonl")) {
        const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
          Option.getOrElse(() => 0),
        );
        results.push({ filePath: full, mtimeMs, size: Number(stat.value.size) });
      }
    }
  }

  results.sort((left, right) => right.mtimeMs - left.mtimeMs);
  return { files: results, truncated };
});

export const piImporter: ProviderImporter<PiSettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "native",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },

  resolveHomes: Effect.fn("piImporter.resolveHomes")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const launchHome = piHome(ctx.environment, homeDir, platform);
    return [resolvePiSessionsDir(ctx.environment, launchHome, path)];
  }),

  discover: Effect.fn("piImporter.discover")(function* (ctx, options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const fallbackIso = DateTime.formatIso(yield* DateTime.now);
    const launchHome = piHome(ctx.environment, homeDir, platform);
    const sessionsDir = resolvePiSessionsDir(ctx.environment, launchHome, path);

    const { files, truncated } = yield* collectPiSessionFiles(sessionsDir);
    const chats: Array<ProviderImportDiscoveredChatMeta> = [];

    for (const file of files) {
      if (!isWithinImportWindow(file.mtimeMs, nowMs, options.windowDays)) continue;
      if (file.size === 0 || file.size > MAX_PI_FILE_BYTES) continue;
      const raw = yield* fs.readFileString(file.filePath).pipe(Effect.orElseSucceed(() => ""));
      const parsed = parsePiTranscript(raw, file.filePath, file.mtimeMs, fallbackIso);
      if (parsed === null) continue;
      chats.push({
        sessionId: parsed.sessionId,
        cwd: parsed.cwd,
        title: parsed.title,
        model: parsed.model,
        updatedAt: parsed.updatedAt,
        resumability: "native",
        worktreeBranch: null,
        filePath: file.filePath,
        sourceFingerprint: `pi:${file.size}:${file.mtimeMs}`,
      });
    }

    const agentDirRaw = ctx.environment.PI_CODING_AGENT_DIR?.trim();
    const agentDir = path.resolve(
      agentDirRaw ? expandHomePath(agentDirRaw, launchHome) : path.join(launchHome, ".pi", "agent"),
    );
    const inventory = yield* discoverSkillInventory([path.join(agentDir, "skills")], "user");
    return {
      chats,
      inventory,
      modelSuggestions: [],
      truncated,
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
        const launchHome = piHome(ctx.environment, homeDir, platform);
        const sessionsDir = resolvePiSessionsDir(ctx.environment, launchHome, path);
        const sessionFilter =
          request.sessionIds !== undefined && request.sessionIds.length > 0
            ? new Set(request.sessionIds)
            : null;

        const { files } = yield* collectPiSessionFiles(sessionsDir);
        const records: Array<ProviderImportChatRecord> = [];

        for (const file of files) {
          if (!isWithinImportWindow(file.mtimeMs, nowMs, request.windowDays)) continue;
          if (file.size === 0 || file.size > MAX_PI_FILE_BYTES) continue;
          const raw = yield* fs.readFileString(file.filePath).pipe(Effect.orElseSucceed(() => ""));
          const parsed = parsePiTranscript(raw, file.filePath, file.mtimeMs, fallbackIso);
          if (parsed === null) continue;
          if (!matchesImportWorkspace(parsed.cwd, request, homeDir, path)) continue;
          if (sessionFilter !== null && !sessionFilter.has(parsed.sessionId)) continue;
          records.push({
            sessionId: parsed.sessionId,
            // Pi natively resumes by session JSONL path, not the session UUID.
            nativeThreadId: file.filePath,
            resumability: "native",
            resumeCursor: { threadId: file.filePath },
            cwd: parsed.cwd,
            worktreePath: null,
            worktreeBranch: null,
            title: parsed.title,
            model: parsed.model,
            createdAt: parsed.createdAt,
            updatedAt: parsed.updatedAt,
            messages: parsed.messages,
            omittedMessageCount: parsed.omittedMessageCount,
            filePath: file.filePath,
            sourceFingerprint: `pi:${file.size}:${file.mtimeMs}`,
          });
        }
        return Stream.fromIterable(records);
      }),
    ),
};

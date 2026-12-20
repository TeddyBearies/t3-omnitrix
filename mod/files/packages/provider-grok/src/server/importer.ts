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

import type { GrokSettings } from "../settings.ts";

const MAX_GROK_SESSIONS = 500;
const MAX_GROK_UPDATES_BYTES = 16 * 1024 * 1024;

function resolveGrokHomeSync(
  environment: NodeJS.ProcessEnv,
  homeDir: string,
  path: Path.Path,
): string {
  const configured = environment["GROK_HOME"]?.trim();
  return path.resolve(
    configured ? expandHomePath(configured, homeDir) : path.join(homeDir, ".grok"),
  );
}

function decodeEncodedCwdSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.startsWith("/") || /^[A-Za-z]:[\\/]/.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function parseGrokUpdatesJsonl(
  raw: string,
  fallbackIso: string,
): {
  readonly sessionId: string | null;
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly omittedMessageCount: number;
  readonly model: string | null;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
} | null {
  const allMessages: Array<ProviderImportChatMessage> = [];
  let sessionId: string | null = null;
  let model: string | null = null;
  let createdAt: string | null = null;
  let updatedAt: string | null = null;
  let currentRole: "user" | "assistant" | null = null;
  let currentChunks: Array<string> = [];
  let currentTs = fallbackIso;

  const flush = () => {
    if (currentRole === null || currentChunks.length === 0) return;
    const text = currentChunks.join("").trim();
    if (text.length > 0) {
      if (createdAt === null) createdAt = currentTs;
      updatedAt = currentTs;
      allMessages.push({ role: currentRole, text, createdAt: currentTs });
    }
    currentRole = null;
    currentChunks = [];
  };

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
    const rec = parsed as Record<string, unknown>;
    const params = rec.params;
    if (typeof params !== "object" || params === null) continue;
    const paramsRec = params as Record<string, unknown>;
    if (sessionId === null && typeof paramsRec.sessionId === "string" && paramsRec.sessionId) {
      sessionId = paramsRec.sessionId;
    }
    const update = paramsRec.update;
    if (typeof update !== "object" || update === null) continue;
    const updateRec = update as Record<string, unknown>;
    const kind = updateRec.sessionUpdate;
    const ts =
      typeof rec.timestamp === "number"
        ? epochMsToIso(rec.timestamp > 1e12 ? rec.timestamp : rec.timestamp * 1000, fallbackIso)
        : normalizeIsoTimestamp(rec.timestamp, fallbackIso);

    if (kind === "user_message_chunk" || kind === "agent_message_chunk") {
      const role: "user" | "assistant" = kind === "user_message_chunk" ? "user" : "assistant";
      const content = updateRec.content;
      const chunkText =
        typeof content === "object" &&
        content !== null &&
        typeof (content as Record<string, unknown>).text === "string"
          ? ((content as Record<string, unknown>).text as string)
          : "";
      if (chunkText.length === 0) continue;
      if (currentRole !== role) {
        flush();
        currentRole = role;
        currentTs = ts;
      }
      currentChunks.push(chunkText);
    } else if (kind === "turn_completed") {
      flush();
      const usage = updateRec.usage;
      if (typeof usage === "object" && usage !== null) {
        const modelUsage = (usage as Record<string, unknown>).modelUsage;
        if (typeof modelUsage === "object" && modelUsage !== null) {
          const firstModel = Object.keys(modelUsage as Record<string, unknown>)[0];
          if (firstModel) model = firstModel;
        }
      }
    }
  }
  flush();

  if (allMessages.length === 0) return null;
  const capped = capImportMessages(allMessages);
  const firstUser = capped.messages.find((msg) => msg.role === "user")?.text;
  return {
    sessionId,
    messages: capped.messages,
    omittedMessageCount: capped.omittedMessageCount,
    model,
    title: deriveImportTitle(firstUser),
    createdAt: createdAt ?? fallbackIso,
    updatedAt: updatedAt ?? fallbackIso,
  };
}

/**
 * Passive read-only importer for Grok CLI homes (`$GROK_HOME` or `~/.grok`).
 * Reads `sessions/<encoded-cwd>/<sessionId>/updates.jsonl` as portable handoffs and discovers skills inventory.
 */
export const grokImporter: ProviderImporter<GrokSettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "portable_handoff",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },

  resolveHomes: Effect.fn("grokImporter.resolveHomes")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    return [resolveGrokHomeSync(ctx.environment, homeDir, path)];
  }),

  discover: Effect.fn("grokImporter.discover")(function* (ctx, options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const fallbackIso = DateTime.formatIso(yield* DateTime.now);
    const grokHome = resolveGrokHomeSync(ctx.environment, homeDir, path);
    const sessionsDir = path.join(grokHome, "sessions");

    const chats: Array<ProviderImportDiscoveredChatMeta> = [];
    let truncated = false;
    const cwdDirs = yield* fs.readDirectory(sessionsDir).pipe(Effect.orElseSucceed(() => []));

    for (const encodedCwd of cwdDirs) {
      if (chats.length >= MAX_GROK_SESSIONS) {
        truncated = true;
        break;
      }
      const cwd = decodeEncodedCwdSegment(encodedCwd);
      if (cwd === null) continue;
      const projectSessionsDir = path.join(sessionsDir, encodedCwd);
      const sessionIds = yield* fs
        .readDirectory(projectSessionsDir)
        .pipe(Effect.orElseSucceed(() => []));
      for (const folderName of sessionIds) {
        if (chats.length >= MAX_GROK_SESSIONS) {
          truncated = true;
          break;
        }
        const updatesPath = path.join(projectSessionsDir, folderName, "updates.jsonl");
        const stat = yield* fs.stat(updatesPath).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "File") continue;
        if (Number(stat.value.size) === 0 || Number(stat.value.size) > MAX_GROK_UPDATES_BYTES) {
          continue;
        }
        const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
          Option.getOrElse(() => nowMs),
        );
        if (!isWithinImportWindow(mtimeMs, nowMs, options.windowDays)) continue;

        const raw = yield* fs.readFileString(updatesPath).pipe(Effect.orElseSucceed(() => ""));
        const parsed = parseGrokUpdatesJsonl(raw, epochMsToIso(mtimeMs, fallbackIso));
        if (parsed === null) continue;
        const sessionId = parsed.sessionId ?? folderName;
        chats.push({
          sessionId,
          cwd,
          title: parsed.title,
          model: parsed.model,
          updatedAt: parsed.updatedAt,
          resumability: "portable_handoff",
          worktreeBranch: null,
          filePath: updatesPath,
          sourceFingerprint: `grok:${sessionId}:${Number(stat.value.size)}:${mtimeMs}`,
        });
      }
    }

    const inventory = yield* discoverSkillInventory([path.join(grokHome, "skills")], "user");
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
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const fallbackIso = DateTime.formatIso(yield* DateTime.now);
        const sessionFilter =
          request.sessionIds !== undefined && request.sessionIds.length > 0
            ? new Set(request.sessionIds)
            : null;
        const grokHome = resolveGrokHomeSync(ctx.environment, homeDir, path);
        const sessionsDir = path.join(grokHome, "sessions");

        const records: Array<ProviderImportChatRecord> = [];
        const cwdDirs = yield* fs.readDirectory(sessionsDir).pipe(Effect.orElseSucceed(() => []));
        for (const encodedCwd of cwdDirs) {
          const cwd = decodeEncodedCwdSegment(encodedCwd);
          if (cwd === null || !matchesImportWorkspace(cwd, request, homeDir, path)) continue;
          const projectSessionsDir = path.join(sessionsDir, encodedCwd);
          const sessionIds = yield* fs
            .readDirectory(projectSessionsDir)
            .pipe(Effect.orElseSucceed(() => []));
          for (const folderName of sessionIds) {
            const updatesPath = path.join(projectSessionsDir, folderName, "updates.jsonl");
            const stat = yield* fs.stat(updatesPath).pipe(Effect.option);
            if (Option.isNone(stat) || stat.value.type !== "File") continue;
            if (Number(stat.value.size) === 0 || Number(stat.value.size) > MAX_GROK_UPDATES_BYTES) {
              continue;
            }
            const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
              Option.getOrElse(() => nowMs),
            );
            if (!isWithinImportWindow(mtimeMs, nowMs, request.windowDays)) continue;
            const raw = yield* fs.readFileString(updatesPath).pipe(Effect.orElseSucceed(() => ""));
            const parsed = parseGrokUpdatesJsonl(raw, epochMsToIso(mtimeMs, fallbackIso));
            if (parsed === null) continue;
            const sessionId = parsed.sessionId ?? folderName;
            if (sessionFilter !== null && !sessionFilter.has(sessionId)) continue;
            records.push({
              sessionId,
              nativeThreadId: sessionId,
              resumability: "portable_handoff",
              cwd,
              worktreePath: null,
              worktreeBranch: null,
              title: parsed.title,
              model: parsed.model,
              createdAt: parsed.createdAt,
              updatedAt: parsed.updatedAt,
              messages: parsed.messages,
              omittedMessageCount: parsed.omittedMessageCount,
              filePath: updatesPath,
              sourceFingerprint: `grok:${sessionId}:${Number(stat.value.size)}:${mtimeMs}`,
            });
          }
        }
        return Stream.fromIterable(records);
      }),
    ),
};

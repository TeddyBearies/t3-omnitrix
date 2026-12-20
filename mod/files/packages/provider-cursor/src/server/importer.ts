import type {
  ProviderImportChatMessage,
  ProviderImportChatRecord,
  ProviderImportDiscoveredChatMeta,
  ProviderImporter,
} from "@t3tools/provider-core/server/importer";
import {
  capImportMessages,
  deriveImportTitle,
  discoverAgentFileInventory,
  discoverMcpJsonInventory,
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

import type { CursorSettings } from "../settings.ts";

const MAX_CURSOR_TRANSCRIPTS = 500;
const MAX_CURSOR_TRANSCRIPT_BYTES = 16 * 1024 * 1024;

function resolveCursorHomeSync(
  environment: NodeJS.ProcessEnv,
  homeDir: string,
  path: Path.Path,
): string {
  const configured = environment["CURSOR_DATA_DIR"]?.trim();
  return path.resolve(
    configured ? expandHomePath(configured, homeDir) : path.join(homeDir, ".cursor"),
  );
}

function parseCursorAgentTranscriptJsonl(
  raw: string,
  fallbackIso: string,
): {
  readonly cwd: string | null;
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly omittedMessageCount: number;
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
    const rawRole = typeof record.role === "string" ? record.role : "";
    if (rawRole !== "user" && rawRole !== "assistant") continue;
    let text = "";
    if (typeof record.text === "string") {
      text = record.text.trim();
    } else if (typeof record.content === "string") {
      text = record.content.trim();
    } else if (
      typeof record.message === "object" &&
      record.message !== null &&
      Array.isArray((record.message as Record<string, unknown>).content)
    ) {
      const blocks = (record.message as Record<string, unknown>).content as ReadonlyArray<unknown>;
      text = blocks
        .flatMap((block) => {
          if (typeof block !== "object" || block === null) return [];
          const b = block as Record<string, unknown>;
          return b.type === "text" && typeof b.text === "string" ? [b.text.trim()] : [];
        })
        .join("\n")
        .trim();
    }
    if (!text) continue;
    const ts = normalizeIsoTimestamp(record.timestamp, fallbackIso);
    if (createdAt === null) createdAt = ts;
    updatedAt = ts;
    allMessages.push({ role: rawRole, text, createdAt: ts });
  }
  if (allMessages.length === 0) return null;
  const capped = capImportMessages(allMessages);
  const firstUser = capped.messages.find((msg) => msg.role === "user")?.text;
  return {
    cwd,
    messages: capped.messages,
    omittedMessageCount: capped.omittedMessageCount,
    title: deriveImportTitle(firstUser),
    createdAt: createdAt ?? fallbackIso,
    updatedAt: updatedAt ?? fallbackIso,
  };
}

/**
 * Passive read-only importer for Cursor CLI / Agent SDK homes (`~/.cursor`).
 * Deliberately skips Cursor IDE `state.vscdb` (`cursorDiskKV`).
 * Discovers skills, custom agents, MCP server names (never secrets), and verified JSONL agent transcripts.
 */
export const cursorImporter: ProviderImporter<CursorSettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "portable_handoff",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },

  resolveHomes: Effect.fn("cursorImporter.resolveHomes")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    return [resolveCursorHomeSync(ctx.environment, homeDir, path)];
  }),

  discover: Effect.fn("cursorImporter.discover")(function* (ctx, options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const fallbackIso = DateTime.formatIso(yield* DateTime.now);
    const cursorHome = resolveCursorHomeSync(ctx.environment, homeDir, path);

    const chats: Array<ProviderImportDiscoveredChatMeta> = [];
    let truncated = false;
    const projectsDir = path.join(cursorHome, "projects");
    const projectSlugs = yield* fs.readDirectory(projectsDir).pipe(Effect.orElseSucceed(() => []));

    for (const slug of projectSlugs) {
      if (chats.length >= MAX_CURSOR_TRANSCRIPTS) {
        truncated = true;
        break;
      }
      const transcriptsDir = path.join(projectsDir, slug, "agent-transcripts");
      const files = yield* fs.readDirectory(transcriptsDir).pipe(Effect.orElseSucceed(() => []));
      for (const file of files) {
        if (chats.length >= MAX_CURSOR_TRANSCRIPTS) {
          truncated = true;
          break;
        }
        if (!file.endsWith(".jsonl")) continue;
        const fullPath = path.join(transcriptsDir, file);
        const stat = yield* fs.stat(fullPath).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "File") continue;
        if (
          Number(stat.value.size) === 0 ||
          Number(stat.value.size) > MAX_CURSOR_TRANSCRIPT_BYTES
        ) {
          continue;
        }
        const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
          Option.getOrElse(() => nowMs),
        );
        if (!isWithinImportWindow(mtimeMs, nowMs, options.windowDays)) continue;

        const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => ""));
        const parsed = parseCursorAgentTranscriptJsonl(raw, epochMsToIso(mtimeMs, fallbackIso));
        if (parsed === null || !parsed.cwd) continue;
        const sessionId = file.slice(0, -".jsonl".length);
        chats.push({
          sessionId,
          cwd: parsed.cwd,
          title: parsed.title,
          model: null,
          updatedAt: parsed.updatedAt,
          resumability: "portable_handoff",
          worktreeBranch: null,
          filePath: fullPath,
          sourceFingerprint: `cursor:${sessionId}:${Number(stat.value.size)}:${mtimeMs}`,
        });
      }
    }

    const skills = yield* discoverSkillInventory([path.join(cursorHome, "skills")], "user");
    const agents = yield* discoverAgentFileInventory([path.join(cursorHome, "agents")], "user");
    const mcpServers = yield* discoverMcpJsonInventory([path.join(cursorHome, "mcp.json")], "user");

    return {
      chats,
      inventory: [...skills, ...agents, ...mcpServers],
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
        const cursorHome = resolveCursorHomeSync(ctx.environment, homeDir, path);

        const records: Array<ProviderImportChatRecord> = [];
        const projectsDir = path.join(cursorHome, "projects");
        const projectSlugs = yield* fs
          .readDirectory(projectsDir)
          .pipe(Effect.orElseSucceed(() => []));

        for (const slug of projectSlugs) {
          const transcriptsDir = path.join(projectsDir, slug, "agent-transcripts");
          const files = yield* fs
            .readDirectory(transcriptsDir)
            .pipe(Effect.orElseSucceed(() => []));
          for (const file of files) {
            if (!file.endsWith(".jsonl")) continue;
            const sessionId = file.slice(0, -".jsonl".length);
            if (sessionFilter !== null && !sessionFilter.has(sessionId)) continue;
            const fullPath = path.join(transcriptsDir, file);
            const stat = yield* fs.stat(fullPath).pipe(Effect.option);
            if (Option.isNone(stat) || stat.value.type !== "File") continue;
            if (
              Number(stat.value.size) === 0 ||
              Number(stat.value.size) > MAX_CURSOR_TRANSCRIPT_BYTES
            ) {
              continue;
            }
            const mtimeMs = Option.map(stat.value.mtime, (date) => date.getTime()).pipe(
              Option.getOrElse(() => nowMs),
            );
            if (!isWithinImportWindow(mtimeMs, nowMs, request.windowDays)) continue;
            const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => ""));
            const parsed = parseCursorAgentTranscriptJsonl(raw, epochMsToIso(mtimeMs, fallbackIso));
            if (
              parsed === null ||
              !parsed.cwd ||
              !matchesImportWorkspace(parsed.cwd, request, homeDir, path)
            ) {
              continue;
            }
            records.push({
              sessionId,
              nativeThreadId: sessionId,
              resumability: "portable_handoff",
              cwd: parsed.cwd,
              worktreePath: null,
              worktreeBranch: null,
              title: parsed.title,
              model: null,
              createdAt: parsed.createdAt,
              updatedAt: parsed.updatedAt,
              messages: parsed.messages,
              omittedMessageCount: parsed.omittedMessageCount,
              filePath: fullPath,
              sourceFingerprint: `cursor:${sessionId}:${Number(stat.value.size)}:${mtimeMs}`,
            });
          }
        }
        return Stream.fromIterable(records);
      }),
    ),
};

import type { ProviderImportInventoryItem, ProviderImportWindowDays } from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ProviderImportChatMessage, ProviderImportReadChatsRequest } from "./importer.ts";
import { expandHomePath } from "./pathExpansion.ts";

/** Documented T3 import cap: preserve the first user message plus the most recent messages up to 200 total. */
const PROVIDER_IMPORT_MAX_MESSAGES = 200;

const WAKE_ENVELOPE = /^\s*<wake(?:\s[^>]*)?>([\s\S]*?)(?:<\/wake>|$)/;
const MAX_SKILL_FRONTMATTER_BYTES = 16 * 1024;
const MAX_MCP_JSON_BYTES = 256 * 1024;
const MAX_INVENTORY_ITEMS_PER_ROOT = 48;

export function capImportMessages(
  messages: ReadonlyArray<ProviderImportChatMessage>,
  maxMessages = PROVIDER_IMPORT_MAX_MESSAGES,
): {
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly omittedMessageCount: number;
} {
  if (messages.length <= maxMessages || maxMessages < 2) {
    return { messages, omittedMessageCount: 0 };
  }
  const firstUserIndex = messages.findIndex((message) => message.role === "user");
  if (firstUserIndex < 0) {
    const tail = messages.slice(-maxMessages);
    return { messages: tail, omittedMessageCount: messages.length - tail.length };
  }
  const firstUser = messages[firstUserIndex]!;
  const tailBudget = maxMessages - 1;
  const tailStart = Math.max(firstUserIndex + 1, messages.length - tailBudget);
  const kept = [firstUser, ...messages.slice(tailStart)];
  const omittedMessageCount = messages.length - kept.length;
  return { messages: kept, omittedMessageCount };
}

export function deriveImportTitle(
  text: string | undefined | null,
  fallback = "Untitled thread",
): string {
  if (!text) return fallback;
  const cleaned = text.replace(WAKE_ENVELOPE, "$1").trim();
  const firstLine = cleaned.split(/\r?\n/)[0]?.trim() ?? "";
  if (firstLine.length === 0) return fallback;
  return firstLine.length <= 100 ? firstLine : `${firstLine.slice(0, 99)}…`;
}

export function isWithinImportWindow(
  timestampMs: number | null,
  nowMs: number,
  windowDays: ProviderImportWindowDays,
): boolean {
  if (windowDays === null) return true;
  if (timestampMs === null || !Number.isFinite(timestampMs)) return false;
  const cutoffMs = nowMs - windowDays * 24 * 60 * 60 * 1000;
  return timestampMs >= cutoffMs && timestampMs <= nowMs + 60_000;
}

export function epochMsToIso(ms: number | null | undefined, fallbackIso: string): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return fallbackIso;
  return Option.match(DateTime.make(ms), {
    onNone: () => fallbackIso,
    onSome: (dt) => DateTime.formatIso(dt),
  });
}

/** Validates an untrusted timestamp string or epoch ms into a canonical ISO-8601 string, or falls back safely. */
export function normalizeIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === "number") return epochMsToIso(value, fallbackIso);
  if (typeof value !== "string") return fallbackIso;
  const trimmed = value.trim();
  if (trimmed.length === 0) return fallbackIso;
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return fallbackIso;
  return Option.match(DateTime.make(parsedMs), {
    onNone: () => fallbackIso,
    onSome: (dt) => DateTime.formatIso(dt),
  });
}

/**
 * Checks whether a chat's recorded `cwd` belongs to the requested project workspace root,
 * honoring `request.matchesWorkspace` (which resolves symlinks and linked git worktrees)
 * and falling back to normalized path comparison.
 */
export function matchesImportWorkspace(
  cwd: string,
  request: ProviderImportReadChatsRequest,
  homeDir: string,
  path: Path.Path,
): boolean {
  const trimmed = cwd.trim();
  if (trimmed.length === 0) return false;
  if (request.matchesWorkspace !== undefined) {
    return request.matchesWorkspace(trimmed);
  }
  const expandedCwd = expandHomePath(trimmed, homeDir);
  if (!path.isAbsolute(expandedCwd)) return false;
  const expandedRoot = expandHomePath(request.workspaceRoot.trim(), homeDir);
  return (
    normalizeProjectPathForComparison(path.resolve(expandedCwd)) ===
    normalizeProjectPathForComparison(path.resolve(expandedRoot))
  );
}

function parseSimpleYamlFrontmatter(content: string): {
  readonly name?: string;
  readonly description?: string;
} {
  if (!content.startsWith("---")) return {};
  const endIndex = content.indexOf("\n---", 3);
  if (endIndex < 0) return {};
  const block = content.slice(3, endIndex);
  let name: string | undefined;
  let description: string | undefined;
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = /^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    const value = match[2]!.trim().replace(/^["']|["']$/g, "");
    if (key === "name" && value.length > 0) name = value;
    if (key === "description" && value.length > 0) description = value;
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
  };
}

/**
 * Passively discovers SKILL.md entries under one or more `skills/` directories without modifying files.
 */
export const discoverSkillInventory = Effect.fn("providerCore.discoverSkillInventory")(function* (
  skillDirs: ReadonlyArray<string>,
  scope: "user" | "project" | "system" = "user",
): Effect.fn.Return<
  ReadonlyArray<ProviderImportInventoryItem>,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const items: Array<ProviderImportInventoryItem> = [];
  const seen = new Set<string>();

  for (const dir of skillDirs) {
    const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
    for (const entry of entries.toSorted()) {
      if (items.length >= MAX_INVENTORY_ITEMS_PER_ROOT) break;
      const skillFile = path.join(dir, entry, "SKILL.md");
      const stat = yield* fs.stat(skillFile).pipe(Effect.option);
      if (Option.isNone(stat) || stat.value.type !== "File") continue;
      if (Number(stat.value.size) > MAX_SKILL_FRONTMATTER_BYTES) {
        const key = `${scope}\0${entry}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({ name: entry, scope, kind: "skill" });
        }
        continue;
      }
      const raw = yield* fs.readFileString(skillFile).pipe(Effect.orElseSucceed(() => ""));
      const meta = parseSimpleYamlFrontmatter(raw);
      const name = meta.name ?? entry;
      const key = `${scope}\0${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        name,
        scope,
        kind: "skill",
        ...(meta.description ? { detail: meta.description.slice(0, 120) } : {}),
      });
    }
  }
  return items;
});

/**
 * Passively discovers markdown agent/subagent definitions under `agents/` directories (names & descriptions only).
 */
export const discoverAgentFileInventory = Effect.fn("providerCore.discoverAgentFileInventory")(
  function* (
    agentDirs: ReadonlyArray<string>,
    scope: "user" | "project" | "system" = "user",
  ): Effect.fn.Return<
    ReadonlyArray<ProviderImportInventoryItem>,
    never,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const items: Array<ProviderImportInventoryItem> = [];
    const seen = new Set<string>();

    for (const dir of agentDirs) {
      const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
      for (const entry of entries.toSorted()) {
        if (items.length >= MAX_INVENTORY_ITEMS_PER_ROOT) break;
        if (!entry.endsWith(".md") && !entry.endsWith(".json")) continue;
        const fullPath = path.join(dir, entry);
        const stat = yield* fs.stat(fullPath).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "File") continue;
        const baseName = entry.replace(/\.(md|json)$/i, "");
        let name = baseName;
        let detail: string | undefined;
        if (entry.endsWith(".md") && Number(stat.value.size) <= MAX_SKILL_FRONTMATTER_BYTES) {
          const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => ""));
          const meta = parseSimpleYamlFrontmatter(raw);
          if (meta.name) name = meta.name;
          if (meta.description) detail = meta.description.slice(0, 120);
        }
        const key = `${scope}\0${name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          name,
          scope,
          kind: "agent",
          ...(detail === undefined ? {} : { detail }),
        });
      }
    }
    return items;
  },
);

const decodeMcpJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      mcpServers: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
);

/**
 * Passively discovers MCP server NAMES from an `mcp.json` file.
 * Never reads or returns environment variables, headers, commands, or tokens.
 */
export const discoverMcpJsonInventory = Effect.fn("providerCore.discoverMcpJsonInventory")(
  function* (
    mcpJsonPaths: ReadonlyArray<string>,
    scope: "user" | "project" | "system" = "user",
  ): Effect.fn.Return<ReadonlyArray<ProviderImportInventoryItem>, never, FileSystem.FileSystem> {
    const fs = yield* FileSystem.FileSystem;
    const items: Array<ProviderImportInventoryItem> = [];
    const seen = new Set<string>();

    for (const filePath of mcpJsonPaths) {
      const stat = yield* fs.stat(filePath).pipe(Effect.option);
      if (Option.isNone(stat) || stat.value.type !== "File") continue;
      if (Number(stat.value.size) > MAX_MCP_JSON_BYTES) continue;
      const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
      const decoded = decodeMcpJson(raw);
      if (Option.isNone(decoded) || decoded.value.mcpServers === undefined) continue;
      for (const name of Object.keys(decoded.value.mcpServers).toSorted()) {
        if (items.length >= MAX_INVENTORY_ITEMS_PER_ROOT) break;
        const trimmed = name.trim();
        if (trimmed.length === 0 || seen.has(trimmed)) continue;
        seen.add(trimmed);
        items.push({ name: trimmed, scope, kind: "mcp" });
      }
    }
    return items;
  },
);

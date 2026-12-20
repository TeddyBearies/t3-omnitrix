// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const OD_INTERNAL_TAG_RE = /<od-done\b[^>]*\/?>\s*/gi;
const PREVIEWABLE_ARTIFACT_RE = /\.(?:html?|svg|png|jpe?g|webp|gif|pdf|pptx?)$/i;
const SKIP_SCAN_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", ".turbo"]);

const COMMAND_TOOL_NAMES = new Set([
  "bash",
  "run_command",
  "shell",
  "execute",
  "exec_command",
  "terminal",
]);

const FILE_WRITE_TOOL_NAMES = new Set([
  "write",
  "edit",
  "multiedit",
  "write_file",
  "write_to_file",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
  "create_file",
]);

function firstNonEmptyString(...values: ReadonlyArray<unknown>): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function firstNonNegativeInt(...values: ReadonlyArray<unknown>): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.trunc(value);
    }
  }
  return undefined;
}

export function stripOpenDesignInternalTags(text: string): string {
  return text.replace(OD_INTERNAL_TAG_RE, "");
}

export function parseOpenDesignToolUseEvent(
  agentEvent: Record<string, unknown>,
  fallbackId: string,
): {
  readonly rawToolId: string;
  readonly toolName: string;
  readonly args: Record<string, unknown>;
} {
  const rawToolId =
    firstNonEmptyString(agentEvent["id"], agentEvent["toolId"], agentEvent["toolCallId"]) ??
    fallbackId;
  const toolName =
    firstNonEmptyString(agentEvent["name"], agentEvent["tool"], agentEvent["toolName"]) ?? "tool";
  const rawArgs = agentEvent["input"] ?? agentEvent["args"];
  const args =
    typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  return { rawToolId, toolName, args };
}

export function parseOpenDesignToolResultEvent(agentEvent: Record<string, unknown>): {
  readonly rawToolId: string;
  readonly isError: boolean;
  readonly output: string | undefined;
} {
  const rawToolId =
    firstNonEmptyString(agentEvent["toolUseId"], agentEvent["toolId"], agentEvent["id"]) ?? "";
  const isError = agentEvent["isError"] === true;
  const rawContent = agentEvent["content"] ?? agentEvent["output"];
  let output: string | undefined;
  if (typeof rawContent === "string") {
    output = rawContent;
  } else if (Array.isArray(rawContent)) {
    const joined = rawContent
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part === "object" && part !== null && "text" in part) {
          const text = (part as { readonly text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .filter((chunk) => chunk.length > 0)
      .join("\n");
    if (joined.length > 0) output = joined;
  }
  return { rawToolId, isError, output };
}

export function parseOpenDesignUsageEvent(agentEvent: Record<string, unknown>): {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
} | null {
  const nested =
    typeof agentEvent["usage"] === "object" && agentEvent["usage"] !== null
      ? (agentEvent["usage"] as Record<string, unknown>)
      : undefined;
  const inputTokens =
    firstNonNegativeInt(
      nested?.["input_tokens"],
      nested?.["inputTokens"],
      agentEvent["input_tokens"],
      agentEvent["inputTokens"],
    ) ?? 0;
  const outputTokens =
    firstNonNegativeInt(
      nested?.["output_tokens"],
      nested?.["outputTokens"],
      agentEvent["output_tokens"],
      agentEvent["outputTokens"],
    ) ?? 0;
  const cacheReadTokens = firstNonNegativeInt(
    nested?.["cached_read_tokens"],
    nested?.["cache_read_input_tokens"],
    nested?.["cacheReadTokens"],
    agentEvent["cached_read_tokens"],
    agentEvent["cacheReadTokens"],
  );
  if (inputTokens + outputTokens <= 0) return null;
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
  };
}

export function isCommandToolName(toolName: string): boolean {
  return COMMAND_TOOL_NAMES.has(toolName.trim().toLowerCase());
}

export function isFileWriteToolName(toolName: string): boolean {
  return FILE_WRITE_TOOL_NAMES.has(toolName.trim().toLowerCase());
}

export function extractToolFilePath(args: Record<string, unknown>): string | undefined {
  return firstNonEmptyString(
    args["file_path"],
    args["path"],
    args["TargetFile"],
    args["target_file"],
    args["filePath"],
  );
}

export function extractToolCommandInput(args: Record<string, unknown>): string | undefined {
  return firstNonEmptyString(args["command"], args["CommandLine"], args["cmd"]);
}

export function snapshotProjectPreviewFiles(rootDir: string, maxFiles = 200): Map<string, number> {
  const result = new Map<string, number>();
  if (!rootDir || !NodeFS.existsSync(rootDir)) return result;

  const walk = (dir: string, depth: number) => {
    if (depth > 3 || result.size >= maxFiles) return;
    let entries: ReadonlyArray<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (result.size >= maxFiles) break;
      if (entry.name.startsWith(".")) continue;
      const fullPath = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_SCAN_DIRS.has(entry.name)) {
          walk(fullPath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile() || !PREVIEWABLE_ARTIFACT_RE.test(entry.name)) continue;
      try {
        const stat = NodeFS.statSync(fullPath);
        const rel = NodePath.relative(rootDir, fullPath).replaceAll("\\", "/");
        if (rel && !rel.startsWith("..")) {
          result.set(rel, stat.mtimeMs);
        }
      } catch {
        // ignore stat errors
      }
    }
  };

  walk(rootDir, 0);
  return result;
}

export function diffProjectPreviewFiles(
  before: ReadonlyMap<string, number>,
  rootDir: string,
): ReadonlyArray<string> {
  const after = snapshotProjectPreviewFiles(rootDir);
  const changed: Array<{ readonly rel: string; readonly mtimeMs: number }> = [];
  for (const [rel, mtimeMs] of after.entries()) {
    const prevMtime = before.get(rel);
    if (prevMtime === undefined || mtimeMs > prevMtime) {
      changed.push({ rel, mtimeMs });
    }
  }
  changed.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return changed.map((item) => item.rel);
}

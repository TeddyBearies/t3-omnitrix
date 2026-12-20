// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  diffProjectPreviewFiles,
  extractToolCommandInput,
  extractToolFilePath,
  isCommandToolName,
  isFileWriteToolName,
  parseOpenDesignToolResultEvent,
  parseOpenDesignToolUseEvent,
  parseOpenDesignUsageEvent,
  snapshotProjectPreviewFiles,
  stripOpenDesignInternalTags,
} from "./sseParsers.ts";

describe("Open Design SSE parsers", () => {
  it("strips internal <od-done .../> sentinel tags from assistant text", () => {
    expect(stripOpenDesignInternalTags('<od-done key="49b2c847f2214dac"/>\nHello!')).toBe("Hello!");
    expect(stripOpenDesignInternalTags("Done.<od-done key='abc' />")).toBe("Done.");
    expect(stripOpenDesignInternalTags("Plain response")).toBe("Plain response");
  });

  it("parses Open Design v0.27.2 tool_use events ({ id, name, input }) and legacy keys", () => {
    expect(
      parseOpenDesignToolUseEvent(
        {
          type: "tool_use",
          id: "call_123",
          name: "Write",
          input: { file_path: "logo.svg", content: "<svg/>" },
        },
        "fallback",
      ),
    ).toEqual({
      rawToolId: "call_123",
      toolName: "Write",
      args: { file_path: "logo.svg", content: "<svg/>" },
    });

    expect(
      parseOpenDesignToolUseEvent(
        {
          type: "tool_in_flight",
          toolId: "legacy_1",
          tool: "Bash",
          args: { command: "ls -la" },
        },
        "fallback",
      ),
    ).toEqual({
      rawToolId: "legacy_1",
      toolName: "Bash",
      args: { command: "ls -la" },
    });
  });

  it("parses Open Design v0.27.2 tool_result events ({ toolUseId, content, isError })", () => {
    expect(
      parseOpenDesignToolResultEvent({
        type: "tool_result",
        toolUseId: "call_123",
        content: "File written",
        isError: false,
      }),
    ).toEqual({
      rawToolId: "call_123",
      isError: false,
      output: "File written",
    });

    expect(
      parseOpenDesignToolResultEvent({
        type: "tool_result",
        toolUseId: "call_456",
        content: [
          { type: "text", text: "Line 1" },
          { type: "text", text: "Line 2" },
        ],
        isError: true,
      }),
    ).toEqual({
      rawToolId: "call_456",
      isError: true,
      output: "Line 1\nLine 2",
    });
  });

  it("parses nested snake_case and flat camelCase usage events", () => {
    expect(
      parseOpenDesignUsageEvent({
        type: "usage",
        usage: {
          input_tokens: 23484,
          output_tokens: 675,
          thought_tokens: 651,
          cached_read_tokens: 1200,
        },
      }),
    ).toEqual({
      inputTokens: 23484,
      outputTokens: 675,
      cacheReadTokens: 1200,
    });

    expect(
      parseOpenDesignUsageEvent({
        type: "usage",
        inputTokens: 500,
        outputTokens: 100,
      }),
    ).toEqual({
      inputTokens: 500,
      outputTokens: 100,
    });

    expect(
      parseOpenDesignUsageEvent({ type: "usage", usage: { input_tokens: 0, output_tokens: 0 } }),
    ).toBeNull();
  });

  it("recognizes Antigravity, Codex, and Open Design command & file-write tools", () => {
    expect(isCommandToolName("Bash")).toBe(true);
    expect(isCommandToolName("run_command")).toBe(true);
    expect(isCommandToolName("Read")).toBe(false);
    expect(isFileWriteToolName("Write")).toBe(true);
    expect(isFileWriteToolName("write_to_file")).toBe(true);
    expect(isFileWriteToolName("edit_file")).toBe(true);
    expect(isFileWriteToolName("Bash")).toBe(false);
    expect(extractToolFilePath({ TargetFile: "hero.html" })).toBe("hero.html");
    expect(extractToolCommandInput({ CommandLine: "python3 render.py" })).toBe("python3 render.py");
  });

  it("snapshots and diffs newly created or updated previewable artifacts on disk", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "od-sse-test-"));
    try {
      NodeFS.writeFileSync(NodePath.join(tmpDir, "existing.png"), "old");
      NodeFS.writeFileSync(NodePath.join(tmpDir, "notes.txt"), "ignored");
      const before = snapshotProjectPreviewFiles(tmpDir);
      expect([...before.keys()]).toEqual(["existing.png"]);

      NodeFS.writeFileSync(NodePath.join(tmpDir, "new-logo.svg"), "<svg/>");
      NodeFS.mkdirSync(NodePath.join(tmpDir, "exports"));
      NodeFS.writeFileSync(NodePath.join(tmpDir, "exports", "poster.png"), "png");
      const changed = diffProjectPreviewFiles(before, tmpDir);
      expect(new Set(changed)).toEqual(new Set(["new-logo.svg", "exports/poster.png"]));
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

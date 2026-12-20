// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { parseDragWatcherLine, resolveDragWatcherBinaryPath } from "./notchDragWatcher.ts";

describe("notchDragWatcher", () => {
  it("parses valid NDJSON helper events and ignores malformed lines", () => {
    expect(
      parseDragWatcherLine('{"event":"ready","hasNotch":true,"menuBarHeight":38,"clamp":true}'),
    ).toEqual({
      event: "ready",
      hasNotch: true,
      menuBarHeight: 38,
      clamp: true,
    });
    expect(parseDragWatcherLine('{"event":"drag-start","x":412,"y":700}')).toEqual({
      event: "drag-start",
      x: 412,
      y: 700,
    });
    expect(parseDragWatcherLine('{"event":"drag-end"}')).toEqual({ event: "drag-end" });
    expect(parseDragWatcherLine("")).toBeNull();
    expect(parseDragWatcherLine("not json")).toBeNull();
    expect(parseDragWatcherLine('{"event":"unknown"}')).toBeNull();
  });

  it("prefers bundled resourcesPath binary over preloadDir fallback", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-watcher-test-"));
    try {
      const resDir = path.join(tmp, "resources");
      const preloadDir = path.join(tmp, "preload");
      fs.mkdirSync(resDir, { recursive: true });
      fs.mkdirSync(preloadDir, { recursive: true });
      const preloadBin = path.join(preloadDir, "omnitrix-drag-watcher");
      fs.writeFileSync(preloadBin, "stub");
      expect(resolveDragWatcherBinaryPath({ resourcesPath: resDir, preloadDir })).toBe(preloadBin);

      const resBin = path.join(resDir, "omnitrix-drag-watcher");
      fs.writeFileSync(resBin, "stub");
      expect(resolveDragWatcherBinaryPath({ resourcesPath: resDir, preloadDir })).toBe(resBin);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

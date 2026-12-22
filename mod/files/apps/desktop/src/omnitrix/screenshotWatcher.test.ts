// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  isMacScreenshotFilename,
  isScreenshotFolderImage,
  resolveMacScreenshotSource,
  resolveWindowsScreenshotSource,
  startScreenshotWatcher,
  uniqueScreenshotPath,
  type ScreenshotAccess,
} from "./screenshotWatcher.ts";

describe("screenshotWatcher", () => {
  it("recognizes macOS and CleanShot screenshot filenames and skips hidden temp files", () => {
    expect(isMacScreenshotFilename("Screenshot 2026-12-14 at 1.44.10 AM.png")).toBe(true);
    expect(isMacScreenshotFilename("Screen Shot 2026-12-14 at 01.44.10.png")).toBe(true);
    expect(isMacScreenshotFilename("CleanShot 2026-12-14 at 01.44.10@2x.png")).toBe(true);
    expect(isMacScreenshotFilename(".Screenshot 2026-12-14 at 1.44.10 AM.png")).toBe(false);
    expect(isMacScreenshotFilename("notes.txt")).toBe(false);
    expect(isMacScreenshotFilename("random-photo.png")).toBe(false);

    expect(isScreenshotFolderImage("anything.png")).toBe(true);
    expect(isScreenshotFolderImage(".hidden.png")).toBe(false);
    expect(isScreenshotFolderImage("readme.md")).toBe(false);
  });

  it("allocates unique non-overwriting destination paths", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-shots-test-"));
    try {
      const first = uniqueScreenshotPath(dir, "Screenshot 1.png");
      expect(path.basename(first)).toBe("Screenshot 1.png");
      fs.writeFileSync(first, "a");
      const second = uniqueScreenshotPath(dir, "Screenshot 1.png");
      expect(path.basename(second)).toBe("Screenshot 1 (2).png");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says when the screenshot folder is unreadable, and catches up once it is allowed", () => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "omnitrix-shots-access-"));
    const source = path.join(root, "Desktop");
    fs.mkdirSync(source);
    const shots: string[] = [];
    const access: ScreenshotAccess[] = [];
    fs.chmodSync(source, 0o000);
    const watcher = startScreenshotWatcher({
      screenshotsDir: path.join(root, "own"),
      source: () => ({ dirs: [source], toClipboard: false }),
      onScreenshot: (file) => shots.push(path.basename(file)),
      onAccess: (next) => access.push(next),
    });
    try {
      expect(access).toEqual([{ blocked: true, folder: "Desktop", toClipboard: false }]);
      fs.chmodSync(source, 0o755);
      fs.writeFileSync(path.join(source, "Screenshot 2026-12-22 at 3.30.00 PM.png"), "png");
      watcher.recheck();
      expect(access.at(-1)).toEqual({ blocked: false, folder: "", toClipboard: false });
      expect(shots).toEqual(["Screenshot 2026-12-22 at 3.30.00 PM.png"]);
    } finally {
      watcher.dispose();
      fs.chmodSync(source, 0o755);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("follows whatever destination macOS is set to", () => {
    const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "omnitrix-home-"));
    try {
      fs.mkdirSync(path.join(home, "Shots"));
      const from = (settings: Record<string, string>) =>
        resolveMacScreenshotSource(home, (key) => settings[key] ?? null);
      expect(from({})).toEqual({ dirs: [path.join(home, "Desktop")], toClipboard: false });
      expect(from({ location: "~/Shots" }).dirs).toEqual([path.join(home, "Shots")]);
      expect(from({ location: "/gone" }).dirs).toEqual([path.join(home, "Desktop")]);
      expect(from({ target: "clipboard" }).toClipboard).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("finds moved and OneDrive screenshot folders on Windows", () => {
    const env = { USERPROFILE: "/users/sam", OneDrive: "/users/sam/OneDrive" };
    expect(resolveWindowsScreenshotSource(env, "%USERPROFILE%/Captures").dirs).toEqual([
      path.resolve("/users/sam/Captures"),
      path.resolve("/users/sam/Pictures/Screenshots"),
      path.resolve("/users/sam/OneDrive/Pictures/Screenshots"),
    ]);
  });

  it("picks up screenshots after the destination changes, without restarting", () => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "omnitrix-shots-move-"));
    const before = path.join(root, "before");
    const after = path.join(root, "after");
    fs.mkdirSync(before);
    fs.mkdirSync(after);
    let current = before;
    const shots: string[] = [];
    const watcher = startScreenshotWatcher({
      screenshotsDir: path.join(root, "own"),
      source: () => ({ dirs: [current], toClipboard: false }),
      onScreenshot: (file) => shots.push(path.basename(file)),
    });
    try {
      current = after;
      fs.writeFileSync(path.join(after, "Screenshot moved.png"), "png");
      watcher.recheck();
      watcher.recheck();
      expect(shots).toEqual(["Screenshot moved.png"]);
    } finally {
      watcher.dispose();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  isMacScreenshotFilename,
  isScreenshotFolderImage,
  uniqueScreenshotPath,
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
});

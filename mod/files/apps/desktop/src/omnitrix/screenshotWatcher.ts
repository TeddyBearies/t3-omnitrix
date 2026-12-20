// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".tiff", ".heic"]);

/**
 * True when a filename in a general folder (like ~/Desktop) looks like a macOS or CleanShot
 * screenshot, ignoring hidden temp files written mid-capture (`.Screenshot ...`).
 */
export function isMacScreenshotFilename(filename: string): boolean {
  if (!filename || filename.startsWith(".")) return false;
  const ext = path.extname(filename).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) return false;
  return /^(?:screenshot|screen shot|cleanshot|capture)\b/i.test(filename);
}

/** True when a file inside Omnitrix's dedicated screenshots folder is a readable image. */
export function isScreenshotFolderImage(filename: string): boolean {
  if (!filename || filename.startsWith(".")) return false;
  return IMAGE_EXTS.has(path.extname(filename).toLowerCase());
}

/** Picks a non-overwriting destination path inside `dir` for `filename`. */
export function uniqueScreenshotPath(dir: string, filename: string): string {
  const base = path.basename(filename);
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length) || "Screenshot";
  let candidate = path.join(dir, `${stem}${ext}`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
    n += 1;
  }
  return candidate;
}

/** Reads macOS's configured screencapture folder (`defaults read com.apple.screencapture location`), defaulting to ~/Desktop. */
export function resolveMacScreenshotSourceDir(homeDir = os.homedir()): string {
  const fallback = path.join(homeDir, "Desktop");
  if (process.platform !== "darwin") return fallback;
  try {
    const raw = childProcess
      .execFileSync("/usr/bin/defaults", ["read", "com.apple.screencapture", "location"], {
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      })
      .trim();
    if (!raw) return fallback;
    const expanded = raw.startsWith("~/")
      ? path.join(homeDir, raw.slice(2))
      : raw === "~"
        ? homeDir
        : raw;
    return fs.existsSync(expanded) ? path.resolve(expanded) : fallback;
  } catch {
    return fallback;
  }
}

export interface ScreenshotWatcherController {
  readonly screenshotsDir: string;
  readonly dispose: () => void;
}

/**
 * Ensures the dedicated Omnitrix screenshots folder exists, loads recent screenshots from it,
 * and watches both macOS's screencapture directory and the screenshots folder so every new
 * screenshot is copied into `screenshotsDir` and surfaced immediately in Clips with a preview.
 */
export function startScreenshotWatcher(input: {
  readonly screenshotsDir: string;
  readonly onScreenshot: (filePath: string) => void;
}): ScreenshotWatcherController {
  const screenshotsDir = path.resolve(input.screenshotsDir);
  try {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  } catch {
    // ignore mkdir errors
  }

  let disposed = false;
  const watchers: fs.FSWatcher[] = [];
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const seenFiles = new Set<string>();
  const startedAtMs = Date.now();

  const ingestDirect = (filePath: string) => {
    if (disposed) return;
    const key = path.resolve(filePath);
    if (seenFiles.has(key)) return;
    try {
      const stat = fs.statSync(key);
      if (!stat.isFile() || stat.size === 0) return;
      seenFiles.add(key);
      input.onScreenshot(key);
    } catch {
      // file vanished or not ready
    }
  };

  const ingestFromSystemCapture = (sourcePath: string) => {
    if (disposed) return;
    const key = path.resolve(sourcePath);
    if (seenFiles.has(key)) return;
    try {
      const stat = fs.statSync(key);
      if (!stat.isFile() || stat.size === 0) return;
      // Ignore pre-existing screenshots on the Desktop; only mirror screenshots taken after startup.
      if (Math.max(stat.mtimeMs, stat.birthtimeMs || 0) < startedAtMs - 2000) {
        seenFiles.add(key);
        return;
      }
      seenFiles.add(key);
      fs.mkdirSync(screenshotsDir, { recursive: true });
      const dest = uniqueScreenshotPath(screenshotsDir, path.basename(key));
      fs.copyFileSync(key, dest);
      seenFiles.add(path.resolve(dest));
      input.onScreenshot(dest);
    } catch {
      // ignore race/permission errors
    }
  };

  const schedule = (key: string, fn: () => void) => {
    const existing = pendingTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      pendingTimers.delete(key);
      fn();
    }, 300);
    pendingTimers.set(key, timer);
  };

  // Seed up to the 6 newest existing screenshots from Omnitrix's screenshots folder on startup.
  try {
    const existing = fs
      .readdirSync(screenshotsDir)
      .filter((name) => isScreenshotFolderImage(name))
      .map((name) => {
        const full = path.join(screenshotsDir, name);
        try {
          const stat = fs.statSync(full);
          return stat.isFile() && stat.size > 0 ? { full, mtimeMs: stat.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is { full: string; mtimeMs: number } => entry !== null)
      .toSorted((a, b) => a.mtimeMs - b.mtimeMs)
      .slice(-6);
    for (const entry of existing) {
      ingestDirect(entry.full);
    }
  } catch {
    // ignore initial scan failure
  }

  // Watch the dedicated Omnitrix screenshots folder.
  try {
    const ownWatcher = fs.watch(screenshotsDir, (_event, filename) => {
      if (disposed || typeof filename !== "string" || !isScreenshotFolderImage(filename)) return;
      const full = path.join(screenshotsDir, filename);
      schedule(`own:${full}`, () => ingestDirect(full));
    });
    ownWatcher.on("error", () => {});
    watchers.push(ownWatcher);
  } catch {
    // ignore watcher failure
  }

  // Watch macOS's system screenshot folder (e.g. ~/Desktop) when distinct from screenshotsDir.
  if (process.platform === "darwin") {
    const sourceDir = resolveMacScreenshotSourceDir();
    if (path.resolve(sourceDir) !== screenshotsDir && fs.existsSync(sourceDir)) {
      try {
        const sysWatcher = fs.watch(sourceDir, (_event, filename) => {
          if (disposed || typeof filename !== "string" || !isMacScreenshotFilename(filename)) return;
          const full = path.join(sourceDir, filename);
          schedule(`sys:${full}`, () => ingestFromSystemCapture(full));
        });
        sysWatcher.on("error", () => {});
        watchers.push(sysWatcher);
      } catch {
        // ignore if Desktop isn't watchable
      }
    }
  }

  return {
    screenshotsDir,
    dispose: () => {
      disposed = true;
      for (const timer of pendingTimers.values()) clearTimeout(timer);
      pendingTimers.clear();
      for (const watcher of watchers) {
        try {
          watcher.close();
        } catch {}
      }
      watchers.length = 0;
    },
  };
}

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

const run = (command: string, args: string[]): string | null => {
  try {
    return childProcess
      .execFileSync(command, args, {
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      })
      .trim();
  } catch {
    return null;
  }
};

const readMacSetting = (key: string) =>
  run("/usr/bin/defaults", ["read", "com.apple.screencapture", key]);

/** Where the system puts new screenshots: the folders to watch, and whether they skip disk. */
export interface ScreenshotSource {
  readonly dirs: ReadonlyArray<string>;
  /** True when screenshots only go to the clipboard, so no file ever appears. */
  readonly toClipboard: boolean;
}

/** macOS: whatever folder is picked in ⌘⇧5 › Options, or ~/Desktop when none is. */
export function resolveMacScreenshotSource(
  homeDir = os.homedir(),
  readSetting: (key: string) => string | null = readMacSetting,
): ScreenshotSource {
  const raw = readSetting("location-screenshot") || readSetting("location");
  const expanded = !raw
    ? ""
    : raw === "~"
      ? homeDir
      : raw.startsWith("~/")
        ? path.join(homeDir, raw.slice(2))
        : raw;
  const dir =
    expanded && fs.existsSync(expanded) ? path.resolve(expanded) : path.join(homeDir, "Desktop");
  const target = readSetting("target-screenshot") || readSetting("target");
  return { dirs: [dir], toClipboard: target === "clipboard" };
}

// The Windows "Screenshots" known folder, which follows the user if they move it.
const WINDOWS_SCREENSHOTS_ID = "{B7BEDE81-DF94-4682-A7D8-57A52620B86F}";

const readWindowsScreenshotsFolder = (): string | null => {
  const output = run("reg", [
    "query",
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders",
    "/v",
    WINDOWS_SCREENSHOTS_ID,
  ]);
  return /REG_(?:EXPAND_)?SZ\s+(.+)$/m.exec(output ?? "")?.[1]?.trim() ?? null;
};

/** Windows: the (possibly moved or OneDrive-synced) Screenshots folders used by Win+PrtScn and Snipping Tool. */
export function resolveWindowsScreenshotSource(
  env: Readonly<Record<string, string | undefined>> = process.env,
  configured: string | null = readWindowsScreenshotsFolder(),
): ScreenshotSource {
  const home = env.USERPROFILE || os.homedir();
  const expanded = configured?.replace(/%([^%]+)%/g, (whole, name: string) =>
    name === "USERPROFILE" ? home : (env[name] ?? whole),
  );
  const dirs = [
    expanded,
    path.join(home, "Pictures", "Screenshots"),
    env.OneDrive ? path.join(env.OneDrive, "Pictures", "Screenshots") : undefined,
  ].filter((dir): dir is string => Boolean(dir));
  return { dirs: [...new Set(dirs.map((dir) => path.resolve(dir)))], toClipboard: false };
}

/** macOS tags every screenshot file, so renamed and non-English screenshot names still count. */
const hasMacScreenshotTag = (file: string) =>
  run("/usr/bin/xattr", ["-p", "com.apple.metadata:kMDItemIsScreenCapture", file]) !== null;

/** Whether Omnitrix can read the folder macOS saves screenshots to (Desktop, by default). */
export interface ScreenshotAccess {
  readonly blocked: boolean;
  /** The folder's name, e.g. "Desktop", for the message shown in Clips. */
  readonly folder: string;
  /** The system sends screenshots to the clipboard only. */
  readonly toClipboard: boolean;
}

export interface ScreenshotWatcherController {
  readonly screenshotsDir: string;
  /** Looks at the screenshot folder again now, e.g. after the user changed a setting. */
  readonly recheck: () => void;
  readonly dispose: () => void;
}

// How often the destination setting and its folder are checked again.
const RECHECK_MS = 10_000;

const isPermissionError = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "EPERM" || code === "EACCES";
};

/**
 * Mirrors new screenshots from the system's folder into `screenshotsDir` and reports each one.
 * A folder macOS will not let us read is reported through `onAccess`, not silently skipped.
 */
export function startScreenshotWatcher(input: {
  readonly screenshotsDir: string;
  readonly onScreenshot: (filePath: string) => void;
  readonly onAccess?: (access: ScreenshotAccess) => void;
  /** Where the system saves screenshots; defaults to its own setting (macOS and Windows). */
  readonly source?: () => ScreenshotSource;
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
  let access: ScreenshotAccess = { blocked: false, folder: "", toClipboard: false };
  const sources = new Map<string, fs.FSWatcher>();

  const setAccess = (next: ScreenshotAccess) => {
    if (
      access.blocked === next.blocked &&
      access.folder === next.folder &&
      access.toClipboard === next.toClipboard
    )
      return;
    access = next;
    input.onAccess?.(access);
  };

  // Clips are saved across restarts, so earlier screenshots are not loaded again here: that would
  // bring back ones the user removed.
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

  const isScreenshot = (file: string) =>
    process.platform === "win32"
      ? isScreenshotFolderImage(path.basename(file))
      : isMacScreenshotFilename(path.basename(file)) ||
        (process.platform === "darwin" &&
          isScreenshotFolderImage(path.basename(file)) &&
          hasMacScreenshotTag(file));

  /** Copies a new screenshot from a system folder into Omnitrix's own. */
  const ingestFromSystemCapture = (sourcePath: string) => {
    if (disposed) return;
    const key = path.resolve(sourcePath);
    if (seenFiles.has(key) || !isScreenshotFolderImage(path.basename(key))) return;
    try {
      const stat = fs.statSync(key);
      if (!stat.isFile() || stat.size === 0) return;
      // Ignore pictures that were there before; only mirror screenshots taken after startup.
      if (
        Math.max(stat.mtimeMs, stat.birthtimeMs || 0) < startedAtMs - 2000 ||
        !isScreenshot(key)
      ) {
        seenFiles.add(key);
        return;
      }
      fs.mkdirSync(screenshotsDir, { recursive: true });
      const dest = uniqueScreenshotPath(screenshotsDir, path.basename(key));
      fs.copyFileSync(key, dest);
      seenFiles.add(key);
      seenFiles.add(path.resolve(dest));
      input.onScreenshot(dest);
    } catch (error) {
      // Not marked as seen: once access is granted, the next scan picks it up.
      if (isPermissionError(error)) {
        setAccess({ ...access, blocked: true, folder: path.basename(path.dirname(key)) });
      }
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

  // Watch wherever the system saves screenshots. The setting is read again on every check, so a
  // new destination is followed without restarting. Reading the folder is also what makes macOS
  // ask for permission, and tells us when it was refused.
  const sourceOf =
    input.source ??
    (process.platform === "darwin"
      ? resolveMacScreenshotSource
      : process.platform === "win32"
        ? resolveWindowsScreenshotSource
        : null);
  const watchSources = () => {
    if (disposed || !sourceOf) return;
    const { dirs, toClipboard } = sourceOf();
    const wanted = dirs.map((dir) => path.resolve(dir)).filter((dir) => dir !== screenshotsDir);
    for (const [dir, watcher] of sources) {
      if (wanted.includes(dir)) continue;
      watcher.close();
      sources.delete(dir);
    }
    let blockedFolder = "";
    for (const dir of wanted) {
      let names: string[];
      try {
        names = fs.readdirSync(dir);
      } catch (error) {
        if (isPermissionError(error)) blockedFolder = path.basename(dir);
        continue;
      }
      // Also catches what the watcher missed: a just-changed destination, a folder that was
      // blocked, or a synced or network drive that does not report changes.
      for (const name of names) ingestFromSystemCapture(path.join(dir, name));
      if (sources.has(dir)) continue;
      try {
        const watcher = fs.watch(dir, (_event, filename) => {
          if (disposed || typeof filename !== "string") return;
          const full = path.join(dir, filename);
          schedule(`sys:${full}`, () => ingestFromSystemCapture(full));
        });
        watcher.on("error", () => {});
        sources.set(dir, watcher);
      } catch {
        // the next check scans it anyway
      }
    }
    setAccess({ blocked: Boolean(blockedFolder), folder: blockedFolder, toClipboard });
  };
  watchSources();
  const recheckTimer = sourceOf ? setInterval(watchSources, RECHECK_MS) : null;

  return {
    screenshotsDir,
    recheck: watchSources,
    dispose: () => {
      disposed = true;
      if (recheckTimer) clearInterval(recheckTimer);
      for (const watcher of sources.values()) watcher.close();
      sources.clear();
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

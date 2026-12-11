import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface CapturedShot {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly isTemp: boolean;
}

const TEMP_DIR = path.join(os.tmpdir(), "jetray-captures");

function ensureTempDir(): string {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  return TEMP_DIR;
}

export function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".pdf") return "application/pdf";
  return "application/octet-stream";
}

export function isImageMime(mimeType: string): boolean {
  return mimeType.startsWith("image/");
}

export function toCapturedShot(filePath: string, isTemp: boolean): CapturedShot | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return null;
    return {
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      path: filePath,
      name: path.basename(filePath),
      mimeType: guessMimeType(filePath),
      sizeBytes: stat.size,
      isTemp,
    };
  } catch {
    return null;
  }
}

export function captureMacScreen(mode: "region" | "window" | "fullscreen"): CapturedShot | null {
  if (process.platform !== "darwin") {
    throw new Error("Screen capture is currently supported on macOS.");
  }
  const dir = ensureTempDir();
  const outPath = path.join(dir, `jetray-${mode}-${Date.now()}.png`);
  const args =
    mode === "region"
      ? ["-i", "-x", outPath]
      : mode === "window"
        ? ["-i", "-w", "-x", outPath]
        : ["-x", outPath];
  const res = spawnSync("/usr/sbin/screencapture", args, { stdio: "ignore" });
  if (res.status !== 0 || !fs.existsSync(outPath)) {
    return null;
  }
  return toCapturedShot(outPath, true);
}

/**
 * Extracts a PNG image from the macOS clipboard if present (e.g. after Cmd+Ctrl+Shift+4).
 */
export function captureMacClipboardImage(): CapturedShot | null {
  if (process.platform !== "darwin") return null;
  const dir = ensureTempDir();
  const outPath = path.join(dir, `jetray-clipboard-${Date.now()}.png`);
  const script = `
    set outPath to POSIX file "${outPath.replace(/"/g, '\\"')}"
    try
      set imgData to the clipboard as «class PNGf»
      set fRef to open for access outPath with write permission
      set eof fRef to 0
      write imgData to fRef
      close access fRef
      return "ok"
    on error
      return "none"
    end try
  `;
  const res = spawnSync("osascript", ["-e", script], { encoding: "utf8" });
  if (res.status !== 0 || res.stdout.trim() !== "ok") {
    return null;
  }
  return toCapturedShot(outPath, true);
}

export function detectAnnotators(): Array<{ readonly id: string; readonly name: string; readonly appPath: string }> {
  if (process.platform !== "darwin") return [];
  const candidates = [
    { id: "preview", name: "Preview Markup", appPath: "/System/Applications/Preview.app" },
    { id: "cleanshot", name: "CleanShot X", appPath: "/Applications/CleanShot X.app" },
    { id: "shottr", name: "Shottr", appPath: "/Applications/Shottr.app" },
  ];
  return candidates.filter((c) => fs.existsSync(c.appPath));
}

export function openInAnnotatorAndWait(filePath: string, appPath: string): void {
  if (process.platform !== "darwin") return;
  execFileSync("open", ["-W", "-a", appPath, filePath]);
}

/**
 * Quick center-trim crop (removes 10% border on all sides using native macOS `sips`).
 */
export function quickTrimCropMac(filePath: string): boolean {
  if (process.platform !== "darwin") return false;
  try {
    const info = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", filePath], {
      encoding: "utf8",
    });
    const wMatch = info.match(/pixelWidth:\s*(\d+)/);
    const hMatch = info.match(/pixelHeight:\s*(\d+)/);
    const w = wMatch ? Number(wMatch[1]) : 0;
    const h = hMatch ? Number(hMatch[1]) : 0;
    if (w < 80 || h < 80) return false;
    const newW = Math.round(w * 0.85);
    const newH = Math.round(h * 0.85);
    execFileSync("sips", ["-c", String(newH), String(newW), filePath]);
    return true;
  } catch {
    return false;
  }
}

export function saveShotToDesktop(shot: CapturedShot): string {
  const dest = path.join(os.homedir(), "Desktop", shot.name);
  fs.copyFileSync(shot.path, dest);
  return dest;
}

export function copyImageToMacClipboard(filePath: string): boolean {
  if (process.platform !== "darwin") return false;
  const script = `set the clipboard to (read (POSIX file "${filePath.replace(/"/g, '\\"')}") as «class PNGf»)`;
  const res = spawnSync("osascript", ["-e", script]);
  return res.status === 0;
}

export function cleanupTempShots(shots: ReadonlyArray<CapturedShot>): void {
  for (const shot of shots) {
    if (!shot.isTemp) continue;
    try {
      if (fs.existsSync(shot.path)) fs.unlinkSync(shot.path);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function readShotBytes(shot: CapturedShot): {
  type: "image" | "file";
  name: string;
  mimeType: string;
  bytes: Uint8Array;
} {
  const buf = fs.readFileSync(shot.path);
  return {
    type: isImageMime(shot.mimeType) ? "image" : "file",
    name: shot.name,
    mimeType: shot.mimeType,
    bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
  };
}

// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export type DragWatcherEvent =
  | {
      readonly event: "ready";
      readonly hasNotch: boolean;
      readonly menuBarHeight: number;
      readonly clamp: boolean;
    }
  | { readonly event: "drag-start"; readonly x: number; readonly y: number }
  | { readonly event: "drag-end" };

export function parseDragWatcherLine(line: string): DragWatcherEvent | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed["event"] === "drag-start") {
      return {
        event: "drag-start",
        x: typeof parsed["x"] === "number" ? parsed["x"] : 0,
        y: typeof parsed["y"] === "number" ? parsed["y"] : 0,
      };
    }
    if (parsed["event"] === "drag-end") {
      return { event: "drag-end" };
    }
    if (parsed["event"] === "ready") {
      return {
        event: "ready",
        hasNotch: parsed["hasNotch"] === true,
        menuBarHeight: typeof parsed["menuBarHeight"] === "number" ? parsed["menuBarHeight"] : 32,
        clamp: parsed["clamp"] === true,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveDragWatcherBinaryPath(input: {
  readonly resourcesPath?: string | undefined;
  readonly preloadDir: string;
}): string | null {
  const candidates = [
    ...(input.resourcesPath ? [path.join(input.resourcesPath, "omnitrix-drag-watcher")] : []),
    path.join(input.preloadDir, "omnitrix-drag-watcher"),
    path.join(input.preloadDir, "..", "dist-electron", "omnitrix-drag-watcher"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore inaccessible candidate
    }
  }
  return null;
}

export interface NotchDragWatcherController {
  readonly sync: (opts: { readonly enabled: boolean; readonly clamp: boolean }) => void;
  readonly dispose: () => void;
}

export function createNotchDragWatcher(input: {
  readonly preloadDir: string;
  readonly onDragStart: () => void;
  readonly onDragEnd: () => void;
}): NotchDragWatcherController {
  let child: childProcess.ChildProcess | null = null;
  let desiredEnabled = false;
  let desiredClamp = true;
  let activeClamp: boolean | null = null;
  let dragging = false;
  let disposed = false;
  let restartCount = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let stdoutBuffer = "";

  const clearDrag = () => {
    if (!dragging) return;
    dragging = false;
    input.onDragEnd();
  };

  const stopChild = () => {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child) {
      const proc = child;
      child = null;
      activeClamp = null;
      try {
        proc.stdin?.end();
      } catch {}
      try {
        proc.kill("SIGTERM");
      } catch {}
    }
    stdoutBuffer = "";
    clearDrag();
  };

  const startChild = () => {
    if (disposed || !desiredEnabled || process.platform !== "darwin") return;
    const binPath = resolveDragWatcherBinaryPath({
      resourcesPath: process.resourcesPath,
      preloadDir: input.preloadDir,
    });
    if (!binPath) return;

    const args = [
      "--margin",
      "6",
      "--pad",
      "48",
      "--parent-pid",
      String(process.pid),
      ...(desiredClamp ? ["--clamp"] : []),
    ];
    activeClamp = desiredClamp;
    stdoutBuffer = "";

    let proc: childProcess.ChildProcess;
    try {
      proc = childProcess.spawn(binPath, args, {
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      activeClamp = null;
      return;
    }
    child = proc;

    proc.stdout?.setEncoding("utf8");
    proc.stdout?.on("data", (chunk: string) => {
      if (child !== proc || disposed) return;
      stdoutBuffer += chunk;
      let nl = stdoutBuffer.indexOf("\n");
      while (nl >= 0) {
        const line = stdoutBuffer.slice(0, nl);
        stdoutBuffer = stdoutBuffer.slice(nl + 1);
        const evt = parseDragWatcherLine(line);
        if (evt?.event === "ready") {
          restartCount = 0;
        } else if (evt?.event === "drag-start") {
          if (!dragging) {
            dragging = true;
            input.onDragStart();
          }
        } else if (evt?.event === "drag-end") {
          clearDrag();
        }
        nl = stdoutBuffer.indexOf("\n");
      }
    });

    proc.on("exit", () => {
      if (child !== proc) return;
      child = null;
      activeClamp = null;
      clearDrag();
      if (!disposed && desiredEnabled && restartCount < 3) {
        restartCount += 1;
        restartTimer = setTimeout(() => {
          restartTimer = null;
          startChild();
        }, 1500 * restartCount);
      }
    });

    proc.on("error", () => {
      if (child !== proc) return;
      child = null;
      activeClamp = null;
      clearDrag();
    });
  };

  return {
    sync: (opts) => {
      if (disposed) return;
      desiredEnabled = opts.enabled;
      desiredClamp = opts.clamp;
      if (!desiredEnabled) {
        stopChild();
        return;
      }
      if (child && activeClamp === desiredClamp) return;
      stopChild();
      restartCount = 0;
      startChild();
    },
    dispose: () => {
      disposed = true;
      desiredEnabled = false;
      stopChild();
    },
  };
}

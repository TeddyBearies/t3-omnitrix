import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** The folder each process runs in, for the processes this computer will tell us about. */
export function processFolders(pids: ReadonlyArray<number>): ReadonlyMap<number, string> {
  const folders = new Map<number, string>();
  if (pids.length === 0) return folders;
  if (NodeFS.existsSync("/proc/self/cwd")) {
    for (const pid of pids) {
      try {
        folders.set(pid, NodeFS.readlinkSync(`/proc/${pid}/cwd`));
      } catch {
        // Another user's process keeps its folder to itself.
      }
    }
    return folders;
  }
  // Without lsof, as on Windows, there is no output and every folder stays unknown.
  const listed = NodeChildProcess.spawnSync(
    "lsof",
    ["-a", "-w", "-d", "cwd", "-Fpn", "-p", pids.join(",")],
    { encoding: "utf8", timeout: 3_000, windowsHide: true },
  );
  let pid = 0;
  for (const line of (listed.stdout ?? "").split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid > 0) folders.set(pid, line.slice(1));
  }
  return folders;
}

/** Whether a folder is the project's own or inside it, seeing through links. */
export function isInside(projectFolder: string, folder: string): boolean {
  const real = (path: string) => {
    try {
      return NodeFS.realpathSync(path);
    } catch {
      return path;
    }
  };
  const relative = NodePath.relative(real(projectFolder), real(folder));
  return !relative.startsWith("..") && !NodePath.isAbsolute(relative);
}

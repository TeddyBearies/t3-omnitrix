import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  applyServerConfigPatch,
  createDefaultDeviceConfig,
  createDefaultServerConfig,
  normalizeDeviceConfig,
  normalizeServerConfig,
  type OmnitrixDeviceConfig,
  type OmnitrixRuntimeInfo,
  type OmnitrixServerConfig,
  type PartialServerConfigPatch,
} from "./index.js";

export function omnitrixPaths(
  homeDir: string = os.homedir(),
  t3Home: string | undefined = process.env.T3CODE_HOME,
) {
  const explicitHome = typeof t3Home === "string" && t3Home.trim().length > 0 ? t3Home.trim() : null;
  const t3RootDir = explicitHome ?? path.join(homeDir, ".t3");
  const omnitrixBaseDir = explicitHome ?? path.join(t3RootDir, "omnitrix");
  const omnitrixStateDir = path.join(omnitrixBaseDir, "userdata");
  const officialStateDir = path.join(t3RootDir, "userdata");
  const stateDir =
    explicitHome !== null
      ? officialStateDir
      : fs.existsSync(omnitrixStateDir)
        ? omnitrixStateDir
        : officialStateDir;
  return {
    t3RootDir,
    officialStateDir,
    omnitrixStateDir,
    stateDir,
    repackerDir: path.join(t3RootDir, "omnitrix-repacker"),
    jetrayLinkPath: path.join(t3RootDir, "jetray-link.json"),
  };
}

export function t3UserDataDir(homeDir: string = os.homedir()): string {
  return omnitrixPaths(homeDir).stateDir;
}

export function serverConfigPath(homeDir?: string): string {
  return path.join(t3UserDataDir(homeDir), "omnitrix-server-config.json");
}

export function deviceConfigPath(homeDir?: string): string {
  return path.join(t3UserDataDir(homeDir), "omnitrix-device-config.json");
}

export function runtimeInfoPath(homeDir?: string): string {
  return path.join(t3UserDataDir(homeDir), "omnitrix-runtime.json");
}

/** Atomic JSON write (write temp file in same dir, then rename) to avoid half-written reads. */
export function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

export function readServerConfig(homeDir?: string): OmnitrixServerConfig {
  const filePath = serverConfigPath(homeDir);
  if (!fs.existsSync(filePath)) {
    return createDefaultServerConfig("full");
  }
  try {
    return normalizeServerConfig(JSON.parse(fs.readFileSync(filePath, "utf8")));
  } catch {
    return createDefaultServerConfig("full");
  }
}

export function updateServerConfig(
  patch: PartialServerConfigPatch,
  homeDir?: string,
): OmnitrixServerConfig {
  const current = readServerConfig(homeDir);
  const next = applyServerConfigPatch(current, patch);
  writeJsonAtomic(serverConfigPath(homeDir), next);
  return next;
}

export function readDeviceConfig(homeDir?: string): OmnitrixDeviceConfig {
  const platform =
    process.platform === "win32" || process.platform === "linux" ? process.platform : "darwin";
  const filePath = deviceConfigPath(homeDir);
  if (!fs.existsSync(filePath)) {
    return createDefaultDeviceConfig(platform);
  }
  try {
    return normalizeDeviceConfig(JSON.parse(fs.readFileSync(filePath, "utf8")), platform);
  } catch {
    return createDefaultDeviceConfig(platform);
  }
}

export function writeDeviceConfig(config: OmnitrixDeviceConfig, homeDir?: string): void {
  const next: OmnitrixDeviceConfig = {
    ...config,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(deviceConfigPath(homeDir), next);
}

export function readRuntimeInfo(homeDir?: string): OmnitrixRuntimeInfo | null {
  const filePath = runtimeInfoPath(homeDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<OmnitrixRuntimeInfo>;
    if (
      typeof parsed.pid !== "number" ||
      typeof parsed.ipcPort !== "number" ||
      typeof parsed.ipcNonce !== "string"
    ) {
      return null;
    }
    // Verify PID is still alive
    try {
      process.kill(parsed.pid, 0);
    } catch {
      return null;
    }
    return parsed as OmnitrixRuntimeInfo;
  } catch {
    return null;
  }
}

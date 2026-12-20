// @effect-diagnostics globalTimers:off globalFetch:off globalDate:off globalConsole:off
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import type { OpenDesignSettings } from "../settings.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const EMBEDDED_DIR_NAME = "open-design-headless";
const DEV_EMBEDDED_DIR_NAME = ".open-design-headless";
const EMBEDDED_DAEMON_REL = NodePath.join("apps", "daemon", "dist", "t3-od-daemon.mjs");
const EMBEDDED_CLI_REL = NodePath.join("apps", "daemon", "dist", "od-cli.mjs");
const LEGACY_T3_APP = "T3 Code Projects.app";

export interface OpenDesignAppPaths {
  readonly isEmbedded: boolean;
  readonly runtimeRoot: string;
  readonly resourceRoot: string;
  readonly appBundlePath: string;
  readonly activePayloadAppPath: string;
  readonly resourcesDir: string;
  readonly nodeBin: string;
  readonly odBin: string;
  readonly daemonEntryPath: string | null;
  readonly daemonSidecarPath: string | null;
  readonly velaBin: string;
  readonly hyperframesBin: string;
  readonly dataDir: string;
  readonly installationDir: string;
  readonly skillsDir: string;
  readonly designSystemsDir: string;
}

export interface OpenDesignDaemonEndpoints {
  readonly daemonUrl: string;
  readonly webUrl: string | null;
  readonly version: string | null;
  readonly paths: OpenDesignAppPaths;
}

const HEALTH_CACHE_TTL_MS = 5_000;

let cachedDaemonUrl: string | null = null;
let cachedWebUrl: string | null = null;
let cachedVersion: string | null = null;
let cachedHealthyAt = 0;
let managedSidecarPid: number | null = null;
let exitCleanupRegistered = false;
let inFlightResolve: Promise<OpenDesignDaemonEndpoints | null> | null = null;
let lastDaemonStartError: string | null = null;

export function getLastOpenDesignDaemonError(): string | null {
  return lastDaemonStartError;
}

function registerProcessExitCleanup(): void {
  if (exitCleanupRegistered) return;
  exitCleanupRegistered = true;
  const terminateManagedDaemon = () => {
    const pid = managedSidecarPid;
    managedSidecarPid = null;
    if (pid !== null) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // already exited
      }
    }
  };
  process.once("exit", terminateManagedDaemon);
  process.once("SIGTERM", terminateManagedDaemon);
  process.once("SIGINT", terminateManagedDaemon);
}

export function computeManagedOpenDesignProjectId(
  normalizedCwd: string,
  projectTypeId?: string,
): string {
  const projectKey = projectTypeId ? `${normalizedCwd}\0${projectTypeId}` : normalizedCwd;
  return "t3-" + NodeCrypto.createHash("sha256").update(projectKey).digest("hex").slice(0, 32);
}

export async function cancelOpenDesignDaemonRun(daemonUrl: string, runId: string): Promise<void> {
  if (!daemonUrl || !runId) return;
  try {
    await fetch(new URL(`/api/runs/${encodeURIComponent(runId)}/cancel`, daemonUrl), {
      method: "POST",
      headers: {
        Origin: new URL(daemonUrl).origin,
        "x-od-client": "desktop",
      },
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // best-effort cancel
  }
}

function resolveHomeDir(env: NodeJS.ProcessEnv): string {
  return env.HOME?.trim() || NodeOS.homedir();
}

export function resolveOpenDesignDataDir(env: NodeJS.ProcessEnv): string {
  return (
    env.OD_DATA_DIR?.trim() ||
    NodePath.join(
      resolveHomeDir(env),
      "Library/Application Support/Open Design/namespaces/release-stable/data",
    )
  );
}

export function resolveOpenDesignInstallationDir(dataDir: string, env: NodeJS.ProcessEnv): string {
  const explicit = env.OD_INSTALLATION_DIR?.trim();
  if (explicit) return explicit;
  const normalized = dataDir.replaceAll("\\", "/");
  const marker = "/namespaces/";
  const idx = normalized.indexOf(marker);
  if (idx > 0) {
    return dataDir.slice(0, idx);
  }
  return dataDir;
}

function isValidEmbeddedRuntimeDir(dir: string | null | undefined): dir is string {
  if (!dir) return false;
  return (
    NodeFS.existsSync(NodePath.join(dir, EMBEDDED_DAEMON_REL)) &&
    NodeFS.existsSync(NodePath.join(dir, EMBEDDED_CLI_REL))
  );
}

function findDevEmbeddedRuntimeDir(): string | null {
  try {
    let current = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
    for (let depth = 0; depth < 8; depth += 1) {
      const candidate = NodePath.join(current, DEV_EMBEDDED_DIR_NAME);
      if (isValidEmbeddedRuntimeDir(candidate)) return candidate;
      const parent = NodePath.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  } catch {
    // ignore
  }
  return null;
}

function resolveProcessResourcesEmbeddedDir(): string | null {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === "string" && resourcesPath.trim().length > 0) {
    const candidate = NodePath.join(resourcesPath, EMBEDDED_DIR_NAME);
    if (isValidEmbeddedRuntimeDir(candidate)) return candidate;
  }
  const contentsMarker = `${NodePath.sep}Contents${NodePath.sep}`;
  const idx = process.execPath.indexOf(contentsMarker);
  if (idx !== -1) {
    const contentsDir = process.execPath.slice(0, idx + contentsMarker.length);
    const candidate = NodePath.join(contentsDir, "Resources", EMBEDDED_DIR_NAME);
    if (isValidEmbeddedRuntimeDir(candidate)) return candidate;
  }
  return null;
}

function resolveEmbeddedRuntimeDir(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
): string | null {
  const configured = settings.binaryPath?.trim() || "";
  if (configured && !configured.endsWith(".app") && isValidEmbeddedRuntimeDir(configured)) {
    return configured;
  }
  const envDir = env.OD_EMBEDDED_RUNTIME_DIR?.trim();
  if (isValidEmbeddedRuntimeDir(envDir)) return envDir;

  const fromProcessResources = resolveProcessResourcesEmbeddedDir();
  if (fromProcessResources) return fromProcessResources;

  const fromDevTree = findDevEmbeddedRuntimeDir();
  if (fromDevTree) return fromDevTree;

  const legacyRuntime = NodePath.join(
    resolveHomeDir(env),
    "Applications",
    LEGACY_T3_APP,
    "Contents",
    "Resources",
    EMBEDDED_DIR_NAME,
  );
  return isValidEmbeddedRuntimeDir(legacyRuntime) ? legacyRuntime : null;
}

function resolveEmbeddedNodeBin(env: NodeJS.ProcessEnv): string {
  const explicit = env.OD_EMBEDDED_NODE_BIN?.trim();
  if (explicit && NodeFS.existsSync(explicit)) return explicit;
  // In Electron, use the host's native module ABI.
  if (process.versions.electron) return process.execPath;
  const legacyElectron = NodePath.join(
    resolveHomeDir(env),
    "Applications",
    LEGACY_T3_APP,
    "Contents",
    "MacOS",
    "T3 Code (Beta)",
  );
  return NodeFS.existsSync(legacyElectron) ? legacyElectron : process.execPath;
}

function findActiveLauncherPayloadApp(homeDir: string): string | null {
  const versionsDir = NodePath.join(
    homeDir,
    "Library/Application Support/Open Design/launcher/channels/stable/namespaces/release-stable/versions",
  );
  if (!NodeFS.existsSync(versionsDir)) return null;
  try {
    const entries = NodeFS.readdirSync(versionsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of entries) {
      const candidate = NodePath.join(versionsDir, version, "payload/Open Design.app");
      if (
        NodeFS.existsSync(
          NodePath.join(candidate, "Contents/Resources/app/prebundled/daemon/daemon-cli.mjs"),
        )
      ) {
        return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function resolveLegacyAppPaths(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
): OpenDesignAppPaths | null {
  const homeDir = resolveHomeDir(env);
  const configured = settings.binaryPath?.trim() || "";
  const candidates = [
    ...(configured.endsWith(".app") ? [configured] : []),
    "/Applications/Open Design.app",
    NodePath.join(homeDir, "Applications/Open Design.app"),
  ];
  const appBundlePath = candidates.find((candidate) => NodeFS.existsSync(candidate));
  const activePayloadAppPath = findActiveLauncherPayloadApp(homeDir) ?? appBundlePath ?? null;
  if (!activePayloadAppPath) return null;

  const bundleForHelper = appBundlePath ?? activePayloadAppPath;
  const nodeBinCandidates = [
    NodePath.join(
      bundleForHelper,
      "Contents/Frameworks/Open Design Helper.app/Contents/MacOS/Open Design Helper",
    ),
    NodePath.join(
      activePayloadAppPath,
      "Contents/Frameworks/Open Design Helper.app/Contents/MacOS/Open Design Helper",
    ),
    process.execPath,
  ];
  const nodeBin =
    nodeBinCandidates.find((candidate) => NodeFS.existsSync(candidate)) ?? process.execPath;

  const resourcesDir = NodePath.join(activePayloadAppPath, "Contents/Resources");
  const odBin = NodePath.join(resourcesDir, "app/prebundled/daemon/daemon-cli.mjs");
  if (!NodeFS.existsSync(odBin)) return null;
  const sidecarCandidate = NodePath.join(resourcesDir, "app/prebundled/daemon/daemon-sidecar.mjs");
  const daemonSidecarPath = NodeFS.existsSync(sidecarCandidate) ? sidecarCandidate : null;

  const resourceRoot = NodePath.join(resourcesDir, "open-design");
  const velaBin = NodePath.join(resourceRoot, "bin/vela");
  const hyperframesBin = NodePath.join(
    resourceRoot,
    "bin/node_modules/@hyperframes/producer/dist/cli.js",
  );
  const dataDir = resolveOpenDesignDataDir(env);
  const installationDir = resolveOpenDesignInstallationDir(dataDir, env);
  const skillsDir = NodePath.join(resourceRoot, "skills");
  const designSystemsDir = NodePath.join(resourceRoot, "design-systems");

  return {
    isEmbedded: false,
    runtimeRoot: activePayloadAppPath,
    resourceRoot,
    appBundlePath: bundleForHelper,
    activePayloadAppPath,
    resourcesDir,
    nodeBin,
    odBin,
    daemonEntryPath: daemonSidecarPath,
    daemonSidecarPath,
    velaBin,
    hyperframesBin,
    dataDir,
    installationDir,
    skillsDir,
    designSystemsDir,
  };
}

export function resolveOpenDesignAppPaths(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
): OpenDesignAppPaths | null {
  const configured = settings.binaryPath?.trim() || "";
  // Honor an explicit custom `.app` override only when the user pointed settings at a non-default bundle.
  if (
    configured &&
    configured.endsWith(".app") &&
    configured !== "/Applications/Open Design.app" &&
    NodeFS.existsSync(configured)
  ) {
    const legacyOverride = resolveLegacyAppPaths(settings, env);
    if (legacyOverride) return legacyOverride;
  }

  // Primary path: T3 Code's built-in GUI-free headless Open Design runtime.
  const embeddedRoot = resolveEmbeddedRuntimeDir(settings, env);
  if (embeddedRoot) {
    const resourceRoot = NodePath.join(embeddedRoot, "resources");
    const daemonEntryPath = NodePath.join(embeddedRoot, EMBEDDED_DAEMON_REL);
    const odBin = NodePath.join(embeddedRoot, EMBEDDED_CLI_REL);
    const dataDir = resolveOpenDesignDataDir(env);
    const installationDir = resolveOpenDesignInstallationDir(dataDir, env);
    const nodeBin = resolveEmbeddedNodeBin(env);
    const velaBin = NodePath.join(resourceRoot, "bin/vela");
    const hyperframesBin = NodePath.join(
      embeddedRoot,
      "node_modules/@hyperframes/producer/dist/cli.js",
    );

    return {
      isEmbedded: true,
      runtimeRoot: embeddedRoot,
      resourceRoot,
      appBundlePath: embeddedRoot,
      activePayloadAppPath: embeddedRoot,
      resourcesDir: resourceRoot,
      nodeBin,
      odBin,
      daemonEntryPath,
      daemonSidecarPath: daemonEntryPath,
      velaBin,
      hyperframesBin,
      dataDir,
      installationDir,
      skillsDir: NodePath.join(resourceRoot, "skills"),
      designSystemsDir: NodePath.join(resourceRoot, "design-systems"),
    };
  }

  // Fallback for environments where the embedded headless bundle has not been built yet.
  return resolveLegacyAppPaths(settings, env);
}

async function probeDaemonHealth(
  baseUrl: string,
  timeoutMs = 2_000,
): Promise<{ readonly ok: boolean; readonly version: string | null }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/health`, {
        signal: controller.signal,
      });
      if (!response.ok) return { ok: false, version: null };
      const data = (await response.json()) as {
        readonly status?: unknown;
        readonly ok?: unknown;
        readonly version?: unknown;
      };
      if (data?.ok !== true && data?.status !== "ok") return { ok: false, version: null };
      return {
        ok: true,
        version: typeof data.version === "string" ? data.version : null,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { ok: false, version: null };
  }
}

async function discoverLegacyListeningPorts(): Promise<{
  readonly daemonUrls: ReadonlyArray<string>;
}> {
  try {
    // Pass -ww so macOS `ps` does not truncate long app/daemon command lines at 80 columns.
    const { stdout: psStdout } = await execFileAsync("ps", ["-awwxo", "pid,command"], {
      timeout: 3_000,
    });
    const daemonPids: Array<string> = [];
    for (const line of psStdout.split("\n")) {
      const match = /^(\d+)\s+(.+)$/.exec(line.trim());
      if (!match) continue;
      const [, pid, command] = match;
      if (
        pid &&
        command &&
        (/t3-od-daemon\.mjs/.test(command) ||
          (command.includes("Open Design") &&
            /prebundled\/daemon\/(?:index|daemon-sidecar)\.mjs/.test(command)))
      ) {
        daemonPids.push(pid);
      }
    }
    if (daemonPids.length === 0) return { daemonUrls: [] };
    const { stdout: lsofStdout } = await execFileAsync(
      "lsof",
      ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", daemonPids.join(",")],
      { timeout: 3_000 },
    );
    const daemonUrls: Array<string> = [];
    for (const line of lsofStdout.split("\n")) {
      const portMatch = /\b(\d+)\s+.*TCP\s+(?:127\.0\.0\.1|\*|\[::1\]):(\d+)\s+\(LISTEN\)/.exec(
        line,
      );
      if (!portMatch?.[2]) continue;
      const url = `http://127.0.0.1:${portMatch[2]}`;
      if (!daemonUrls.includes(url)) daemonUrls.push(url);
    }
    return { daemonUrls };
  } catch {
    return { daemonUrls: [] };
  }
}

async function pickAvailablePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function buildDaemonSpawnEnv(
  paths: OpenDesignAppPaths,
  env: NodeJS.ProcessEnv,
  port: number,
): NodeJS.ProcessEnv {
  return {
    ...env,
    ELECTRON_RUN_AS_NODE: "1",
    OD_PORT: String(port),
    OD_BIND_HOST: "127.0.0.1",
    OD_DATA_DIR: paths.dataDir,
    OD_INSTALLATION_DIR: paths.installationDir,
    OD_RESOURCE_ROOT: paths.resourceRoot,
    OD_NODE_BIN: paths.nodeBin,
    OD_BIN: paths.odBin,
    ...(NodeFS.existsSync(paths.velaBin) ? { OPEN_DESIGN_VELA_CLI_BIN: paths.velaBin } : {}),
    ...(NodeFS.existsSync(paths.hyperframesBin)
      ? { OD_HYPERFRAMES_BIN: paths.hyperframesBin }
      : {}),
    ...(!paths.isEmbedded
      ? {
          OD_SIDECAR_NAMESPACE: "release-stable",
          OD_SIDECAR_SOURCE: "packaged",
        }
      : {}),
  };
}

async function spawnEmbeddedHeadlessDaemonOnce(
  paths: OpenDesignAppPaths,
  env: NodeJS.ProcessEnv,
): Promise<{
  readonly url: string | null;
  readonly retryable: boolean;
  readonly error: string | null;
}> {
  const entryPath = paths.daemonEntryPath ?? paths.daemonSidecarPath;
  if (!entryPath) {
    return { url: null, retryable: false, error: "Embedded daemon entrypoint not found." };
  }
  try {
    const port = await pickAvailablePort();
    if (!port) {
      return { url: null, retryable: true, error: "Could not allocate a localhost port." };
    }
    NodeFS.mkdirSync(paths.dataDir, { recursive: true });
    registerProcessExitCleanup();

    const child = NodeChildProcess.spawn(paths.nodeBin, [entryPath], {
      cwd: paths.runtimeRoot,
      detached: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: buildDaemonSpawnEnv(paths, env, port),
    });

    let stderrTail = "";
    let stdoutReady = false;
    child.stderr?.on("data", (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-2000);
    });
    child.stdout?.on("data", (chunk) => {
      if (!stdoutReady && String(chunk).includes("listening on http://")) {
        stdoutReady = true;
      }
    });

    if (typeof child.pid === "number") {
      managedSidecarPid = child.pid;
    }

    let exited = false;
    let exitCode: number | null = null;
    child.once("exit", (code) => {
      exited = true;
      exitCode = code;
      if (typeof child.pid === "number" && managedSidecarPid === child.pid) {
        managedSidecarPid = null;
      }
    });

    const url = `http://127.0.0.1:${port}`;
    // Allow 30s on cold boot / heavily loaded machines while still resolving immediately once listening.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (exited) {
        const detail = stderrTail.trim() || `exit code ${exitCode ?? "unknown"}`;
        console.error(`[open-design] embedded daemon exited early:\n${detail}`);
        return {
          url: null,
          retryable: true,
          error: `Embedded daemon exited early (${detail.slice(0, 180)}).`,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, stdoutReady ? 50 : 250));
      const probe = await probeDaemonHealth(url, 1_500);
      if (probe.ok) return { url, retryable: false, error: null };
    }
    const timeoutDetail = stderrTail.trim()
      ? `Timed out waiting for daemon health (${stderrTail.trim().slice(0, 180)}).`
      : "Timed out after 30s waiting for embedded Open Design daemon health check.";
    console.error(`[open-design] embedded daemon health timeout:\n${timeoutDetail}`);
    if (typeof child.pid === "number") {
      try {
        process.kill(child.pid, "SIGTERM");
      } catch {
        // ignore
      }
      if (managedSidecarPid === child.pid) managedSidecarPid = null;
    }
    return { url: null, retryable: false, error: timeoutDetail };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[open-design] failed to spawn embedded headless daemon:", error);
    return { url: null, retryable: false, error: message };
  }
}

/**
 * Spawns T3 Code's embedded GUI-free Open Design daemon directly (or legacy sidecar fallback).
 * Zero Electron windows, zero external Open Design.app launch.
 */
async function spawnEmbeddedHeadlessDaemon(
  paths: OpenDesignAppPaths,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const first = await spawnEmbeddedHeadlessDaemonOnce(paths, env);
  if (first.url) {
    lastDaemonStartError = null;
    return first.url;
  }
  if (first.retryable) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const second = await spawnEmbeddedHeadlessDaemonOnce(paths, env);
    if (second.url) {
      lastDaemonStartError = null;
      return second.url;
    }
    lastDaemonStartError = second.error ?? first.error;
    return null;
  }
  lastDaemonStartError = first.error;
  return null;
}

async function resolveOpenDesignDaemonInner(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
  options?: { readonly autoStart?: boolean },
): Promise<OpenDesignDaemonEndpoints | null> {
  const paths = resolveOpenDesignAppPaths(settings, env);
  if (!paths) return null;

  const explicitUrl = settings.serverUrl?.trim() || env.OD_DAEMON_URL?.trim() || "";
  if (explicitUrl) {
    const normalized = explicitUrl.replace(/\/+$/, "");
    const probe = await probeDaemonHealth(normalized);
    if (probe.ok) {
      return {
        daemonUrl: normalized,
        webUrl: null,
        version: probe.version,
        paths,
      };
    }
    return null;
  }

  if (cachedDaemonUrl) {
    if (Date.now() - cachedHealthyAt < HEALTH_CACHE_TTL_MS) {
      return {
        daemonUrl: cachedDaemonUrl,
        webUrl: cachedWebUrl,
        version: cachedVersion,
        paths,
      };
    }
    const probe = await probeDaemonHealth(cachedDaemonUrl, 1_500);
    if (probe.ok) {
      cachedVersion = probe.version;
      cachedHealthyAt = Date.now();
      return {
        daemonUrl: cachedDaemonUrl,
        webUrl: null,
        version: probe.version,
        paths,
      };
    }
    cachedDaemonUrl = null;
    cachedVersion = null;
    cachedHealthyAt = 0;
  }

  // Reuse an already-running headless daemon if one is alive on localhost.
  const discovered = await discoverLegacyListeningPorts();
  for (const candidateUrl of discovered.daemonUrls) {
    const probe = await probeDaemonHealth(candidateUrl, 2_000);
    if (probe.ok) {
      cachedDaemonUrl = candidateUrl;
      cachedWebUrl = null;
      cachedVersion = probe.version;
      cachedHealthyAt = Date.now();
      return {
        daemonUrl: candidateUrl,
        webUrl: null,
        version: probe.version,
        paths,
      };
    }
  }

  if (options?.autoStart !== false) {
    const daemonUrl = await spawnEmbeddedHeadlessDaemon(paths, env);
    if (daemonUrl) {
      const probe = await probeDaemonHealth(daemonUrl, 1_500);
      if (probe.ok) {
        cachedDaemonUrl = daemonUrl;
        cachedWebUrl = null;
        cachedVersion = probe.version;
        cachedHealthyAt = Date.now();
        return {
          daemonUrl,
          webUrl: null,
          version: probe.version,
          paths,
        };
      }
    }
  }

  return null;
}

export async function resolveOpenDesignDaemon(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
  options?: { readonly autoStart?: boolean },
): Promise<OpenDesignDaemonEndpoints | null> {
  if (inFlightResolve) {
    return await inFlightResolve;
  }
  const pending = resolveOpenDesignDaemonInner(settings, env, options);
  inFlightResolve = pending;
  try {
    return await pending;
  } finally {
    if (inFlightResolve === pending) {
      inFlightResolve = null;
    }
  }
}

export async function reconnectOpenDesignDaemon(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
): Promise<OpenDesignDaemonEndpoints | null> {
  const stalePid = managedSidecarPid;
  managedSidecarPid = null;
  if (stalePid !== null) {
    try {
      process.kill(stalePid, "SIGTERM");
    } catch {
      // process already exited
    }
  }
  cachedDaemonUrl = null;
  cachedWebUrl = null;
  cachedVersion = null;
  cachedHealthyAt = 0;
  inFlightResolve = null;
  return await resolveOpenDesignDaemon(settings, env, { autoStart: true });
}

export async function fetchOpenDesignJson<T = unknown>(
  daemonUrl: string,
  path: string,
  init?: RequestInit & { readonly timeoutMs?: number },
): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${daemonUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        Origin: daemonUrl.replace(/\/+$/, ""),
        "x-od-client": "desktop",
        ...(typeof init?.body === "string" ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
      signal: init?.signal ?? controller.signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `Open Design daemon ${init?.method ?? "GET"} ${path} failed (${response.status}): ${text || response.statusText}`,
      );
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function runOpenDesignCli(
  paths: OpenDesignAppPaths,
  daemonUrl: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string;
    readonly projectId?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly timeoutMs?: number;
  },
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options?.env,
    ELECTRON_RUN_AS_NODE: "1",
    OD_NODE_BIN: paths.nodeBin,
    OD_BIN: paths.odBin,
    OD_RESOURCE_ROOT: paths.resourceRoot,
    OD_INSTALLATION_DIR: paths.installationDir,
    ...(NodeFS.existsSync(paths.velaBin) ? { OPEN_DESIGN_VELA_CLI_BIN: paths.velaBin } : {}),
    ...(NodeFS.existsSync(paths.hyperframesBin)
      ? { OD_HYPERFRAMES_BIN: paths.hyperframesBin }
      : {}),
    OD_DAEMON_URL: daemonUrl,
    OD_DATA_DIR: paths.dataDir,
    ...(options?.projectId ? { OD_PROJECT_ID: options.projectId } : {}),
    ...(options?.cwd ? { OD_PROJECT_DIR: options.cwd } : {}),
  };
  try {
    const { stdout, stderr } = await execFileAsync(paths.nodeBin, [paths.odBin, ...args], {
      cwd: options?.cwd ?? process.cwd(),
      env,
      timeout: options?.timeoutMs ?? 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), exitCode: 0 };
  } catch (error) {
    const failure = error as {
      readonly stdout?: unknown;
      readonly stderr?: unknown;
      readonly code?: unknown;
      readonly message?: unknown;
    };
    return {
      stdout: typeof failure.stdout === "string" ? failure.stdout : "",
      stderr:
        typeof failure.stderr === "string" && failure.stderr.trim()
          ? failure.stderr
          : typeof failure.message === "string"
            ? failure.message
            : String(error),
      exitCode: typeof failure.code === "number" ? failure.code : 1,
    };
  }
}

export const OMNITRIX_BUNDLE_ID = "com.t3tools.omnitrix";
export const OMNITRIX_DEV_BUNDLE_ID = "com.t3tools.omnitrix.dev";
export const OMNITRIX_DISPLAY_NAME = "T3 Omnitrix";
export const OMNITRIX_USER_DATA_DIR_NAME = "t3-omnitrix";
export const OMNITRIX_DEV_USER_DATA_DIR_NAME = "t3-omnitrix-dev";
export const OMNITRIX_HOME_SUBDIR = "omnitrix";
export const OMNITRIX_IDENTITY_MARKER_FILE = "omnitrix-identity.json";
export const OMNITRIX_MIGRATION_MARKER_FILE = ".migrated-from-t3code";

export type OmnitrixJoinPath = (first: string, ...segments: string[]) => string;

export interface OmnitrixPathsInput {
  readonly homeDir: string;
  readonly t3Home?: string | null | undefined;
  readonly isDevelopment?: boolean | undefined;
  readonly isolatedIdentity?: boolean | undefined;
  readonly joinPath?: OmnitrixJoinPath | undefined;
}

export interface OmnitrixPaths {
  readonly t3RootDir: string;
  readonly officialStateDir: string;
  readonly baseDir: string;
  readonly stateDir: string;
  readonly serverConfigPath: string;
  readonly dialPositionPath: string;
  readonly repackerDir: string;
  readonly repackerScriptPath: string;
  readonly updateLockPath: string;
  readonly updateStatusPath: string;
  readonly updateLogPath: string;
  readonly installedRecordPath: string;
  readonly jetrayLinkPath: string;
  readonly screenshotsDir: string;
}

const defaultJoinPath: OmnitrixJoinPath = (first, ...segments) => {
  const parts = [first, ...segments].filter((part) => part.length > 0);
  if (parts.length === 0) return "";
  const leading = parts[0]!.startsWith("/") ? "/" : "";
  const body = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ""))
    .filter((part) => part.length > 0)
    .join("/");
  return `${leading}${body}`;
};

export function normalizeT3Home(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves every Omnitrix data, config, updater and integration path from one place.
 * Honours `T3CODE_HOME` whenever set, and isolates Omnitrix under `<t3Root>/omnitrix`
 * when running with Omnitrix's separate identity.
 */
export function omnitrixPaths(input: OmnitrixPathsInput): OmnitrixPaths {
  const join = input.joinPath ?? defaultJoinPath;
  const explicitHome = normalizeT3Home(input.t3Home);
  const t3RootDir = explicitHome ?? join(input.homeDir, ".t3");
  const isDev = input.isDevelopment === true;
  const useDevSubdir = isDev && explicitHome === null;
  const officialStateDir = join(t3RootDir, useDevSubdir ? "dev" : "userdata");
  const baseDir =
    explicitHome !== null
      ? explicitHome
      : input.isolatedIdentity === true
        ? join(t3RootDir, OMNITRIX_HOME_SUBDIR)
        : t3RootDir;
  const stateDir = join(baseDir, useDevSubdir ? "dev" : "userdata");
  const repackerDir = join(t3RootDir, "omnitrix-repacker");

  return {
    t3RootDir,
    officialStateDir,
    baseDir,
    stateDir,
    serverConfigPath: join(stateDir, "omnitrix-server-config.json"),
    dialPositionPath: join(stateDir, "omnitrix-dial-pos.json"),
    repackerDir,
    repackerScriptPath: join(repackerDir, "omnitrix-repack.mjs"),
    updateLockPath: join(repackerDir, "update.lock"),
    updateStatusPath: join(repackerDir, "last-update.json"),
    updateLogPath: join(repackerDir, "update.log"),
    installedRecordPath: join(repackerDir, "installed.json"),
    jetrayLinkPath: join(t3RootDir, "jetray-link.json"),
    screenshotsDir: join(baseDir, "screenshots"),
  };
}

/** True when a packaged bundle path belongs to T3 Omnitrix rather than official T3 Code. */
export function isOmnitrixBundlePath(appPath: string, resourcesPath?: string): boolean {
  const haystack = `${appPath}\n${resourcesPath ?? ""}`.toLowerCase();
  return /(?:^|[/\\])t3 omnitrix(?:\.app)?(?:[/\\]|$)/i.test(haystack);
}

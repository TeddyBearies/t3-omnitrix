// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Pre-ready desktop bootstrap helper for Omnitrix identity and one-time data copy.
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  isOmnitrixBundlePath,
  OMNITRIX_IDENTITY_MARKER_FILE,
  OMNITRIX_MIGRATION_MARKER_FILE,
} from "@t3tools/shared/omnitrixPaths";

export interface DetectOmnitrixIdentityInput {
  readonly appPath: string;
  readonly resourcesPath: string;
  readonly isPackaged: boolean;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

/**
 * Returns true when running inside the T3 Omnitrix app bundle (or explicitly forced via env).
 * Official T3 Code builds and standard unit tests resolve to false.
 */
export function detectOmnitrixIdentity(input: DetectOmnitrixIdentityInput): boolean {
  const override = input.env?.T3_OMNITRIX_IDENTITY?.trim().toLowerCase();
  if (override === "1" || override === "true") return true;
  if (override === "0" || override === "false") return false;
  if (!input.isPackaged) return false;
  if (isOmnitrixBundlePath(input.appPath, input.resourcesPath)) return true;
  try {
    return fs.existsSync(path.join(input.resourcesPath, OMNITRIX_IDENTITY_MARKER_FILE));
  } catch {
    return false;
  }
}

const SKIP_ENTRIES = new Set([
  ".DS_Store",
  OMNITRIX_MIGRATION_MARKER_FILE,
  "server-owner.sqlite",
  "server-owner.sqlite-journal",
  "server-owner.sqlite-wal",
  "server-owner.sqlite-shm",
  "server-runtime.json",
  "logs",
  "opencode-servers",
  "antigravity-tmp",
  "statev2.sqlite",
  "statev2.sqlite-wal",
  "statev2.sqlite-shm",
]);

const CLONE_PREFERRED_DIRS = new Set(["providers", "speech", "attachments"]);

function copyEntry(src: string, dest: string, platform: NodeJS.Platform, preferClone: boolean) {
  if (platform === "darwin" && preferClone) {
    const res = childProcess.spawnSync("cp", ["-cRp", src, dest], {
      stdio: "ignore",
      timeout: 30_000,
    });
    if (res.status === 0 && fs.existsSync(dest)) return;
    fs.rmSync(dest, { recursive: true, force: true });
  }
  fs.cpSync(src, dest, { recursive: true, preserveTimestamps: true });
}

function copySqliteDatabase(
  officialStateDir: string,
  omnitrixStateDir: string,
  platform: NodeJS.Platform,
): boolean {
  const srcDb = path.join(officialStateDir, "statev2.sqlite");
  if (!fs.existsSync(srcDb)) return false;
  const destDb = path.join(omnitrixStateDir, "statev2.sqlite");
  if (fs.existsSync(destDb)) return false;

  const tmpDb = `${destDb}.migrating.${process.pid}`;
  fs.rmSync(tmpDb, { force: true });

  // Prefer sqlite3 online backup so the copy is crash-consistent even if official T3 Code is open.
  const sqliteCmd = platform === "darwin" ? "/usr/bin/sqlite3" : "sqlite3";
  const escapedDest = tmpDb.replaceAll("'", "''");
  const backup = childProcess.spawnSync(
    sqliteCmd,
    [srcDb, ".timeout 5000", `.backup '${escapedDest}'`],
    { stdio: "pipe", timeout: 60_000 },
  );
  if (backup.status === 0 && fs.existsSync(tmpDb) && fs.statSync(tmpDb).size > 0) {
    fs.renameSync(tmpDb, destDb);
    return true;
  }
  fs.rmSync(tmpDb, { force: true });

  // Fallback: copy main DB plus WAL/SHM companions together.
  fs.copyFileSync(srcDb, tmpDb);
  fs.renameSync(tmpDb, destDb);
  for (const suffix of ["-wal", "-shm"]) {
    const companion = `${srcDb}${suffix}`;
    if (fs.existsSync(companion)) {
      fs.copyFileSync(companion, `${destDb}${suffix}`);
    }
  }
  return true;
}

export interface OmnitrixDataMigrationResult {
  readonly migrated: boolean;
  /** What the legacy No project folder repair did on this launch. */
  readonly scratchLink?: LegacyScratchLinkResult;
  readonly skippedReason?:
    | "same-directory"
    | "no-source"
    | "already-migrated"
    | "destination-populated";
  readonly copiedEntries: ReadonlyArray<string>;
  readonly errors: ReadonlyArray<string>;
}

/** The one-time copy itself. Callers use `migrateOfficialDataToOmnitrixIfNeeded`, which also repairs folder links. */
function copyOfficialDataToOmnitrixIfNeeded(input: {
  readonly officialStateDir: string;
  readonly omnitrixStateDir: string;
  readonly platform?: NodeJS.Platform | undefined;
}): OmnitrixDataMigrationResult {
  const platform = input.platform ?? process.platform;
  const officialDir = path.resolve(input.officialStateDir);
  const omnitrixDir = path.resolve(input.omnitrixStateDir);

  if (officialDir === omnitrixDir) {
    return { migrated: false, skippedReason: "same-directory", copiedEntries: [], errors: [] };
  }
  const markerPath = path.join(omnitrixDir, OMNITRIX_MIGRATION_MARKER_FILE);
  if (fs.existsSync(markerPath)) {
    return { migrated: false, skippedReason: "already-migrated", copiedEntries: [], errors: [] };
  }
  if (!fs.existsSync(officialDir)) {
    return { migrated: false, skippedReason: "no-source", copiedEntries: [], errors: [] };
  }
  if (fs.existsSync(path.join(omnitrixDir, "statev2.sqlite"))) {
    fs.writeFileSync(
      markerPath,
      `${JSON.stringify({ migratedAt: new Date().toISOString(), sourceStateDir: officialDir, preexisting: true }, null, 2)}\n`,
      { mode: 0o600 },
    );
    return {
      migrated: false,
      skippedReason: "destination-populated",
      copiedEntries: [],
      errors: [],
    };
  }

  fs.mkdirSync(omnitrixDir, { recursive: true, mode: 0o700 });
  const copiedEntries: string[] = [];
  const errors: string[] = [];

  try {
    if (copySqliteDatabase(officialDir, omnitrixDir, platform)) {
      copiedEntries.push("statev2.sqlite");
    }
  } catch (error) {
    errors.push(`statev2.sqlite: ${error instanceof Error ? error.message : String(error)}`);
  }

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(officialDir, { withFileTypes: true });
  } catch (error) {
    errors.push(`readdir: ${error instanceof Error ? error.message : String(error)}`);
  }

  for (const entry of entries) {
    const name = entry.name;
    if (SKIP_ENTRIES.has(name) || name.endsWith(".tmp")) continue;
    const src = path.join(officialDir, name);
    const dest = path.join(omnitrixDir, name);
    if (fs.existsSync(dest)) continue;
    try {
      copyEntry(src, dest, platform, entry.isDirectory() && CLONE_PREFERRED_DIRS.has(name));
      copiedEntries.push(name);
    } catch (error) {
      errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  fs.writeFileSync(
    markerPath,
    `${JSON.stringify(
      {
        migratedAt: new Date().toISOString(),
        sourceStateDir: officialDir,
        copiedCount: copiedEntries.length,
        errors,
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );

  return { migrated: true, copiedEntries, errors };
}

export type LegacyScratchLinkOutcome =
  /** Nothing to do: no copy from T3 Code, no old No project folder, or the same data folder. */
  | "not-needed"
  /** Created the link. */
  | "linked"
  /** An empty folder was in the way; replaced it with the link. */
  | "replaced-empty-folder"
  /** The link was already in place. */
  | "already-linked"
  /** The new folder already holds files, or the link points elsewhere. Nothing was changed. */
  | "skipped"
  /** Something went wrong. Nothing was changed that needs undoing. */
  | "failed";

export interface LegacyScratchLinkResult {
  readonly outcome: LegacyScratchLinkOutcome;
  readonly legacyDir: string;
  readonly linkPath: string;
  readonly detail?: string;
}

const SCRATCH_DIR_NAME = "scratch";
const IGNORABLE_FOLDER_ENTRIES = new Set([".DS_Store"]);

function readMigrationMarker(omnitrixStateDir: string): { readonly preexisting: boolean } | null {
  try {
    const raw = fs.readFileSync(
      path.join(omnitrixStateDir, OMNITRIX_MIGRATION_MARKER_FILE),
      "utf8",
    );
    const parsed = JSON.parse(raw) as { preexisting?: unknown };
    return { preexisting: parsed.preexisting === true };
  } catch {
    return null;
  }
}

function lstatOrNull(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
}

/**
 * Links `<omnitrix base>/scratch` to T3 Code's old `scratch` folder so "No project" is recognised
 * after the copy. Moves nothing and rewrites no saved paths; deleting the link undoes it. Runs on
 * every launch, never throws, and leaves a populated new folder alone.
 */
export function ensureLegacyScratchLink(input: {
  readonly officialStateDir: string;
  readonly omnitrixStateDir: string;
  readonly platform?: NodeJS.Platform | undefined;
}): LegacyScratchLinkResult {
  const officialBase = path.dirname(path.resolve(input.officialStateDir));
  const omnitrixBase = path.dirname(path.resolve(input.omnitrixStateDir));
  const legacyDir = path.join(officialBase, SCRATCH_DIR_NAME);
  const linkPath = path.join(omnitrixBase, SCRATCH_DIR_NAME);
  const result = (outcome: LegacyScratchLinkOutcome, detail?: string): LegacyScratchLinkResult => ({
    outcome,
    legacyDir,
    linkPath,
    ...(detail === undefined ? {} : { detail }),
  });

  try {
    if (officialBase === omnitrixBase) return result("not-needed");
    // Only data copied from T3 Code holds paths under the old folder.
    const marker = readMigrationMarker(path.resolve(input.omnitrixStateDir));
    if (marker === null || marker.preexisting) return result("not-needed");
    const legacyStat = lstatOrNull(legacyDir);
    if (legacyStat === null || !legacyStat.isDirectory()) return result("not-needed");

    const existing = lstatOrNull(linkPath);
    if (existing === null) {
      fs.mkdirSync(omnitrixBase, { recursive: true });
      fs.symlinkSync(legacyDir, linkPath, input.platform === "win32" ? "junction" : "dir");
      return result("linked");
    }
    if (existing.isSymbolicLink()) {
      const target = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
      return target === legacyDir
        ? result("already-linked")
        : result("skipped", `The link already points to ${target}.`);
    }
    if (!existing.isDirectory()) return result("skipped", "A file is in the way.");

    const entries = fs.readdirSync(linkPath).filter((name) => !IGNORABLE_FOLDER_ENTRIES.has(name));
    if (entries.length > 0) {
      return result("skipped", "The folder already holds chats, so it was left as it is.");
    }
    for (const name of fs.readdirSync(linkPath))
      fs.rmSync(path.join(linkPath, name), { force: true });
    fs.rmdirSync(linkPath);
    fs.symlinkSync(legacyDir, linkPath, input.platform === "win32" ? "junction" : "dir");
    return result("replaced-empty-folder");
  } catch (error) {
    return result("failed", error instanceof Error ? error.message : String(error));
  }
}

/**
 * Copies T3 Code state into Omnitrix's own data directory the first time, and on every launch makes
 * sure the old No project folder is still found.
 */
export function migrateOfficialDataToOmnitrixIfNeeded(input: {
  readonly officialStateDir: string;
  readonly omnitrixStateDir: string;
  readonly platform?: NodeJS.Platform | undefined;
}): OmnitrixDataMigrationResult {
  const copied = copyOfficialDataToOmnitrixIfNeeded(input);
  const scratchLink = ensureLegacyScratchLink(input);
  if (scratchLink.outcome === "linked" || scratchLink.outcome === "replaced-empty-folder") {
    console.info(
      `[omnitrix] Linked ${scratchLink.linkPath} to ${scratchLink.legacyDir} so No project keeps working.`,
    );
  } else if (scratchLink.outcome === "skipped" || scratchLink.outcome === "failed") {
    console.warn(
      `[omnitrix] Could not link No project folders (${scratchLink.outcome}): ${scratchLink.detail ?? "no detail"}`,
    );
  }
  return { ...copied, scratchLink };
}

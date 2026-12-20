// @effect-diagnostics nodeBuiltinImport:off
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  OMNITRIX_IDENTITY_MARKER_FILE,
  OMNITRIX_MIGRATION_MARKER_FILE,
} from "@t3tools/shared/omnitrixPaths";
import {
  detectOmnitrixIdentity,
  migrateOfficialDataToOmnitrixIfNeeded,
} from "./OmnitrixIdentity.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("detectOmnitrixIdentity", () => {
  it("returns false for unpackaged dev/test runs unless explicitly forced", () => {
    expect(
      detectOmnitrixIdentity({
        appPath: "/Users/alice/Applications/T3 Omnitrix.app/Contents/Resources/app.asar",
        resourcesPath: "/Users/alice/Applications/T3 Omnitrix.app/Contents/Resources",
        isPackaged: false,
        env: {},
      }),
    ).toBe(false);
    expect(
      detectOmnitrixIdentity({
        appPath: "/repo",
        resourcesPath: "/repo",
        isPackaged: false,
        env: { T3_OMNITRIX_IDENTITY: "1" },
      }),
    ).toBe(true);
  });

  it("detects packaged T3 Omnitrix by bundle path or identity marker file", () => {
    expect(
      detectOmnitrixIdentity({
        appPath: "/Users/alice/Applications/T3 Omnitrix.app/Contents/Resources/app.asar",
        resourcesPath: "/Users/alice/Applications/T3 Omnitrix.app/Contents/Resources",
        isPackaged: true,
        env: {},
      }),
    ).toBe(true);

    const resourcesDir = makeTempDir("omnitrix-res-");
    expect(
      detectOmnitrixIdentity({
        appPath: path.join(resourcesDir, "app.asar"),
        resourcesPath: resourcesDir,
        isPackaged: true,
        env: {},
      }),
    ).toBe(false);

    fs.writeFileSync(path.join(resourcesDir, OMNITRIX_IDENTITY_MARKER_FILE), '{"app":"t3-omnitrix"}');
    expect(
      detectOmnitrixIdentity({
        appPath: path.join(resourcesDir, "app.asar"),
        resourcesPath: resourcesDir,
        isPackaged: true,
        env: {},
      }),
    ).toBe(true);
  });
});

describe("migrateOfficialDataToOmnitrixIfNeeded", () => {
  it("copies a populated T3 userdata copy (including WAL SQLite) cleanly without locks or logs, and is idempotent", () => {
    const root = makeTempDir("omnitrix-migrate-");
    const official = path.join(root, "userdata");
    const omnitrix = path.join(root, "omnitrix", "userdata");
    fs.mkdirSync(path.join(official, "clerk"), { recursive: true });
    fs.mkdirSync(path.join(official, "providers", "antigravity"), { recursive: true });
    fs.mkdirSync(path.join(official, "logs"), { recursive: true });
    fs.mkdirSync(path.join(official, "opencode-servers"), { recursive: true });

    fs.writeFileSync(path.join(official, "settings.json"), '{"theme":"dark"}');
    fs.writeFileSync(path.join(official, "omnitrix-server-config.json"), '{"preset":"full"}');
    fs.writeFileSync(path.join(official, "clerk", "clerk-tokens.json"), '{"token":"abc"}', {
      mode: 0o600,
    });
    fs.writeFileSync(path.join(official, "providers", "antigravity", "token.json"), '{"ok":true}');
    // Runtime lock and log artifacts that must NOT be copied:
    fs.writeFileSync(path.join(official, "server-runtime.json"), '{"pid":99999,"port":3773}');
    fs.writeFileSync(path.join(official, "server-owner.sqlite"), "lock");
    fs.writeFileSync(path.join(official, "logs", "server.log"), "huge old log");
    fs.writeFileSync(path.join(official, "opencode-servers", "pid"), "123");

    // Create a real WAL-mode SQLite DB if sqlite3 is available on this host.
    const dbSrc = path.join(official, "statev2.sqlite");
    const sqliteCmd = process.platform === "darwin" ? "/usr/bin/sqlite3" : "sqlite3";
    const createdDb = childProcess.spawnSync(
      sqliteCmd,
      [
        dbSrc,
        "PRAGMA journal_mode=WAL; CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT); INSERT INTO threads VALUES ('t1', 'Keep my threads');",
      ],
      { encoding: "utf8" },
    );

    const first = migrateOfficialDataToOmnitrixIfNeeded({
      officialStateDir: official,
      omnitrixStateDir: omnitrix,
    });
    expect(first.migrated).toBe(true);
    expect(first.errors).toEqual([]);
    expect(fs.existsSync(path.join(omnitrix, OMNITRIX_MIGRATION_MARKER_FILE))).toBe(true);
    expect(fs.readFileSync(path.join(omnitrix, "settings.json"), "utf8")).toBe('{"theme":"dark"}');
    expect(fs.readFileSync(path.join(omnitrix, "omnitrix-server-config.json"), "utf8")).toBe(
      '{"preset":"full"}',
    );
    expect(fs.readFileSync(path.join(omnitrix, "clerk", "clerk-tokens.json"), "utf8")).toBe(
      '{"token":"abc"}',
    );
    expect(
      fs.readFileSync(path.join(omnitrix, "providers", "antigravity", "token.json"), "utf8"),
    ).toBe('{"ok":true}');
    expect(fs.existsSync(path.join(omnitrix, "server-runtime.json"))).toBe(false);
    expect(fs.existsSync(path.join(omnitrix, "server-owner.sqlite"))).toBe(false);
    expect(fs.existsSync(path.join(omnitrix, "logs"))).toBe(false);
    expect(fs.existsSync(path.join(omnitrix, "opencode-servers"))).toBe(false);

    if (createdDb.status === 0) {
      const check = childProcess.spawnSync(
        sqliteCmd,
        [path.join(omnitrix, "statev2.sqlite"), "SELECT id, title FROM threads;"],
        { encoding: "utf8" },
      );
      expect(check.status).toBe(0);
      expect(check.stdout.trim()).toBe("t1|Keep my threads");
    }

    // Source directory remains untouched.
    expect(fs.existsSync(path.join(official, "server-runtime.json"))).toBe(true);
    expect(fs.existsSync(path.join(official, "logs", "server.log"))).toBe(true);

    // Mutate destination and re-run: second run must be a no-op.
    fs.writeFileSync(path.join(omnitrix, "settings.json"), '{"theme":"light"}');
    const second = migrateOfficialDataToOmnitrixIfNeeded({
      officialStateDir: official,
      omnitrixStateDir: omnitrix,
    });
    expect(second.migrated).toBe(false);
    expect(second.skippedReason).toBe("already-migrated");
    expect(fs.readFileSync(path.join(omnitrix, "settings.json"), "utf8")).toBe('{"theme":"light"}');
  });
});

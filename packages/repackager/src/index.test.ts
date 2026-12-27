import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  compareSemver,
  computeAsarHeaderHash,
  detectT3Installs,
  hasIsolatedOmnitrixIdentity,
  OMNITRIX_BUNDLE_ID,
  OMNITRIX_DISPLAY_NAME,
  OMNITRIX_FEATURE_SPECS,
  OMNITRIX_IDENTITY_MARKER_FILE,
  patchInfoPlistAsarHash,
  patchInfoPlistIdentity,
  readOmnitrixIdentityMetadata,
  resolveExplicitOmnitrixAppPath,
  resolveModpackBaseAppDecision,
  writeOmnitrixIdentityMarker,
} from "./index.js";

describe("repackager", () => {
  it("verifies all 18 Omnitrix features & modules are registered in the integrity manifest", () => {
    const ids = OMNITRIX_FEATURE_SPECS.map((f) => f.id);
    expect(ids).toEqual([
      "flyingWatch",
      "notchHud",
      "quickChat",
      "openDesignStudio",
      "promptEnhancer",
      "previewStudio",
      "inlineMediaAndReasoning",
      "projectsRail",
      "artifactsExplorer",
      "pooledUsage",
      "enhancedModelPicker",
      "omnitrixControlCenter",
      "clipsAndDrops",
      "unifiedProviderImport",
      "appTester",
      "usageReserves",
      "brainstorm",
      "agentDesktop",
    ]);
  });

  it("handles official T3 Code vs mod-pack version mismatches cleanly across platforms", () => {
    expect(compareSemver("0.1.11", "0.1.11")).toBe(0);
    expect(compareSemver("v0.1.12", "0.1.11")).toBe(1);
    expect(compareSemver("0.1.10", "0.1.11")).toBe(-1);

    expect(
      resolveModpackBaseAppDecision({
        platform: "darwin",
        officialVersion: "0.1.11",
        manifestVersion: "0.1.11",
      }),
    ).toEqual({ action: "use-installed" });

    expect(
      resolveModpackBaseAppDecision({
        platform: "darwin",
        officialVersion: "0.1.12",
        manifestVersion: "0.1.11",
      }),
    ).toEqual({
      action: "fetch-matching-mac",
      targetVersion: "0.1.11",
      installedVersion: "0.1.12",
    });

    const winMismatch = resolveModpackBaseAppDecision({
      platform: "win32",
      officialVersion: "0.1.12",
      manifestVersion: "0.1.11",
    });
    expect(winMismatch.action).toBe("mismatch-error");

    const forced = resolveModpackBaseAppDecision({
      platform: "win32",
      officialVersion: "0.1.12",
      manifestVersion: "0.1.11",
      allowMismatch: true,
    });
    expect(forced.action).toBe("use-installed");
    if (forced.action === "use-installed") {
      expect(forced.warning).toContain("0.1.12");
    }
  });

  it("computes SHA-256 over the ASAR header JSON and patches Info.plist hash cleanly", () => {
    const headerJson = JSON.stringify({ files: { "index.js": { size: 10, offset: "0" } } });
    const buf = Buffer.alloc(16 + Buffer.byteLength(headerJson));
    buf.writeUInt32LE(Buffer.byteLength(headerJson), 12);
    buf.write(headerJson, 16, "utf8");
    const hash = computeAsarHeaderHash(buf);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);

    const samplePlist = `
      <key>ElectronAsarIntegrity</key>
      <dict>
        <key>Resources/app.asar</key>
        <dict>
          <key>algorithm</key>
          <string>SHA256</string>
          <key>hash</key>
          <string>0000000000000000000000000000000000000000000000000000000000000000</string>
        </dict>
      </dict>
    `;
    const patched = patchInfoPlistAsarHash(samplePlist, hash);
    expect(patched).toContain(`<string>${hash}</string>`);
  });

  it("patches Info.plist with Omnitrix bundle id, display name, and non-conflicting URL schemes", () => {
    const samplePlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.t3tools.t3code</string>
  <key>CFBundleName</key>
  <string>T3 Code (Beta)</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>t3code</string>
        <string>t3code-dev</string>
      </array>
    </dict>
  </array>
</dict>
</plist>`;
    const patched = patchInfoPlistIdentity(samplePlist);
    expect(patched).toContain(`<key>CFBundleIdentifier</key>\n  <string>${OMNITRIX_BUNDLE_ID}</string>`);
    // CFBundleName must stay intact so macOS Electron finds `<CFBundleName> Helper*.app`.
    expect(patched).toContain("<key>CFBundleName</key>\n  <string>T3 Code (Beta)</string>");
    expect(patched).toContain(`<key>CFBundleDisplayName</key>\n\t<string>${OMNITRIX_DISPLAY_NAME}</string>`);
    expect(patched).toContain("<string>t3omnitrix</string>");
    expect(patched).not.toContain("<string>t3code</string>");
    expect(patched).not.toContain("<string>t3code-dev</string>");
  });

  it("detects isolated Omnitrix identity via marker file or bundle identifier", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-id-test-"));
    try {
      const appDir = path.join(tmp, "T3 Omnitrix.app");
      const resDir = path.join(appDir, "Contents", "Resources");
      fs.mkdirSync(resDir, { recursive: true });
      expect(hasIsolatedOmnitrixIdentity(appDir, "darwin")).toBe(false);
      fs.writeFileSync(path.join(resDir, OMNITRIX_IDENTITY_MARKER_FILE), '{"isolatedData":true}');
      expect(hasIsolatedOmnitrixIdentity(appDir, "darwin")).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Omnitrix identity metadata", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-identity-test-"));

  it("records the release a build was made from and reads it back", () => {
    const dir = tmp();
    writeOmnitrixIdentityMarker(dir, {
      releaseTag: "v0.3.2",
      t3Version: "0.1.11",
      commit: "abc123",
      builtAt: "2026-12-18T19:00:00Z",
    });
    const app = path.join(dir, "T3 Omnitrix.app");
    fs.mkdirSync(path.join(app, "Contents", "Resources"), { recursive: true });
    fs.copyFileSync(
      path.join(dir, OMNITRIX_IDENTITY_MARKER_FILE),
      path.join(app, "Contents", "Resources", OMNITRIX_IDENTITY_MARKER_FILE),
    );
    expect(readOmnitrixIdentityMetadata(app, "darwin")).toEqual({
      releaseTag: "v0.3.2",
      t3Version: "0.1.11",
      commit: "abc123",
      builtAt: "2026-12-18T19:00:00Z",
      recorded: true,
    });
    // Everything the marker always said is still there.
    expect(JSON.parse(fs.readFileSync(path.join(dir, OMNITRIX_IDENTITY_MARKER_FILE), "utf8"))).toMatchObject({
      app: "t3-omnitrix",
      bundleId: OMNITRIX_BUNDLE_ID,
      displayName: OMNITRIX_DISPLAY_NAME,
      isolatedData: true,
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("tells a local build (no release) from a build that predates the metadata", () => {
    const dir = tmp();
    const read = (meta?: Parameters<typeof writeOmnitrixIdentityMarker>[1]) => {
      const app = path.join(dir, `app-${Math.random()}`);
      const resources = path.join(app, "resources");
      writeOmnitrixIdentityMarker(resources, meta);
      return readOmnitrixIdentityMetadata(app, "win32");
    };
    expect(read({ releaseTag: null, t3Version: "0.1.11", commit: "dev", builtAt: "2026-12-20T00:00:00Z" })).toMatchObject({
      recorded: true,
      releaseTag: null,
    });
    expect(read()).toMatchObject({ recorded: false, releaseTag: null });
    expect(readOmnitrixIdentityMetadata(path.join(dir, "missing"), "win32")).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("explicit Omnitrix app path", () => {
  const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-apppath-test-")));

  it("accepts the running Omnitrix bundle wherever it lives, and detectT3Installs uses it", () => {
    const dir = tmp();
    const app = path.join(dir, "Applications", "T3 Omnitrix.app");
    writeOmnitrixIdentityMarker(path.join(app, "Contents", "Resources"));
    expect(resolveExplicitOmnitrixAppPath(app, "darwin")).toBe(app);
    expect(detectT3Installs(path.join(dir, "home"), "darwin", app).omnitrixAppPath).toBe(app);
    // Without it the default folder is still used.
    expect(detectT3Installs(path.join(dir, "home"), "darwin").omnitrixAppPath).toBe(
      path.join(dir, "home", "Applications", "T3 Omnitrix.app"),
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("refuses anything that is not an Omnitrix app, because an update swaps the path out", () => {
    const dir = tmp();
    const official = path.join(dir, "T3 Code.app");
    fs.mkdirSync(path.join(official, "Contents", "Resources"), { recursive: true });
    expect(() => resolveExplicitOmnitrixAppPath(official, "darwin")).toThrow(/not a T3 Omnitrix app/);
    expect(() => resolveExplicitOmnitrixAppPath(path.join(dir, "missing", "T3 Omnitrix.app"), "darwin")).toThrow(
      /not a T3 Omnitrix app/,
    );
    expect(() => resolveExplicitOmnitrixAppPath(path.join(dir, "Documents"), "darwin")).toThrow(/not an app bundle/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

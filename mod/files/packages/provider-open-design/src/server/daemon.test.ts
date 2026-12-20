// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { OpenDesignSettings } from "../settings.ts";
import { resolveOpenDesignAppPaths, resolveOpenDesignInstallationDir } from "./daemon.ts";

const decodeSettings = Schema.decodeSync(OpenDesignSettings);
const tempDirs: Array<string> = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

function makeEmbeddedFixture(): string {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-od-embedded-test-"));
  tempDirs.push(root);
  NodeFS.mkdirSync(NodePath.join(root, "apps/daemon/dist"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, "resources/skills"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, "resources/design-systems"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, "resources/bin"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, "apps/daemon/dist/t3-od-daemon.mjs"), "// daemon\n");
  NodeFS.writeFileSync(NodePath.join(root, "apps/daemon/dist/od-cli.mjs"), "// cli\n");
  NodeFS.writeFileSync(NodePath.join(root, "resources/bin/vela"), "#!/bin/sh\n");
  return root;
}

describe("resolveOpenDesignAppPaths (embedded headless runtime)", () => {
  it("resolves embedded headless runtime first from OD_EMBEDDED_RUNTIME_DIR", () => {
    const embeddedRoot = makeEmbeddedFixture();
    const settings = decodeSettings({});
    const resolved = resolveOpenDesignAppPaths(settings, {
      HOME: "/Users/example",
      OD_EMBEDDED_RUNTIME_DIR: embeddedRoot,
    });

    expect(resolved).not.toBeNull();
    expect(resolved?.isEmbedded).toBe(true);
    expect(resolved?.runtimeRoot).toBe(embeddedRoot);
    expect(resolved?.resourceRoot).toBe(NodePath.join(embeddedRoot, "resources"));
    expect(resolved?.daemonEntryPath).toBe(
      NodePath.join(embeddedRoot, "apps/daemon/dist/t3-od-daemon.mjs"),
    );
    expect(resolved?.odBin).toBe(NodePath.join(embeddedRoot, "apps/daemon/dist/od-cli.mjs"));
    expect(resolved?.velaBin).toBe(NodePath.join(embeddedRoot, "resources/bin/vela"));
    expect(resolved?.dataDir).toBe(
      "/Users/example/Library/Application Support/Open Design/namespaces/release-stable/data",
    );
    expect(resolved?.installationDir).toBe(
      "/Users/example/Library/Application Support/Open Design",
    );
  });

  it("supports pointing settings.binaryPath directly at an embedded runtime directory", () => {
    const embeddedRoot = makeEmbeddedFixture();
    const settings = decodeSettings({ binaryPath: embeddedRoot });
    const resolved = resolveOpenDesignAppPaths(settings, { HOME: "/Users/example" });

    expect(resolved?.isEmbedded).toBe(true);
    expect(resolved?.runtimeRoot).toBe(embeddedRoot);
  });
});

describe("resolveOpenDesignInstallationDir", () => {
  it("resolves channel root above namespaces/release-stable/data", () => {
    expect(
      resolveOpenDesignInstallationDir(
        "/Users/example/Library/Application Support/Open Design/namespaces/release-stable/data",
        {},
      ),
    ).toBe("/Users/example/Library/Application Support/Open Design");
  });

  it("honors explicit OD_INSTALLATION_DIR env override", () => {
    expect(
      resolveOpenDesignInstallationDir("/tmp/custom/data", {
        OD_INSTALLATION_DIR: "/tmp/custom-install",
      }),
    ).toBe("/tmp/custom-install");
  });
});

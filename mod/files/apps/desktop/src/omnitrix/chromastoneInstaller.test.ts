// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  chromastoneFolder,
  installChromastone,
  readChromastoneStatus,
} from "./chromastoneInstaller.ts";

const homes: string[] = [];
const makeHome = () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "chromastone-"));
  homes.push(home);
  return home;
};

afterEach(() => {
  for (const home of homes.splice(0)) NodeFS.rmSync(home, { recursive: true, force: true });
});

describe("Chromastone installer", () => {
  it("installs a loadable extension into the stable folder", () => {
    const home = makeHome();
    expect(readChromastoneStatus(home, true).installed).toBe(false);
    installChromastone(home);
    const folder = chromastoneFolder(home);
    const manifest = JSON.parse(
      NodeFS.readFileSync(NodePath.join(folder, "manifest.json"), "utf8"),
    );
    expect(manifest.name).toBe("Chromastone");
    for (const file of [manifest.background.service_worker, manifest.action.default_popup]) {
      expect(NodeFS.existsSync(NodePath.join(folder, file))).toBe(true);
    }
    expect(readChromastoneStatus(home, true)).toMatchObject({
      installed: true,
      updateAvailable: false,
      version: manifest.version,
    });
  });

  it("offers an update when a file differs, and replaces the folder", () => {
    const home = makeHome();
    installChromastone(home);
    const folder = chromastoneFolder(home);
    NodeFS.writeFileSync(NodePath.join(folder, "manifest.json"), "{}");
    NodeFS.writeFileSync(NodePath.join(folder, "stale.js"), "");
    expect(readChromastoneStatus(home, true).updateAvailable).toBe(true);
    installChromastone(home);
    expect(readChromastoneStatus(home, true).updateAvailable).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(folder, "stale.js"))).toBe(false);
  });
});

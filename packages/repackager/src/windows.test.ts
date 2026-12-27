import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import asar from "@electron/asar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAsarFile } from "./asar.js";
import { detectT3Installs, repackWinAppFromDists, windowsBaseApp } from "./index.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-win-"));
  vi.stubEnv("LOCALAPPDATA", path.join(dir, "local"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (root: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
};

/** Packaged as Windows T3 Code is: the server and web app in `server.asar`, the shell in `app.asar`. */
const install = async (folder: string, version: string) => {
  const app = path.join(dir, "local", "Programs", folder);
  const source = path.join(dir, `source-${folder}`);
  write(path.join(source, "app"), {
    "package.json": JSON.stringify({ name: "t3code", version }),
    "apps/desktop/dist-electron/main.cjs": "stock shell",
  });
  write(path.join(source, "server"), {
    "apps/server/dist/bin.mjs": "stock server",
    "apps/server/dist/client/index.html": "stock web",
    "node_modules/pty/pty.node": "native",
  });
  fs.mkdirSync(path.join(app, "resources"), { recursive: true });
  await asar.createPackage(path.join(source, "app"), path.join(app, "resources", "app.asar"));
  await asar.createPackageWithOptions(path.join(source, "server"), path.join(app, "resources", "server.asar"), {
    unpack: "**/*.node",
  });
  return app;
};

const repack = (upstreamAppPath: string, targetAppPath: string) => {
  write(path.join(dir, "dists"), {
    "server/bin.mjs": "omnitrix server",
    "server/bin.mjs.map": "debug only",
    "web/index.html": "omnitrix web",
    "desktop/main.cjs": "omnitrix shell",
  });
  repackWinAppFromDists({
    upstreamAppPath,
    targetAppPath,
    asarBinPath: path.join(path.dirname(createRequire(import.meta.url).resolve("@electron/asar")), "../bin/asar.js"),
    webDistDir: path.join(dir, "dists", "web"),
    serverDistDir: path.join(dir, "dists", "server"),
    desktopDistDir: path.join(dir, "dists", "desktop"),
    workDir: path.join(dir, ".work"),
  });
};

const read = (app: string, archive: string, name: string) => {
  const file = path.join(app, "resources", archive);
  asar.uncache(file);
  return readAsarFile(file, name)?.toString();
};

describe("installing Omnitrix on Windows", () => {
  it("finds official T3 Code and puts Omnitrix's server and web app where Windows runs them", async () => {
    const official = await install("t3code", "0.1.11");
    const installs = detectT3Installs(path.join(dir, "home"), "win32");
    expect(installs.officialAppPath).toBe(official);
    expect(installs.officialVersion).toBe("0.1.11");

    repack(official, installs.omnitrixAppPath);

    const omnitrix = installs.omnitrixAppPath;
    expect(read(omnitrix, "server.asar", "apps/server/dist/bin.mjs")).toBe("omnitrix server");
    expect(read(omnitrix, "server.asar", "apps/server/dist/client/index.html")).toBe("omnitrix web");
    expect(read(omnitrix, "server.asar", "node_modules/pty/pty.node")).toBe("native");
    expect(read(omnitrix, "app.asar", "apps/desktop/dist-electron/main.cjs")).toBe("omnitrix shell");
    expect(read(official, "server.asar", "apps/server/dist/bin.mjs")).toBe("stock server");
    // Neither debug maps nor a second copy of the web app are shipped.
    expect(read(omnitrix, "server.asar", "apps/server/dist/bin.mjs.map")).toBeUndefined();
    expect(read(omnitrix, "app.asar", "apps/server/dist/client/index.html")).toBeUndefined();

    // An update rebuilds in place from the copy that is already there.
    write(path.join(dir, "dists"), { "server/added.mjs": "new in this release" });
    repack(omnitrix, omnitrix);
    expect(read(omnitrix, "server.asar", "apps/server/dist/added.mjs")).toBe("new in this release");
    expect(read(omnitrix, "server.asar", "node_modules/pty/pty.node")).toBe("native");
  });

  it("builds on an Omnitrix already on the right version once official T3 Code has moved on", async () => {
    const official = await install("t3code", "0.1.17");
    const installs = detectT3Installs(path.join(dir, "home"), "win32");
    expect(() => windowsBaseApp(installs, "0.1.11")).toThrow("releases/tag/v0.1.11");

    const omnitrix = await install("T3 Omnitrix", "0.1.11");
    expect(windowsBaseApp(installs, "0.1.11")).toBe(omnitrix);
    expect(windowsBaseApp(installs, "0.1.17")).toBe(official);
    expect(windowsBaseApp(installs, "0.1.11", true)).toBe(official);
  });
});

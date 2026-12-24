import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import asar from "@electron/asar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readAsarFile, replaceAsarDirectory } from "./asar.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-asar-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (root: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
};

describe("replacing a folder inside an asar archive", () => {
  it("changes only that folder and leaves unpacked files where they are", async () => {
    write(path.join(dir, "app"), {
      "apps/server/dist/bin.mjs": "stock",
      "apps/server/dist/client/old.js": "stock client",
      "node_modules/pty/pty.node": "native bytes",
      "node_modules/pty/index.js": "module.exports = 1",
      "package.json": '{"version":"0.1.11"}',
    });
    write(path.join(dir, "next"), { "bin.mjs": "omnitrix, longer than before", "client/new.js": "é ☃" });
    const archive = path.join(dir, "server.asar");
    await asar.createPackageWithOptions(path.join(dir, "app"), archive, { unpack: "**/*.node" });

    replaceAsarDirectory({
      source: archive,
      target: archive,
      directory: "apps/server/dist",
      from: path.join(dir, "next"),
    });

    // Read back by the library Electron's own archives come from.
    asar.uncache(archive);
    asar.extractAll(archive, path.join(dir, "out"));
    const out = (name: string) => fs.readFileSync(path.join(dir, "out", name), "utf8");
    expect(out("apps/server/dist/bin.mjs")).toBe("omnitrix, longer than before");
    expect(out("apps/server/dist/client/new.js")).toBe("é ☃");
    expect(fs.existsSync(path.join(dir, "out/apps/server/dist/client/old.js"))).toBe(false);
    expect(out("node_modules/pty/index.js")).toBe("module.exports = 1");
    expect(out("node_modules/pty/pty.node")).toBe("native bytes");
    expect(out("package.json")).toBe('{"version":"0.1.11"}');
    const header = asar.getRawHeader(archive).header as any;
    expect(header.files.node_modules.files.pty.files["pty.node"].unpacked).toBe(true);
    expect(readAsarFile(archive, "node_modules/pty/pty.node")?.toString()).toBe("native bytes");
  });

  it("refuses an archive without the folder and leaves it untouched", async () => {
    write(path.join(dir, "app"), { "main.js": "1" });
    write(path.join(dir, "next"), { "bin.mjs": "2" });
    const archive = path.join(dir, "server.asar");
    await asar.createPackage(path.join(dir, "app"), archive);
    const before = fs.readFileSync(archive);
    expect(() =>
      replaceAsarDirectory({ source: archive, target: archive, directory: "apps/server/dist", from: path.join(dir, "next") }),
    ).toThrow("apps/server/dist");
    expect(fs.readFileSync(archive).equals(before)).toBe(true);
  });
});

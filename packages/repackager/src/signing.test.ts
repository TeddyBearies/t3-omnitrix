import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { withSigningIdentity } from "./signing.js";

const output = (command: string, args: string[]) => {
  const result = childProcess.spawnSync(command, args, { encoding: "utf8" });
  return `${result.stdout}${result.stderr}`;
};

describe("withSigningIdentity", () => {
  it("falls back to ad-hoc signing when the identity cannot be made", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-sign-"));
    const used: string[][] = [];
    const warnings: string[] = [];
    try {
      const result = withSigningIdentity((args) => used.push(args), {
        dir,
        run: () => {
          throw new Error("no security tool");
        },
        warn: (message) => warnings.push(message),
      });
      expect(result).toEqual({ stable: false });
      expect(used).toEqual([["--sign", "-"]]);
      expect(warnings[0]).toContain("no security tool");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "darwin")(
    "gives different builds the same signature requirement, and restores the keychain list",
    () => {
      const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "omnitrix-sign-"));
      const keychains = () => output("/usr/bin/security", ["list-keychains", "-d", "user"]);
      const before = keychains();
      try {
        const requirement = (source: string, name: string) => {
          const file = path.join(dir, name);
          fs.copyFileSync(source, file);
          const result = withSigningIdentity(
            (args) =>
              childProcess.execFileSync(
                "codesign",
                ["--force", ...args, "--identifier", "com.example.omnitrixtest", file],
                { stdio: "pipe" },
              ),
            { dir },
          );
          expect(result).toEqual({ stable: true });
          return /designated => (.+)/.exec(output("codesign", ["-d", "-r-", file]))?.[1];
        };
        const first = requirement("/bin/ls", "first");
        expect(first).toContain("certificate leaf");
        expect(requirement("/bin/echo", "second")).toBe(first);
        expect(keychains()).toBe(before);
      } finally {
        childProcess.spawnSync("/usr/bin/security", [
          "delete-keychain",
          path.join(dir, "omnitrix-signing.keychain-db"),
        ]);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});

// @effect-diagnostics nodeBuiltinImport:off
import * as path from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { isOmnitrixBundlePath, omnitrixPaths } from "./omnitrixPaths.ts";

describe("omnitrixPaths", () => {
  it("resolves default paths under ~/.t3 when T3CODE_HOME is unset", () => {
    const paths = omnitrixPaths({ homeDir: "/Users/alice", joinPath: path.posix.join });
    expect(paths.t3RootDir).toBe("/Users/alice/.t3");
    expect(paths.baseDir).toBe("/Users/alice/.t3");
    expect(paths.stateDir).toBe("/Users/alice/.t3/userdata");
    expect(paths.serverConfigPath).toBe("/Users/alice/.t3/userdata/omnitrix-server-config.json");
    expect(paths.repackerDir).toBe("/Users/alice/.t3/omnitrix-repacker");
    expect(paths.jetrayLinkPath).toBe("/Users/alice/.t3/jetray-link.json");
  });

  it("isolates Omnitrix base and state dirs when isolatedIdentity is true", () => {
    const paths = omnitrixPaths({
      homeDir: "/Users/alice",
      isolatedIdentity: true,
      joinPath: path.posix.join,
    });
    expect(paths.t3RootDir).toBe("/Users/alice/.t3");
    expect(paths.officialStateDir).toBe("/Users/alice/.t3/userdata");
    expect(paths.baseDir).toBe("/Users/alice/.t3/omnitrix");
    expect(paths.stateDir).toBe("/Users/alice/.t3/omnitrix/userdata");
    expect(paths.serverConfigPath).toBe(
      "/Users/alice/.t3/omnitrix/userdata/omnitrix-server-config.json",
    );
    expect(paths.repackerDir).toBe("/Users/alice/.t3/omnitrix-repacker");
  });

  it("honours explicit T3CODE_HOME for state, repacker and jetray paths", () => {
    const paths = omnitrixPaths({
      homeDir: "/Users/alice",
      t3Home: "  /custom/t3home  ",
      isolatedIdentity: true,
      joinPath: path.posix.join,
    });
    expect(paths.t3RootDir).toBe("/custom/t3home");
    expect(paths.baseDir).toBe("/custom/t3home");
    expect(paths.stateDir).toBe("/custom/t3home/userdata");
    expect(paths.repackerDir).toBe("/custom/t3home/omnitrix-repacker");
    expect(paths.jetrayLinkPath).toBe("/custom/t3home/jetray-link.json");
  });

  it("detects T3 Omnitrix bundle paths without matching official T3 Code", () => {
    expect(
      isOmnitrixBundlePath(
        "/Users/alice/Applications/T3 Omnitrix.app/Contents/Resources/app.asar",
      ),
    ).toBe(true);
    expect(
      isOmnitrixBundlePath(
        "C:\\Users\\alice\\AppData\\Local\\Programs\\T3 Omnitrix\\resources\\app.asar",
      ),
    ).toBe(true);
    expect(
      isOmnitrixBundlePath("/Applications/T3 Code (Beta).app/Contents/Resources/app.asar"),
    ).toBe(false);
  });
});

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vitest";
import type { PhoneDriver } from "../types.ts";
import { openPhoneSurface } from "./MobileSurface.ts";
import { suggestPhoneApp } from "./phoneApps.ts";
import { parsePhoneNodes, readPhoneScreen } from "./phoneScreen.ts";

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const nodes = [
  { type: "Application", label: "Shop", rect: rect(0, 0, 402, 874) },
  { type: "StaticText", label: "Blue mug", heading: true, rect: rect(20, 80, 200, 30) },
  { type: "Button", label: "Apply coupon", hittable: true, rect: rect(20, 200, 160, 44) },
  { type: "Button", label: "Off", hittable: true, enabled: false, rect: rect(20, 260, 60, 44) },
];

/** A 1206 × 2622 picture, as far as its header goes. */
const png = () => {
  const bytes = Buffer.alloc(24);
  bytes.writeUInt32BE(1206, 16);
  bytes.writeUInt32BE(2622, 20);
  return new Uint8Array(bytes);
};

function fakePhone(screen: unknown = nodes) {
  const calls: string[] = [];
  const driver: PhoneDriver = {
    deviceId: "sim-1",
    name: "iPhone 17 Pro",
    run: async (args) => {
      calls.push(args.join(" "));
      return {
        ok: true,
        stdout: args[0] === "snapshot" ? JSON.stringify({ data: { nodes: screen } }) : "",
        stderr: "",
      };
    },
    screenshot: async () => {
      calls.push("screenshot");
      return png();
    },
    build: async (command) => void calls.push(`build ${command}`),
    close: async () => void calls.push("close"),
  };
  return { driver, calls };
}

describe("reading a phone's screen", () => {
  it("offers only what can be tapped, and measures the screen in tap units", () => {
    const screen = readPhoneScreen(parsePhoneNodes(JSON.stringify({ data: { nodes } }))!);
    expect(screen.controls.map((c) => c.label)).toEqual(["Apply coupon"]);
    expect(screen.size).toEqual({ width: 402, height: 874 });
    expect(screen.headings).toEqual(["Blue mug"]);
    expect(screen.visibleText).toContain("Apply coupon");
  });

  it("never reads a password field", () => {
    const screen = readPhoneScreen([
      ...nodes,
      { type: "SecureTextField", value: "hunter2", hittable: true, rect: rect(0, 0, 90, 40) },
    ]);
    expect(screen.sensitive).toBe(true);
    expect(JSON.stringify(screen)).not.toContain("hunter2");
  });
});

describe("testing on a phone", () => {
  it("builds, then opens the app, and gives the model a real picture", async () => {
    const { driver, calls } = fakePhone();
    const surface = await openPhoneSurface("ios", driver, {
      appId: "com.tiny.shop",
      buildCommand: "npm run ios",
    });
    expect(calls).toEqual(["build npm run ios", "open com.tiny.shop --relaunch"]);
    const seen = await surface.observe();
    expect(seen.screenshotBase64).not.toBeNull();
    expect(seen).toMatchObject({
      logicalSize: { width: 402, height: 874 },
      shotSize: { width: 1206, height: 2622 },
      devicePixelRatio: 3,
    });
    await surface.click({ x: 100.4, y: 222 });
    await surface.type("SAVE5", { clear: true });
    await surface.keyPress("Enter");
    expect(calls.slice(-3)).toEqual(["press 100 222", "fill 100 222 SAVE5", "keyboard enter"]);
    expect(await surface.hasText!("blue MUG")).toBe(true);
  });

  it("takes no picture while a password is on screen", async () => {
    const { driver, calls } = fakePhone([
      { type: "SecureTextField", rect: rect(0, 0, 402, 874), hittable: true },
    ]);
    const surface = await openPhoneSurface("ios", driver, { appId: "a.b", buildCommand: "" });
    expect(await surface.observe()).toMatchObject({
      screenshotBase64: null,
      sensitiveVisible: true,
    });
    expect(calls).not.toContain("screenshot");
  });

  it("lets go of the phone when the build fails", async () => {
    const { driver, calls } = fakePhone();
    driver.build = async () => {
      throw new Error("The build command failed.");
    };
    await expect(
      openPhoneSurface("android", driver, { appId: "a.b", buildCommand: "x" }),
    ).rejects.toThrow("build command failed");
    expect(calls).toEqual(["close"]);
  });

  it("reads which app the project builds, and guesses nothing", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "phone-apps-"));
    try {
      expect(suggestPhoneApp(dir, "android")).toEqual({});
      NodeFS.mkdirSync(NodePath.join(dir, "android", "app"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(dir, "android", "app", "build.gradle"),
        'applicationId "com.tiny.shop"',
      );
      expect(suggestPhoneApp(dir, "android").suggestedAppId).toBe("com.tiny.shop");
      NodeFS.mkdirSync(NodePath.join(dir, "game", "ProjectSettings"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(dir, "game", "ProjectSettings", "ProjectSettings.asset"),
        "PlayerSettings:\n  applicationIdentifier:\n    Android: com.tiny.game\n    iPhone: com.tiny.gameios\n  buildNumber:\n",
      );
      expect(suggestPhoneApp(NodePath.join(dir, "game"), "android")).toEqual({
        suggestedAppId: "com.tiny.game",
      });
      expect(suggestPhoneApp(NodePath.join(dir, "game"), "ios")).toEqual({
        suggestedAppId: "com.tiny.gameios",
      });
      NodeFS.writeFileSync(
        NodePath.join(dir, "app.json"),
        JSON.stringify({ expo: { ios: { bundleIdentifier: "com.tiny.ios" } } }),
      );
      expect(suggestPhoneApp(dir, "ios")).toEqual({
        suggestedAppId: "com.tiny.ios",
        suggestedBuildCommand: "npx expo run:ios",
      });
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

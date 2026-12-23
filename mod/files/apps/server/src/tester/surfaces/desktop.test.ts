import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createDefaultTesterSetup } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { DesktopRequest } from "../../desktop/DesktopControl.ts";
import { createDefaultTesterRegistry } from "../TesterService.ts";
import type { AdapterProbeContext } from "../types.ts";
import { openDesktopSurface, projectDesktopApp } from "./DesktopSurface.ts";

const probe: AdapterProbeContext = {
  cwd: "/nowhere",
  projectId: "p",
  threadId: "t",
  platform: "darwin",
  desktopLiveAvailable: false,
  discoveredPorts: [],
  desktopControl: true,
  bootedDevices: (["ios", "android"] as const).map((platform) => ({
    hostId: "local",
    deviceId: platform,
    name: platform,
    platform,
    state: "booted",
  })),
};

describe("the AI tester", () => {
  it.each(["ios", "android", "desktop"] as const)("accepts a %s app", async (surfaceKind) => {
    const registry = createDefaultTesterRegistry(NodeOS.tmpdir());
    const capabilities = await registry.resolveCapabilities(
      { ...createDefaultTesterSetup(""), surfaceKind, appId: "com.tiny.shop", url: "Tiny" },
      probe,
    );
    expect(capabilities.setupReason).toBeNull();
    expect(capabilities.ready).toBe(true);
  });
});

describe("a desktop app's window", () => {
  it("is offered only when the project says which app it builds", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "desktop-app-"));
    try {
      expect(projectDesktopApp(dir, "darwin")).toBeNull();
      NodeFS.mkdirSync(NodePath.join(dir, "src-tauri"));
      NodeFS.writeFileSync(
        NodePath.join(dir, "src-tauri", "tauri.conf.json"),
        JSON.stringify({ productName: "Tiny Shop" }),
      );
      expect(projectDesktopApp(dir, "darwin")).toBe("Tiny Shop");
      expect(projectDesktopApp(dir, "linux")).toBeNull();
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is read and clicked through the desktop tool, and given back after", async () => {
    const requests: DesktopRequest[] = [];
    let elements = `[1] Window "Tiny"\n [2] Button "Apply coupon"`;
    const surface = await openDesktopSurface("Tiny", {
      request: async (request) => {
        requests.push(request);
        return {
          message: "",
          windows: [{ window: 7, app: "Tiny", title: "Tiny" }],
          elements,
          screenshot: { mimeType: "image/png", data: "cGljdHVyZQ==", width: 800, height: 600 },
        };
      },
    });
    const seen = await surface.observe();
    expect(seen).toMatchObject({
      screenshotBase64: "cGljdHVyZQ==",
      logicalSize: { width: 800, height: 600 },
    });
    expect(await surface.hasText!("apply coupon")).toBe(true);
    await surface.click({ x: 10.4, y: 20.6 });
    await surface.keyPress("Enter");
    expect(requests.filter((r) => r.action === "act").map((r) => r.steps)).toEqual([
      [{ do: "click", x: 10, y: 21 }],
      [{ do: "press", key: "return" }],
    ]);

    elements = `[3] SecureTextField "Password"`;
    expect(await surface.observe()).toMatchObject({
      screenshotBase64: null,
      sensitiveVisible: true,
    });
    await surface.close();
    expect(requests.at(-1)).toEqual({ action: "release" });
  });

  it("says to unlock the screen instead of trying other clicks", async () => {
    const surface = await openDesktopSurface("Tiny", {
      request: async (request) => {
        if (request.action === "act") throw new Error("Background input refused (screen_locked)");
        return { message: "", windows: [{ window: 7, app: "Tiny", title: "Tiny" }] };
      },
    });
    await expect(surface.click({ x: 1, y: 1 })).rejects.toThrow("The screen is locked");
  });
});

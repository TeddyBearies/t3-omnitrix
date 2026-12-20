// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  createDefaultOmnitrixServerConfig,
  readOmnitrixServerConfig,
  updateOmnitrixServerConfig,
} from "./omnitrixConfig.ts";

describe("omnitrixConfig (server)", () => {
  it("defaults all custom modules ON for zero-breakage upgrades and preserves control center in vanilla preset", () => {
    const def = createDefaultOmnitrixServerConfig("full");
    expect(def.modules.openDesignStudio.enabled).toBe(true);
    expect(def.modules.artifactsExplorer.enabled).toBe(true);
    expect(def.modules.omnitrixControlCenter.enabled).toBe(true);

    const vanilla = createDefaultOmnitrixServerConfig("vanilla");
    expect(vanilla.modules.openDesignStudio.enabled).toBe(false);
    expect(vanilla.modules.projectsRail.enabled).toBe(false);
    expect(vanilla.modules.omnitrixControlCenter.enabled).toBe(true);
  });

  it("writes and reads partial module toggles atomically", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t3-omni-srv-"));
    try {
      const updated = updateOmnitrixServerConfig(
        { modules: { artifactsExplorer: { enabled: false }, promptEnhancer: { enabled: false } } },
        tmp,
      );
      expect(updated.modules.artifactsExplorer.enabled).toBe(false);
      expect(updated.modules.promptEnhancer.enabled).toBe(false);
      expect(updated.modules.projectsRail.enabled).toBe(true);
      expect(fs.existsSync(path.join(tmp, "omnitrix-server-config.json"))).toBe(true);

      const reloaded = readOmnitrixServerConfig(tmp);
      expect(reloaded.modules.artifactsExplorer.enabled).toBe(false);
      expect(reloaded.modules.promptEnhancer.enabled).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("persists dial and notch preferences atomically alongside module toggles", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t3-omni-srv-prefs-"));
    try {
      const updated = updateOmnitrixServerConfig(
        {
          modules: { notchHud: { hideInFullscreen: false } },
          dial: { dialVisibility: "always", dialSize: 1.1, globalHotkeysEnabled: true },
          notch: { defaultView: "waiting", pillOnNonNotch: true, pinnedThreads: ["env::t1"] },
        },
        tmp,
      );
      expect(updated.modules.notchHud.hideInFullscreen).toBe(false);
      expect(updated.dial?.dialVisibility).toBe("always");
      expect(updated.dial?.dialSize).toBe(1.1);
      expect(updated.dial?.globalHotkeysEnabled).toBe(true);
      expect(updated.notch?.defaultView).toBe("waiting");
      expect(updated.notch?.pillOnNonNotch).toBe(true);
      expect(updated.notch?.pinnedThreads).toEqual(["env::t1"]);

      const reloaded = readOmnitrixServerConfig(tmp);
      expect(reloaded.dial).toEqual(updated.dial);
      expect(reloaded.notch).toEqual(updated.notch);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("persists promptEnhancer preferences and custom presets atomically", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t3-omni-srv-pe-"));
    try {
      const updated = updateOmnitrixServerConfig(
        {
          promptEnhancer: {
            preferredInstanceId: "openrouter",
            preferredModel: "openai/gpt-4o-mini",
            creativity: "high",
            style: "technical",
            activePresetId: "custom:api",
            presets: [
              {
                id: "custom:api",
                name: "API Spec",
                creativity: "medium",
                style: "technical",
                instructions: "Include error codes.",
              },
            ],
            includeSnippets: true,
            includeWorkspaceContext: true,
            includeClarifications: false,
          },
        },
        tmp,
      );
      expect(updated.promptEnhancer?.preferredInstanceId).toBe("openrouter");
      expect(updated.promptEnhancer?.presets).toHaveLength(1);
      expect(updated.promptEnhancer?.includeClarifications).toBe(false);

      const reloaded = readOmnitrixServerConfig(tmp);
      expect(reloaded.promptEnhancer).toEqual(updated.promptEnhancer);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

import { describe, expect, it } from "vite-plus/test";
import {
  applyLocalOmnitrixPatch,
  createDefaultOmnitrixConfig,
  readOmnitrixConfig,
  setOmnitrixConfigSnapshot,
} from "./omnitrixConfig";

describe("omnitrixConfig (web)", () => {
  it("supports ON/OFF dual-state toggling for every module while keeping control center ON", () => {
    setOmnitrixConfigSnapshot(createDefaultOmnitrixConfig("full"));
    expect(readOmnitrixConfig().modules.projectsRail.enabled).toBe(true);
    expect(readOmnitrixConfig().modules.artifactsExplorer.enabled).toBe(true);

    const vanilla = applyLocalOmnitrixPatch({ preset: "vanilla" });
    expect(vanilla.modules.projectsRail.enabled).toBe(false);
    expect(vanilla.modules.artifactsExplorer.enabled).toBe(false);
    expect(vanilla.modules.openDesignStudio.enabled).toBe(false);
    expect(vanilla.modules.omnitrixControlCenter.enabled).toBe(true);

    const restored = applyLocalOmnitrixPatch({ preset: "full" });
    expect(restored.modules.projectsRail.enabled).toBe(true);
  });
});

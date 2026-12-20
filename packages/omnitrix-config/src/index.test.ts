import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyServerConfigPatch,
  createDefaultServerConfig,
  normalizeDeviceConfig,
  normalizeServerConfig,
  OMNITRIX_MODULE_CATALOG,
} from "./index.js";
import { readDeviceConfig, readServerConfig, updateServerConfig, writeDeviceConfig } from "./node.js";

describe("omnitrix-config", () => {
  it("keeps omnitrixControlCenter always enabled even when patching or vanilla preset", () => {
    const vanilla = createDefaultServerConfig("vanilla");
    expect(vanilla.modules.omnitrixControlCenter.enabled).toBe(true);
    expect(vanilla.modules.openDesignStudio.enabled).toBe(false);
    expect(vanilla.modules.artifactsExplorer.enabled).toBe(false);

    const normalized = normalizeServerConfig({
      modules: { omnitrixControlCenter: { enabled: false } },
    });
    expect(normalized.modules.omnitrixControlCenter.enabled).toBe(true);
  });

  it("applies partial patches cleanly without clobbering sibling module flags", () => {
    const full = createDefaultServerConfig("full");
    const next = applyServerConfigPatch(full, {
      modules: {
        artifactsExplorer: { enabled: false },
        projectsRail: { smartIconGenerator: false },
      },
    });
    expect(next.preset).toBe("custom");
    expect(next.modules.artifactsExplorer.enabled).toBe(false);
    expect(next.modules.projectsRail.enabled).toBe(true);
    expect(next.modules.projectsRail.smartIconGenerator).toBe(false);
    expect(next.modules.openDesignStudio.enabled).toBe(true);
  });

  it("performs atomic server & device config round-trips in isolated temp home", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omnitrix-cfg-"));
    try {
      const initial = readServerConfig(tmp);
      expect(initial.modules.promptEnhancer.enabled).toBe(true);

      const updated = updateServerConfig(
        { modules: { promptEnhancer: { enabled: false } } },
        tmp,
      );
      expect(updated.modules.promptEnhancer.enabled).toBe(false);
      expect(readServerConfig(tmp).modules.promptEnhancer.enabled).toBe(false);

      const dev = readDeviceConfig(tmp);
      expect(dev.modules.jetrayRaycast.enabled).toBe(false);
      writeDeviceConfig(
        normalizeDeviceConfig({
          ...dev,
          modules: { ...dev.modules, jetrayRaycast: { enabled: true, protocolScheme: "t3omnitrix" } },
        }),
        tmp,
      );
      expect(readDeviceConfig(tmp).modules.jetrayRaycast.enabled).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("includes Jetray Raycast and all 12 server modules plus dial/notch prefs", () => {
    const ids = new Set(OMNITRIX_MODULE_CATALOG.map((m) => m.id));
    expect(ids.has("jetrayRaycast")).toBe(true);
    expect(ids.has("flyingWatch")).toBe(true);
    expect(ids.has("notchHud")).toBe(true);
    expect(ids.has("quickChat")).toBe(true);
    expect(ids.has("floatingChat")).toBe(true);
    expect(ids.has("artifactsExplorer")).toBe(true);
    expect(ids.has("openDesignStudio")).toBe(true);
    expect(ids.has("inlineMediaAndReasoning")).toBe(true);

    const full = createDefaultServerConfig("full");
    expect(full.modules.flyingWatch.enabled).toBe(true);
    expect(full.modules.notchHud.enabled).toBe(true);
    expect(full.modules.quickChat.hotkey).toBe("Alt+Space");

    const withPrefs = applyServerConfigPatch(full, {
      dial: { motionStyle: "snappy", dialSize: 1.5, dialOpacity: 0.2 },
      notch: { showClips: false, chatHeight: 999, pinnedThreads: ["t1", "t1", "t2"] },
    });
    expect(withPrefs.preset).toBe("full");
    expect(withPrefs.dial?.motionStyle).toBe("snappy");
    expect(withPrefs.dial?.dialSize).toBe(1.15);
    expect(withPrefs.dial?.dialOpacity).toBe(0.6);
    expect(withPrefs.notch?.showClips).toBe(false);
    expect(withPrefs.notch?.chatHeight).toBe(560);
    expect(withPrefs.notch?.pinnedThreads).toEqual(["t1", "t2"]);

    const normalized = normalizeServerConfig(withPrefs);
    expect(normalized.dial?.motionStyle).toBe("snappy");
    expect(normalized.notch?.pinnedThreads).toEqual(["t1", "t2"]);
  });
});

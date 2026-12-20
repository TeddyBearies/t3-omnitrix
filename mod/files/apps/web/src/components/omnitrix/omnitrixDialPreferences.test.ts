import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_OMNITRIX_DIAL_PREFS,
  getEffectiveMotionStyle,
  patchOmnitrixDialPrefs,
  readOmnitrixDialPrefs,
  resetOmnitrixDialPrefsSection,
  shouldShowSystemDialWindow,
  shouldUseSystemDial,
  snapDialToScreenEdge,
} from "./omnitrixDialPreferences";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("omnitrixDialPreferences", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  });

  it("returns non-disruptive defaults (unpinned, t3-only, fluid motion)", () => {
    const prefs = readOmnitrixDialPrefs();
    expect(prefs).toEqual(DEFAULT_OMNITRIX_DIAL_PREFS);
    expect(prefs.dialPinned).toBe(false);
    expect(prefs.dialVisibility).toBe("t3-only");
    expect(prefs.motionStyle).toBe("fluid");
  });

  it("clamps dialSize and dialOpacity and ignores invalid enum values", () => {
    const updated = patchOmnitrixDialPrefs({
      dialSize: 2.5,
      dialOpacity: 0.1,
      dialPinned: true,
      dialVisibility: "always",
    });
    expect(updated.dialSize).toBe(1.15);
    expect(updated.dialOpacity).toBe(0.6);
    expect(updated.dialPinned).toBe(true);
    expect(updated.dialVisibility).toBe("always");
  });

  it("resets dial and notch sections independently", () => {
    patchOmnitrixDialPrefs({
      dialPinned: true,
      dialVisibility: "when-needed",
      notchAutoPeekOnFinished: false,
    });
    const afterDialReset = resetOmnitrixDialPrefsSection("dial");
    expect(afterDialReset.dialPinned).toBe(false);
    expect(afterDialReset.dialVisibility).toBe("t3-only");
    expect(afterDialReset.notchAutoPeekOnFinished).toBe(false);

    const afterNotchReset = resetOmnitrixDialPrefsSection("notch");
    expect(afterNotchReset.notchAutoPeekOnFinished).toBe(true);
  });

  it("respects reduceMotion and system reduced motion", () => {
    expect(getEffectiveMotionStyle({ motionStyle: "fluid", reduceMotion: false }, false)).toBe(
      "fluid",
    );
    expect(getEffectiveMotionStyle({ motionStyle: "fluid", reduceMotion: true }, false)).toBe(
      "minimal",
    );
    expect(getEffectiveMotionStyle({ motionStyle: "snappy", reduceMotion: false }, true)).toBe(
      "minimal",
    );
  });

  it("yields in-app dial to system dial only when desktop bridge exists and pinned or non-t3-only", () => {
    expect(shouldUseSystemDial({ dialPinned: false, dialVisibility: "t3-only" }, true)).toBe(false);
    expect(shouldUseSystemDial({ dialPinned: true, dialVisibility: "t3-only" }, true)).toBe(true);
    expect(shouldUseSystemDial({ dialPinned: false, dialVisibility: "always" }, true)).toBe(true);
    expect(shouldUseSystemDial({ dialPinned: true, dialVisibility: "always" }, false)).toBe(false);
  });

  it("evaluates system dial window visibility across all modes", () => {
    expect(
      shouldShowSystemDialWindow({
        dialEnabled: true,
        dialPinned: false,
        dialVisibility: "t3-only",
        activeCount: 2,
        waitingCount: 1,
        summoned: false,
        hiddenByUser: false,
      }),
    ).toBe(false);

    expect(
      shouldShowSystemDialWindow({
        dialEnabled: true,
        dialPinned: false,
        dialVisibility: "when-needed",
        activeCount: 0,
        waitingCount: 0,
        summoned: false,
        hiddenByUser: false,
      }),
    ).toBe(false);

    expect(
      shouldShowSystemDialWindow({
        dialEnabled: true,
        dialPinned: false,
        dialVisibility: "when-needed",
        activeCount: 1,
        waitingCount: 0,
        summoned: false,
        hiddenByUser: false,
      }),
    ).toBe(true);

    expect(
      shouldShowSystemDialWindow({
        dialEnabled: true,
        dialPinned: false,
        dialVisibility: "hotkey-only",
        activeCount: 0,
        waitingCount: 0,
        summoned: true,
        hiddenByUser: false,
      }),
    ).toBe(true);

    expect(
      shouldShowSystemDialWindow({
        dialEnabled: true,
        dialPinned: true,
        dialVisibility: "always",
        activeCount: 1,
        waitingCount: 1,
        summoned: true,
        hiddenByUser: true,
      }),
    ).toBe(false);
  });

  it("snaps dial magnetically to nearest screen edge and clamps vertical bounds", () => {
    const wa = { x: 0, y: 25, width: 1440, height: 875 };
    const leftSnap = snapDialToScreenEdge({ x: 180, y: -40, width: 430, height: 490 }, wa, 8);
    expect(leftSnap).toEqual({ x: 8, y: 33, edge: "left" });

    const rightSnap = snapDialToScreenEdge({ x: 960, y: 900, width: 430, height: 490 }, wa, 8);
    expect(rightSnap).toEqual({ x: 1002, y: 402, edge: "right" });
  });

  it("keeps system-wide hotkeys off for new installs but on for prefs saved before the switch", () => {
    expect(readOmnitrixDialPrefs().globalHotkeysEnabled).toBe(false);
    window.localStorage.setItem(
      "t3:omnitrix:dial-prefs:v1",
      JSON.stringify({ dialHotkey: "Alt+Shift+O", dialPinned: true }),
    );
    expect(readOmnitrixDialPrefs().globalHotkeysEnabled).toBe(true);
    expect(patchOmnitrixDialPrefs({ globalHotkeysEnabled: false }).globalHotkeysEnabled).toBe(
      false,
    );
    expect(readOmnitrixDialPrefs().globalHotkeysEnabled).toBe(false);
  });

  it("keeps an empty watch hotkey as a deliberate off", () => {
    expect(patchOmnitrixDialPrefs({ dialHotkey: "" }).dialHotkey).toBe("");
    expect(patchOmnitrixDialPrefs({ dialHotkey: "  Alt+Shift+D " }).dialHotkey).toBe("Alt+Shift+D");
  });
});

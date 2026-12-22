import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_OMNITRIX_NOTCH_PREFS,
  normalizeNotchPreferences,
  notchPrefsToOverlayConfig,
} from "./notchPreferences";

describe("notch preferences", () => {
  it("defaults: no pill on Macs without a notch, every notch feature on", () => {
    expect(normalizeNotchPreferences(undefined)).toEqual(DEFAULT_OMNITRIX_NOTCH_PREFS);
    expect(DEFAULT_OMNITRIX_NOTCH_PREFS.pillOnNonNotch).toBe(false);
    expect(DEFAULT_OMNITRIX_NOTCH_PREFS.fileDrop).toBe(true);
  });

  it("keeps valid values and drops junk", () => {
    const prefs = normalizeNotchPreferences({
      pillOnNonNotch: true,
      fileDrop: "yes",
      showClips: false,
      drawerHotkey: "  ",
    });
    expect(prefs.pillOnNonNotch).toBe(true);
    expect(prefs.fileDrop).toBe(true);
    expect(prefs.showClips).toBe(false);
    // Empty turns the drawer hotkey off.
    expect(prefs.drawerHotkey).toBe("");
  });

  it("maps to overlay config fields", () => {
    expect(
      notchPrefsToOverlayConfig({ ...DEFAULT_OMNITRIX_NOTCH_PREFS, showUsage: false }),
    ).toEqual({
      notchPillOnNonNotch: false,
      notchFileDrop: true,
      notchPreventMissionControl: true,
      notchShowPrs: true,
      notchShowUsage: false,
      notchShowClips: true,
      notchAutoPeekOnLowUsage: true,
      notchDrawerHotkey: "Alt+Shift+Space",
      notchDefaultView: "overview",
      notchDefaultProject: "",
      notchPinnedThreads: [],
      notchOverviewRunning: true,
      notchOverviewResults: true,
      notchOverviewRecent: true,
      notchChatHeight: 372,
      notchClipView: "comfy",
    });
  });

  it("keeps the chat height inside its range", () => {
    expect(normalizeNotchPreferences({ chatHeight: 9999 }).chatHeight).toBe(560);
    expect(normalizeNotchPreferences({ chatHeight: 20 }).chatHeight).toBe(160);
    expect(normalizeNotchPreferences({ chatHeight: "tall" }).chatHeight).toBe(372);
    expect(normalizeNotchPreferences({ clipView: "grid" }).clipView).toBe("grid");
    expect(normalizeNotchPreferences({ clipView: "huge" }).clipView).toBe("comfy");
  });
});

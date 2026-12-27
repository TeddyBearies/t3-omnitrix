import { describe, expect, it } from "vite-plus/test";

import {
  applyFeaturePatchToState,
  changedPages,
  createDefaultOmnitrixFeatureState,
  formatAccelerator,
  getOmnitrixFeature,
  initialWalkthroughPicks,
  isFeatureAvailable,
  isFeatureChanged,
  isFeatureEnabled,
  matchingPreset,
  mergeFeaturePatches,
  missingDependency,
  notchUnavailableReason,
  OMNITRIX_FEATURES,
  presetPatch,
  resetFeaturesPatch,
  searchOmnitrixFeatures,
  walkthroughPatch,
  type OmnitrixFeatureContext,
  type OmnitrixFeaturePatch,
  type OmnitrixFeatureState,
} from "./omnitrixFeatures";

const DESKTOP_NOTCH: OmnitrixFeatureContext = {
  desktop: true,
  notchDetected: true,
  raycastInstalled: false,
};
const DESKTOP_NO_NOTCH: OmnitrixFeatureContext = {
  desktop: true,
  notchDetected: false,
  raycastInstalled: false,
};

function apply(state: OmnitrixFeatureState, ...patches: ReadonlyArray<OmnitrixFeaturePatch>) {
  return applyFeaturePatchToState(state, mergeFeaturePatches(...patches));
}

describe("omnitrix feature registry", () => {
  it("has unique feature and option ids", () => {
    const ids = OMNITRIX_FEATURES.map((feature) => feature.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const feature of OMNITRIX_FEATURES) {
      const optionIds = feature.options.map((option) => option.id);
      expect(new Set(optionIds).size).toBe(optionIds.length);
    }
  });

  it("gives every feature an off switch except action-based connections", () => {
    const withoutSwitch = OMNITRIX_FEATURES.filter((feature) => feature.enabled === null);
    expect(withoutSwitch.map((feature) => feature.id)).toEqual(["jetray", "chromastone"]);
  });

  it("round-trips every binding: writing a value reads it back", () => {
    const base = createDefaultOmnitrixFeatureState();
    for (const feature of OMNITRIX_FEATURES) {
      if (feature.enabled) {
        const flipped = !feature.enabled.read(base);
        const next = applyFeaturePatchToState(base, feature.enabled.write(flipped));
        expect(feature.enabled.read(next), feature.id).toBe(flipped);
      }
      for (const option of feature.options) {
        if (option.kind === "switch") {
          const flipped = !option.binding.read(base);
          const next = applyFeaturePatchToState(base, option.binding.write(flipped));
          expect(option.binding.read(next), `${feature.id}.${option.id}`).toBe(flipped);
        } else if (option.kind === "choice" || option.kind === "hotkey") {
          const last = option.choices.at(-1)!.value;
          const next = applyFeaturePatchToState(base, option.binding.write(last));
          expect(option.binding.read(next), `${feature.id}.${option.id}`).toBe(last);
        } else {
          const next = applyFeaturePatchToState(base, option.binding.write(option.min));
          expect(option.binding.read(next)).toBe(option.min);
        }
      }
    }
  });

  it("keeps hotkeys and clipboard off by default", () => {
    const state = createDefaultOmnitrixFeatureState();
    expect(isFeatureEnabled(getOmnitrixFeature("hotkeys"), state)).toBe(false);
    expect(isFeatureEnabled(getOmnitrixFeature("clipboard"), state)).toBe(false);
  });

  it("writes clipboard to both the watch and notch stores from one switch", () => {
    const clipboard = getOmnitrixFeature("clipboard");
    const patch = clipboard.enabled!.write(true);
    expect(patch.dial).toEqual({ notchClipboard: true, dialClipboard: true });
    expect(patch.notch).toEqual({ showClips: true });
    const state = applyFeaturePatchToState(createDefaultOmnitrixFeatureState(), patch);
    expect(clipboard.surfaces!.notch!.read(state)).toBe(true);
    expect(clipboard.surfaces!.watch!.read(state)).toBe(true);
  });

  it("reports a missing dependency for Quick Chat when the notch is off", () => {
    const quickChat = getOmnitrixFeature("quickChat");
    const off = apply(
      createDefaultOmnitrixFeatureState(),
      getOmnitrixFeature("notch").enabled!.write(false),
    );
    expect(missingDependency(quickChat, off)?.id).toBe("notch");
    expect(missingDependency(quickChat, createDefaultOmnitrixFeatureState())).toBeNull();
  });

  it("explains why notch things can't work on a Mac without a notch", () => {
    const state = createDefaultOmnitrixFeatureState();
    expect(notchUnavailableReason(state, DESKTOP_NOTCH)).toBeNull();
    expect(notchUnavailableReason(state, DESKTOP_NO_NOTCH)).toMatch(/no notch/);
    const withPill = apply(state, { notch: { pillOnNonNotch: true } });
    expect(notchUnavailableReason(withPill, DESKTOP_NO_NOTCH)).toBeNull();
  });

  it("disables hotkey choices until system-wide shortcuts are on", () => {
    const hotkeys = getOmnitrixFeature("hotkeys");
    const dial = hotkeys.options.find((option) => option.id === "dialHotkey")!;
    const state = createDefaultOmnitrixFeatureState();
    expect(dial.disabledReason?.(state, DESKTOP_NOTCH)).toMatch(/shortcuts/);
    const on = apply(state, hotkeys.enabled!.write(true));
    expect(dial.disabledReason?.(on, DESKTOP_NOTCH)).toBeNull();
  });

  it("hides desktop-only features in the browser", () => {
    const web: OmnitrixFeatureContext = {
      desktop: false,
      notchDetected: null,
      raycastInstalled: false,
    };
    expect(isFeatureAvailable(getOmnitrixFeature("notch"), web)).toBe(false);
    expect(isFeatureAvailable(getOmnitrixFeature("watch"), web)).toBe(true);
  });

  it("tracks changed features and pages, and resets them", () => {
    const defaults = createDefaultOmnitrixFeatureState();
    expect(changedPages(defaults).size).toBe(0);
    const changed = apply(defaults, { dial: { dialSize: 1.1 } }, { notch: { showPrs: false } });
    expect(isFeatureChanged(getOmnitrixFeature("watch"), changed)).toBe(true);
    expect([...changedPages(changed)].toSorted()).toEqual(["notch", "watch"]);
    const reset = applyFeaturePatchToState(
      changed,
      resetFeaturesPatch([getOmnitrixFeature("watch"), getOmnitrixFeature("notch")]),
    );
    expect(changedPages(reset).size).toBe(0);
  });

  it("merges module patches per module", () => {
    const merged = mergeFeaturePatches(
      { server: { modules: { notchHud: { enabled: true } } } },
      { server: { modules: { notchHud: { hideInFullscreen: false } }, preset: "custom" } },
      { dial: { dialSize: 1 } },
    );
    expect(merged).toEqual({
      server: {
        preset: "custom",
        modules: { notchHud: { enabled: true, hideInFullscreen: false } },
      },
      dial: { dialSize: 1 },
    });
  });

  it("searches names, keywords and option labels", () => {
    expect(searchOmnitrixFeatures("").length).toBe(0);
    expect(searchOmnitrixFeatures("clipboard").map((r) => r.feature.id)).toContain("clipboard");
    const raycast = searchOmnitrixFeatures("raycast").map((r) => r.feature.id);
    expect(raycast).toEqual(expect.arrayContaining(["hotkeys", "jetray"]));
    const fullscreen = searchOmnitrixFeatures("full screen");
    const notch = fullscreen.find((r) => r.feature.id === "notch");
    expect(notch?.optionIds).toEqual(["hideInFullscreen", "notchUrgentPeekInFullscreen"]);
  });

  it("formats accelerators", () => {
    expect(formatAccelerator("Alt+Shift+O")).toBe("⌥⇧ O");
    expect(formatAccelerator("CommandOrControl+Shift+Space")).toBe("⌘⇧ Space");
    expect(formatAccelerator("")).toBe("Off");
  });
});

describe("presets", () => {
  it("applies and recognises each preset without touching clipboard or hotkeys", () => {
    for (const preset of ["essentials", "everything", "vanilla"] as const) {
      const base = apply(createDefaultOmnitrixFeatureState(), {
        dial: { globalHotkeysEnabled: true, dialClipboard: true },
      });
      const patch = presetPatch(preset, DESKTOP_NOTCH);
      expect(patch.dial).toBeUndefined();
      const next = applyFeaturePatchToState(base, patch);
      expect(matchingPreset(next, DESKTOP_NOTCH)).toBe(preset);
      expect(next.dial.globalHotkeysEnabled).toBe(true);
      expect(next.dial.dialClipboard).toBe(true);
    }
  });

  it("leaves the notch off in Everything on a Mac without a notch", () => {
    const next = applyFeaturePatchToState(
      createDefaultOmnitrixFeatureState(),
      presetPatch("everything", DESKTOP_NO_NOTCH),
    );
    expect(next.config.modules.notchHud.enabled).toBe(false);
    expect(next.config.modules.flyingWatch.enabled).toBe(true);
  });

  it("leaves desktop control to the user, except that Plain T3 turns it off", () => {
    const off = createDefaultOmnitrixFeatureState();
    const everything = applyFeaturePatchToState(off, presetPatch("everything", DESKTOP_NOTCH));
    expect(everything.config.modules.desktopControl.enabled).toBe(false);
    const on = apply(off, { server: { modules: { desktopControl: { enabled: true } } } });
    const plain = applyFeaturePatchToState(on, presetPatch("vanilla"));
    expect(plain.config.modules.desktopControl.enabled).toBe(false);
  });

  it("saves the server preset label", () => {
    expect(presetPatch("everything").server?.preset).toBe("full");
    expect(presetPatch("vanilla").server?.preset).toBe("vanilla");
  });
});

describe("walkthrough", () => {
  it("preserves enabled hotkeys and an existing menu bar pill when revisiting", () => {
    const state = apply(createDefaultOmnitrixFeatureState(), {
      dial: { globalHotkeysEnabled: true },
    });
    const picks = initialWalkthroughPicks(state, DESKTOP_NO_NOTCH);
    expect(picks.hotkeys).toBe(true);
    expect(picks.notch).toBe(false);
    expect(picks.quickChat).toBe(false);
    expect(initialWalkthroughPicks(state, DESKTOP_NOTCH).notch).toBe(true);
    const withPill = apply(state, { notch: { pillOnNonNotch: true } });
    expect(initialWalkthroughPicks(withPill, DESKTOP_NO_NOTCH).notch).toBe(true);
  });

  it("applies picks, keeping Quick Chat off without the notch and clipboard only on chosen surfaces", () => {
    const base = createDefaultOmnitrixFeatureState();
    const picks = {
      ...initialWalkthroughPicks(base, DESKTOP_NOTCH),
      notch: false,
      quickChat: true,
      clipboard: true,
      hotkeys: true,
      dialHotkey: "Alt+Shift+D",
    };
    const next = applyFeaturePatchToState(base, walkthroughPatch(picks));
    expect(next.config.modules.notchHud.enabled).toBe(false);
    expect(next.config.modules.quickChat.enabled).toBe(false);
    expect(next.dial.dialClipboard).toBe(true);
    expect(next.dial.notchClipboard).toBe(false);
    expect(next.dial.globalHotkeysEnabled).toBe(true);
    expect(next.dial.dialHotkey).toBe("Alt+Shift+D");
  });

  it("leaves hotkey choices alone when shortcuts stay off", () => {
    const base = createDefaultOmnitrixFeatureState();
    const patch = walkthroughPatch({
      ...initialWalkthroughPicks(base, DESKTOP_NOTCH),
      dialHotkey: "",
    });
    expect(patch.dial?.dialHotkey).toBeUndefined();
    expect(patch.dial?.globalHotkeysEnabled).toBe(false);
  });
});

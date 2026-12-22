import { EnvironmentId } from "@t3tools/contracts";
import { type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { OmnitrixFeatureContext, OmnitrixFeaturePatch } from "./omnitrix/omnitrixFeatures";

import "~/index.css";

const state = vi.hoisted(() => ({
  context: {
    desktop: true,
    notchDetected: true,
    raycastInstalled: false,
  } as OmnitrixFeatureContext,
  applied: [] as OmnitrixFeaturePatch[],
  update: vi.fn(async (_action: string) => null as unknown),
  snapshot: {
    officialInstalled: "0.1.11",
    officialLatest: "0.1.17",
    officialUpdateAvailable: true,
    officialRunning: false,
    isolatedIdentity: true,
    omnitrixInstalledTag: "v0.3.3",
    omnitrixInstalledBase: "0.1.11",
    omnitrixLatestTag: "v0.3.4",
    omnitrixBuiltFor: "0.1.11",
    omnitrixReleaseNotes:
      "- The Update button works from inside the app.\n- A clearer Updates screen.",
    releaseRepo: "TeddyBearies/t3-omnitrix",
    hasUpdate: true,
    hasBackup: true,
    backupReleaseTag: "v0.3.1",
    updateRunning: false,
    lastUpdate: null,
  } as Record<string, unknown>,
}));

// A real, stateful controller over the registry, without the server or the desktop bridge.
vi.mock(import("./omnitrix/useOmnitrixSettings"), async () => {
  const React = await import("react");
  const features = await import("./omnitrix/omnitrixFeatures");
  return {
    useOmnitrixSettings: () => {
      const [current, setCurrent] = React.useState(features.createDefaultOmnitrixFeatureState);
      return {
        environmentId: EnvironmentId.make("mac-test"),
        state: current,
        context: state.context,
        overlayStatus: state.context.desktop
          ? {
              platform: "darwin",
              notchSupported: state.context.notchDetected === true,
              notchVisible: false,
              quickChatVisible: false,
              hotkeyRegistered: null,
              installedBuildAt: "2026-12-12T15:28:19.000Z",
            }
          : null,
        saving: false,
        apply: async (patch: OmnitrixFeaturePatch) => {
          state.applied.push(patch);
          setCurrent((prev) => features.applyFeaturePatchToState(prev, patch));
          return true;
        },
        refreshOverlayStatus: async () => {},
        recheckRaycast: async () => state.context.raycastInstalled,
      };
    },
  };
});
// The updater talks to the server through the shared update store; answer it here instead.
vi.mock(import("../../state/omnitrixUpdate"), async (original) => ({
  ...(await original()),
  useOmnitrixUpdateState: (() => ({
    snapshot: state.snapshot,
    busy: null,
    error: null,
    checkedAt: Date.now(),
    watching: false,
  })) as never,
  runOmnitrixUpdateAction: ((action: string) => state.update(action)) as never,
}));
vi.mock(import("./omnitrix/OmnitrixWheelPlaylistSection"), () => ({
  OmnitrixWheelPlaylistSection: () => <div>wheel playlist</div>,
}));
vi.mock(import("./omnitrix/OmnitrixOpenDesignSection"), () => ({
  OmnitrixOpenDesignSection: () => <div>open design details</div>,
}));
vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsPageContainer: (({ children }: { children: ReactNode }) => children) as never,
}));

const { OmnitrixSettingsPanel } = await import("./OmnitrixSettingsPanel");
const { readOmnitrixWalkthrough, isOmnitrixWalkthroughOpen, closeOmnitrixWalkthrough } =
  await import("./omnitrix/omnitrixWalkthroughStore");

function setup() {
  state.applied = [];
  state.update.mockClear();
  state.context = { desktop: true, notchDetected: true, raycastInstalled: false };
  window.localStorage.clear();
  closeOmnitrixWalkthrough();
}

it("shows the overview with presets and opens the tour", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />);
  await expect.element(screen.getByRole("heading", { name: "T3 Omnitrix" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /Everything/ }))
    .toHaveAttribute("aria-pressed", "true");
  await screen.getByRole("button", { name: "Start the tour" }).click();
  expect(isOmnitrixWalkthroughOpen()).toBe(true);
  expect(readOmnitrixWalkthrough().seenAt).toBeNull();
});

it("applies a preset from the overview", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("button", { name: /Plain T3/ }).click();
  expect(state.applied.at(-1)?.server?.preset).toBe("vanilla");
  await expect
    .element(screen.getByRole("button", { name: /Plain T3/ }))
    .toHaveAttribute("aria-pressed", "true");
});

it("opens the updater directly from the About link hash", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />, {
    router: "/#omnitrix-updates",
  });
  await expect
    .element(screen.getByRole("link", { name: "GitHub releases" }))
    .toHaveAttribute("href", "https://github.com/TeddyBearies/t3-omnitrix/releases");
  await screen.getByRole("button", { name: "Update Omnitrix", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "Update Omnitrix?" });
  await expect.element(confirm.getByRole("button", { name: "Update both apps" })).toBeVisible();
  await confirm.getByRole("button", { name: "Update Omnitrix only" }).click();
  expect(state.update).toHaveBeenCalledWith("update-omnitrix");
  await screen.getByText("About this device").click();
  await expect.element(screen.getByText("Installed build")).toBeVisible();
  await expect
    .element(screen.getByRole("time"))
    .toHaveAttribute("datetime", "2026-12-12T15:28:19.000Z");
});

it("turns Quick Chat's missing dependency into a one-click fix", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("tab", { name: "Notch" }).click();
  await screen.getByRole("switch", { name: "Notch", exact: true }).click();
  await expect.element(screen.getByText(/Needs the notch, which is off/)).toBeVisible();
  await screen.getByRole("button", { name: "Turn on notch" }).click();
  await expect.element(screen.getByText(/Needs the notch, which is off/)).not.toBeInTheDocument();
});

it("shows hotkey choices only once shortcuts are on", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("tab", { name: "Hotkeys" }).click();
  const watchChoice = screen
    .getByRole("radiogroup", { name: "Summon the watch" })
    .getByRole("radio", { name: "⌥⇧ D" });
  await expect.element(watchChoice).not.toBeInTheDocument();
  await screen.getByRole("switch", { name: "System-wide shortcuts" }).click();
  await expect.element(watchChoice).toBeEnabled();
  await watchChoice.click();
  expect(state.applied.at(-1)).toEqual({ dial: { dialHotkey: "Alt+Shift+D" } });
});

it("searches across pages and edits settings in place", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("searchbox", { name: "Search Omnitrix settings" }).fill("clipboard");
  await expect
    .element(screen.getByRole("heading", { name: /Results for "clipboard"/ }))
    .toBeVisible();
  await screen.getByRole("switch", { name: "Clipboard history" }).click();
  expect(state.applied.at(-1)?.dial).toEqual({ notchClipboard: true, dialClipboard: true });
  await expect.element(screen.getByText(/Copies stay in memory only/)).toBeVisible();
});

it("filters the feature library and links to detailed settings", async () => {
  setup();
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("tab", { name: "Features" }).click();
  await screen.getByRole("button", { name: "Chat and previews" }).click();
  await expect.element(screen.getByRole("switch", { name: "Preview studio" })).toBeVisible();
  await expect
    .element(screen.getByRole("switch", { name: "Projects rail" }))
    .not.toBeInTheDocument();

  await screen.getByRole("button", { name: "AI and models" }).click();
  await expect
    .element(screen.getByRole("link", { name: "Configure prompt enhancer" }))
    .toHaveAttribute("href", "/settings/chat#prompt-enhancer");
  await screen.getByRole("switch", { name: "Model picker upgrades" }).click();
  await expect
    .element(screen.getByRole("switch", { name: "Show credit tier badges" }))
    .toBeDisabled();
});

it("shows a recoverable Jetray setup error without exposing manual setup", async () => {
  setup();
  state.context = { desktop: true, notchDetected: true, raycastInstalled: true };
  const linkJetray = vi.fn(async () => ({
    ok: false,
    path: "",
    error: "Raycast couldn’t be linked. Try again.",
  }));
  vi.stubGlobal("desktopBridge", { omnitrix: { linkJetray } });
  try {
    await using screen = await render(<OmnitrixSettingsPanel />);
    await screen.getByRole("tab", { name: "Connections" }).click();
    await expect.element(screen.getByText("Access Token (CLI)")).not.toBeVisible();
    await screen.getByRole("button", { name: "Link Raycast" }).click();
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Raycast couldn’t be linked. Try again.");
    await expect.element(screen.getByRole("button", { name: "Link Raycast" })).toBeEnabled();
    expect(linkJetray).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("hides desktop-only features in the browser", async () => {
  setup();
  state.context = { desktop: false, notchDetected: null, raycastInstalled: false };
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("tab", { name: "Notch" }).click();
  await expect
    .element(screen.getByText("Needs the T3 Omnitrix desktop app.").first())
    .toBeVisible();
  await expect
    .element(screen.getByRole("switch", { name: "Notch", exact: true }))
    .not.toBeInTheDocument();
});

it("explains the notch on a Mac without one and offers the pill", async () => {
  setup();
  state.context = { desktop: true, notchDetected: false, raycastInstalled: false };
  await using screen = await render(<OmnitrixSettingsPanel />);
  await screen.getByRole("tab", { name: "Notch" }).click();
  await expect.element(page.getByText(/notch drawer can still show as a slim pill/)).toBeVisible();
  await expect
    .element(screen.getByRole("switch", { name: "Show a pill on screens without a notch" }))
    .toBeVisible();
});

it("walks through installing the Chromastone extension", async () => {
  setup();
  state.context = { desktop: true, notchDetected: true, raycastInstalled: true };
  const status = {
    folder: "/Users/me/.t3/omnitrix/extensions/chromastone",
    installed: false,
    updateAvailable: false,
    version: "0.1.0",
    chromeInstalled: true,
  };
  const install = vi.fn(async () => ({
    ok: true as const,
    status: { ...status, installed: true },
  }));
  const read = vi.fn(async () => ({ ok: true as const, status }));
  // like the app, every later call reports what is on disk
  const openChrome = vi.fn(async () => ({
    ok: true as const,
    status: { ...status, installed: true },
  }));
  const reveal = vi.fn(async () => ({ ok: true as const, status: { ...status, installed: true } }));
  vi.stubGlobal("desktopBridge", {
    omnitrix: { chromastone: { status: read, install, reveal, openChrome } },
  });
  try {
    await using screen = await render(<OmnitrixSettingsPanel />);
    await screen.getByRole("tab", { name: "Connections" }).click();
    await expect.element(screen.getByText("Drag the folder into Chrome")).toBeInTheDocument();
    const logo = document.querySelector<HTMLImageElement>(
      '[data-feature-id="chromastone"] img[src*="svgView"]',
    );
    await vi.waitFor(() => expect(logo?.naturalWidth).toBeGreaterThan(0));
    await expect.element(screen.getByRole("button", { name: "Show folder" })).toBeDisabled();
    await screen.getByRole("button", { name: "Set up Chromastone" }).click();
    await expect.element(screen.getByText("Version 0.1.0 installed.")).toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Show folder" })).toBeEnabled();
    expect(install).toHaveBeenCalledOnce();
    // one press also takes you to Chrome's page and shows the folder to drag there
    await vi.waitFor(() => expect(reveal).toHaveBeenCalledOnce());
    expect(openChrome).toHaveBeenCalledWith("extensions");
  } finally {
    vi.unstubAllGlobals();
  }
});

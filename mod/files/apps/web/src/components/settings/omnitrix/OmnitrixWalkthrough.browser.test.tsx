import { beforeEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../../test/render";
import type { OmnitrixFeatureContext, OmnitrixFeaturePatch } from "./omnitrixFeatures";

import "~/index.css";

const state = vi.hoisted(() => ({
  context: {
    desktop: true,
    notchDetected: false,
    raycastInstalled: false,
  } as OmnitrixFeatureContext,
  applied: [] as OmnitrixFeaturePatch[],
  saveSucceeds: true,
}));

vi.mock(import("./useOmnitrixSettings"), async () => {
  const features = await import("./omnitrixFeatures");
  return {
    useOmnitrixSettings: () => ({
      environmentId: null,
      state: features.createDefaultOmnitrixFeatureState(),
      context: state.context,
      overlayStatus: null,
      saving: false,
      apply: async (patch: OmnitrixFeaturePatch) => {
        state.applied.push(patch);
        return state.saveSucceeds;
      },
      refreshOverlayStatus: async () => {},
      recheckRaycast: async () => state.context.raycastInstalled,
    }),
  };
});

const { OmnitrixWalkthroughHost } = await import("./OmnitrixWalkthrough");
const store = await import("./omnitrixWalkthroughStore");

beforeEach(() => {
  state.applied = [];
  state.saveSucceeds = true;
  window.localStorage.clear();
  store.closeOmnitrixWalkthrough();
});

it("walks five screens and saves safe picks on a Mac without a notch", async () => {
  await using _screen = await render(<OmnitrixWalkthroughHost />);
  await act(() => store.openOmnitrixWalkthrough());

  await expect.element(page.getByRole("heading", { name: "Welcome to T3 Omnitrix" })).toBeVisible();
  await expect.element(page.getByText("No notch on this Mac")).toBeVisible();

  await page.getByRole("button", { name: "Next" }).click();
  await expect.element(page.getByRole("heading", { name: "Pick your surfaces" })).toBeVisible();
  await expect.element(page.getByRole("switch", { name: "Notch" })).not.toBeChecked();
  await expect.element(page.getByRole("switch", { name: "Watch" })).toBeChecked();

  await page.getByRole("button", { name: "Next" }).click();
  await expect.element(page.getByRole("switch", { name: "Clipboard history" })).not.toBeChecked();
  await expect
    .element(page.getByRole("switch", { name: "Quick Chat in the notch" }))
    .toBeDisabled();

  await page.getByRole("button", { name: "Next" }).click();
  await expect
    .element(page.getByRole("switch", { name: "Use system-wide shortcuts" }))
    .not.toBeChecked();

  await page.getByRole("button", { name: "Next" }).click();
  await expect.element(page.getByRole("heading", { name: "Try your setup" })).toBeVisible();
  await page.getByRole("button", { name: "Save and try" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  const patch = state.applied.at(-1)!;
  expect(patch.server?.modules?.notchHud?.enabled).toBe(false);
  expect(patch.server?.modules?.quickChat?.enabled).toBe(false);
  expect(patch.dial?.globalHotkeysEnabled).toBe(false);
  expect(patch.dial?.dialClipboard).toBe(false);
  expect(store.readOmnitrixWalkthrough().outcome).toBe("finished");
  expect(store.isOmnitrixWalkthroughOpen()).toBe(false);
});

it("keeps the recommended setup open when saving fails and lets the user retry", async () => {
  state.saveSucceeds = false;
  await using _screen = await render(<OmnitrixWalkthroughHost />);
  await act(() => store.openOmnitrixWalkthrough());
  const recommended = page.getByRole("button", { name: "Use recommended setup" });
  await recommended.click();
  const alert = page.getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toContain("Couldn’t save your setup");
  expect(store.isOmnitrixWalkthroughOpen()).toBe(true);
  state.saveSucceeds = true;
  await page.getByRole("button", { name: "Retry recommended setup" }).click();
  await expect.element(page.getByRole("heading", { name: "Try your setup" })).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  expect(store.readOmnitrixWalkthrough().outcome).toBe("finished");
});

it("skipping saves nothing and doesn't show again", async () => {
  await using _screen = await render(<OmnitrixWalkthroughHost />);
  await act(() => store.openOmnitrixWalkthrough());
  await page.getByRole("button", { name: "Skip tour" }).click();
  expect(state.applied).toEqual([]);
  expect(store.readOmnitrixWalkthrough().outcome).toBe("skipped");
  expect(store.shouldAutoOpenWalkthrough(store.readOmnitrixWalkthrough(), true)).toBe(false);
  await expect
    .element(page.getByRole("heading", { name: "Welcome to T3 Omnitrix" }))
    .not.toBeInTheDocument();
});

it("lets the user pick shortcuts when they opt in", async () => {
  state.context = { desktop: true, notchDetected: true, raycastInstalled: false };
  await using _screen = await render(<OmnitrixWalkthroughHost />);
  await act(() => store.openOmnitrixWalkthrough());
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("switch", { name: "Use system-wide shortcuts" }).click();
  await page
    .getByRole("radiogroup", { name: "Summon the watch" })
    .getByRole("radio", { name: "⌘⇧ O" })
    .click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Save and try" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const patch = state.applied.at(-1)!;
  expect(patch.dial?.globalHotkeysEnabled).toBe(true);
  expect(patch.dial?.dialHotkey).toBe("CommandOrControl+Shift+O");
  expect(patch.server?.modules?.notchHud?.enabled).toBe(true);
});

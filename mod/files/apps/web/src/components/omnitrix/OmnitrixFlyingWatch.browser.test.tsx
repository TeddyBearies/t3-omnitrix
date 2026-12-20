import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { OmnitrixFlyingWatch } from "./OmnitrixFlyingWatch";
import { patchOmnitrixDialPrefs, resetOmnitrixDialPrefsSection } from "./omnitrixDialPreferences";

const POS_KEY = "t3.omnitrixFlyingWatch.center.v3";
const CLOSED_LABEL = "Open T3 Omnitrix Command Dial";

function pointer(el: Element, type: string, x: number, y: number) {
  el.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 7,
      clientX: x,
      clientY: y,
    }),
  );
}

function core(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('[data-testid="omnitrix-watch-core"]');
  if (!button) throw new Error("watch core not rendered");
  return button;
}

beforeEach(() => {
  localStorage.removeItem(POS_KEY);
  resetOmnitrixDialPrefsSection("all");
});

afterEach(() => {
  delete (window as { desktopBridge?: unknown }).desktopBridge;
  resetOmnitrixDialPrefsSection("all");
  localStorage.removeItem(POS_KEY);
});

describe("in-app floating watch", () => {
  it("opens on a tap, ignores the opening click, and closes with Escape", async () => {
    await using screen = await render(<OmnitrixFlyingWatch />, { router: "/" });
    await expect.element(page.getByRole("button", { name: CLOSED_LABEL })).toBeVisible();
    const el = core();
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    await act(() => {
      pointer(el, "pointerdown", cx, cy);
      pointer(el, "pointermove", cx + 2, cy + 1); // trackpad jitter is still a tap
      pointer(el, "pointerup", cx + 2, cy + 1);
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    // Still open: the opening click did not engage (and close) the highlighted pod.
    await expect.poll(() => core().getAttribute("aria-label") ?? "").toMatch(/^(Engage|Back)/);
    expect(localStorage.getItem(POS_KEY)).toBeNull();

    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await expect.poll(() => core().getAttribute("aria-label")).toBe(CLOSED_LABEL);
    void screen;
  });

  it("drags past the slop, saves the spot, and does not open", async () => {
    await using screen = await render(<OmnitrixFlyingWatch />, { router: "/" });
    await expect.element(page.getByRole("button", { name: CLOSED_LABEL })).toBeVisible();
    const el = core();
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    await act(() => {
      pointer(el, "pointerdown", x, y);
      pointer(el, "pointermove", x - 60, y - 40);
      pointer(el, "pointermove", x - 120, y - 80);
      pointer(el, "pointerup", x - 120, y - 80);
    });
    const saved = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as {
      right: number;
      bottom: number;
    } | null;
    expect(saved).not.toBeNull();
    expect(saved!.right).toBeGreaterThan(52 + 100);
    expect(saved!.bottom).toBeGreaterThan(52 + 60);
    expect(core().getAttribute("aria-label")).toBe(CLOSED_LABEL);
    void screen;
  });

  it("a cancelled gesture ends the drag without opening", async () => {
    await using screen = await render(<OmnitrixFlyingWatch />, { router: "/" });
    await expect.element(page.getByRole("button", { name: CLOSED_LABEL })).toBeVisible();
    const el = core();
    const r = el.getBoundingClientRect();
    await act(() => {
      pointer(el, "pointerdown", r.left + 20, r.top + 20);
      pointer(el, "pointercancel", r.left + 20, r.top + 20);
      pointer(el, "pointerup", r.left + 20, r.top + 20);
    });
    expect(core().getAttribute("aria-label")).toBe(CLOSED_LABEL);
    void screen;
  });

  it("opens from the keyboard", async () => {
    await using screen = await render(<OmnitrixFlyingWatch />, { router: "/" });
    await expect.element(page.getByRole("button", { name: CLOSED_LABEL })).toBeVisible();
    await act(() => {
      core().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    });
    await expect.poll(() => core().getAttribute("aria-label") ?? "").toMatch(/^(Engage|Back)/);
    void screen;
  });

  it("explains a pinned desktop watch instead of vanishing, and Unpin brings it back", async () => {
    const setDialPinned = vi.fn(async () => ({}) as never);
    (window as { desktopBridge?: unknown }).desktopBridge = {
      omnitrix: { setDialPinned, summonDial: vi.fn(), onAction: () => () => {} },
    };
    patchOmnitrixDialPrefs({ dialPinned: true });
    await using screen = await render(<OmnitrixFlyingWatch />, { router: "/" });
    await expect.element(page.getByText("Watch is pinned to the desktop")).toBeVisible();
    await page.getByRole("button", { name: "Unpin" }).click();
    expect(setDialPinned).toHaveBeenCalledWith(false);
    await expect.element(page.getByRole("button", { name: CLOSED_LABEL })).toBeVisible();
    void screen;
  });
});

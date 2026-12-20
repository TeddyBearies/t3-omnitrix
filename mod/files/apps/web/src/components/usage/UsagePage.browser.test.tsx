import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { UsagePage } from "./UsagePage";
import { readUsagePagePreferences, saveUsagePagePreferences } from "./usagePagePreferences";

it("reopens saved token history and keeps it when entering through a quota link", async () => {
  const key = "t3code:usage-page-preferences:v1";
  const previous = window.localStorage.getItem(key);
  using restorePreferences = {
    [Symbol.dispose]() {
      if (previous === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, previous);
    },
  };
  saveUsagePagePreferences({ metric: "tokens", windowDays: 30 });

  await using screen = await render(<UsagePage />, { router: "/usage" });
  const dialog = page.getByRole("dialog", { name: "Usage" });

  await expect
    .element(dialog.getByRole("button", { name: "Tokens", exact: true }))
    .toHaveAttribute("aria-pressed", "true");

  await screen.rerender(<UsagePage requestedMetric="limits" />);
  await expect.element(dialog.getByRole("heading", { name: "Subscription limits" })).toBeVisible();
  expect(readUsagePagePreferences()).toEqual({ metric: "tokens", windowDays: 30 });
});

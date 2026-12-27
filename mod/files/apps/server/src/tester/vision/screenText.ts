import type { TargetSurface } from "../types.ts";

/** The text on screen right now. Read along with the picture the model is about to judge. */
export async function readScreenText(surface: TargetSurface): Promise<string> {
  const page = surface.getPage?.();
  if (page) {
    return page
      .locator("body")
      .innerText({ timeout: 1_000 })
      .catch(() => "");
  }
  const screen = await surface.readScreen?.().catch(() => null);
  return screen?.visibleText ?? "";
}

/** Matches within one line, so words from two separate blocks don't add up to the text. */
export function showsText(screenText: string, expected: string): boolean {
  const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
  const wanted = plain(expected);
  return wanted !== "" && screenText.split("\n").some((line) => plain(line).includes(wanted));
}

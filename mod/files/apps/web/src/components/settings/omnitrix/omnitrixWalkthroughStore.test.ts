import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  closeOmnitrixWalkthrough,
  isOmnitrixWalkthroughOpen,
  markOmnitrixWalkthroughSeen,
  OMNITRIX_WALKTHROUGH_STORAGE_KEY,
  openOmnitrixWalkthrough,
  readOmnitrixWalkthrough,
  resetOmnitrixWalkthrough,
  shouldAutoOpenWalkthrough,
} from "./omnitrixWalkthroughStore";

function installMemoryStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => void store.delete(key),
    setItem: (key: string, value: string) => void store.set(key, value),
  } satisfies Storage;
  Object.defineProperty(globalThis, "window", {
    value: { localStorage: storage },
    configurable: true,
    writable: true,
  });
  return store;
}

describe("omnitrix walkthrough store", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = installMemoryStorage();
  });

  it("auto-opens once, only on desktop", () => {
    expect(shouldAutoOpenWalkthrough(readOmnitrixWalkthrough(), true)).toBe(true);
    expect(shouldAutoOpenWalkthrough(readOmnitrixWalkthrough(), false)).toBe(false);
    markOmnitrixWalkthroughSeen("skipped", new Date("2026-12-12T10:00:00Z"));
    expect(readOmnitrixWalkthrough()).toEqual({
      seenAt: "2026-12-12T10:00:00.000Z",
      outcome: "skipped",
    });
    expect(shouldAutoOpenWalkthrough(readOmnitrixWalkthrough(), true)).toBe(false);
    expect(JSON.parse(store.get(OMNITRIX_WALKTHROUGH_STORAGE_KEY)!).outcome).toBe("skipped");
  });

  it("ignores junk in storage and can be reset", () => {
    store.set(OMNITRIX_WALKTHROUGH_STORAGE_KEY, JSON.stringify({ seenAt: 5, outcome: "maybe" }));
    expect(readOmnitrixWalkthrough()).toEqual({ seenAt: null, outcome: null });
    markOmnitrixWalkthroughSeen("finished");
    resetOmnitrixWalkthrough();
    expect(readOmnitrixWalkthrough().seenAt).toBeNull();
  });

  it("opens and closes on request", () => {
    openOmnitrixWalkthrough();
    expect(isOmnitrixWalkthroughOpen()).toBe(true);
    closeOmnitrixWalkthrough();
    expect(isOmnitrixWalkthroughOpen()).toBe(false);
  });
});

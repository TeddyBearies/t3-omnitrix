import { DEFAULT_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BRAINSTORM_DEDICATED_PROFILE_ID,
  DEFAULT_BRAINSTORM_URL,
  normalizeBrainstormUrl,
  resolveBrainstormProfileId,
  touchLiveBoardIds,
  useBrainstormStore,
} from "./brainstormStore";

describe("brainstormStore", () => {
  it("normalizes user URLs and blocks non-http(s) schemes", () => {
    expect(normalizeBrainstormUrl("")).toBe(DEFAULT_BRAINSTORM_URL);
    expect(normalizeBrainstormUrl("magicpath.ai/projects/abc")).toBe(
      "https://magicpath.ai/projects/abc",
    );
    expect(normalizeBrainstormUrl("http://localhost:4173/canvas")).toBe(
      "http://localhost:4173/canvas",
    );
    expect(normalizeBrainstormUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeBrainstormUrl("file:///etc/passwd")).toBeNull();
  });

  it("evicts least-recently-used non-protected boards past the live webview cap", () => {
    let live: string[] = [];
    live = touchLiveBoardIds(live, "proj-a");
    live = touchLiveBoardIds(live, "proj-b");
    live = touchLiveBoardIds(live, "proj-c");
    expect(live).toEqual(["proj-a", "proj-b", "proj-c"]);

    // Adding a 4th evicts oldest ("proj-a")
    live = touchLiveBoardIds(live, "proj-d");
    expect(live).toEqual(["proj-b", "proj-c", "proj-d"]);

    // Protected board ("proj-b") is skipped in favor of next oldest ("proj-c")
    live = touchLiveBoardIds(live, "proj-e", new Set(["proj-b"]));
    expect(live).toEqual(["proj-b", "proj-d", "proj-e"]);
  });

  it("maps session mode to dedicated vs default browser profile partition", () => {
    expect(resolveBrainstormProfileId("dedicated")).toBe(BRAINSTORM_DEDICATED_PROFILE_ID);
    expect(resolveBrainstormProfileId("shared")).toBe(DEFAULT_BROWSER_PROFILE_ID);
  });

  it("consumes pending Send-to-Brainstorm actions exactly once and toggles tray state", () => {
    const store = useBrainstormStore.getState();
    store.setTrayOpen(true);
    store.setTrayTab("clips");
    expect(useBrainstormStore.getState().trayOpen).toBe(true);
    expect(useBrainstormStore.getState().trayTab).toBe("clips");

    store.setPendingAction({ kind: "drop-clip", clipId: "clip-123" });
    expect(useBrainstormStore.getState().consumePendingAction()).toEqual({
      kind: "drop-clip",
      clipId: "clip-123",
    });
    expect(useBrainstormStore.getState().consumePendingAction()).toBeNull();

    store.setTrayOpen(false);
    store.setTrayTab("artifacts");
  });
});

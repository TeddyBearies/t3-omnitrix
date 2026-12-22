import { describe, expect, it } from "vite-plus/test";

import {
  appendBrainstormPrompt,
  base64ToUint8Array,
  BRAINSTORM_QUICK_PROMPTS,
  buildArtifactIdeationPrompt,
  brainstormSnapshotFolder,
  buildBrainstormSnapshotFilename,
  bytesToDataUrl,
} from "./brainstormPrompts";

describe("brainstormPrompts", () => {
  it("exposes starter quick prompts", () => {
    expect(BRAINSTORM_QUICK_PROMPTS.length).toBeGreaterThanOrEqual(4);
    for (const item of BRAINSTORM_QUICK_PROMPTS) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.prompt.length).toBeGreaterThan(10);
    }
  });

  it("appends prompt text cleanly without clobbering existing draft", () => {
    expect(appendBrainstormPrompt("", "Explore 3 directions")).toBe("Explore 3 directions");
    expect(appendBrainstormPrompt("Existing thought  ", "Explore 3 directions")).toBe(
      "Existing thought\n\nExplore 3 directions",
    );
  });

  it("formats artifact ideation prompt with serialized file mention", () => {
    const prompt = buildArtifactIdeationPrompt("/repo/docs/spec.md", "spec.md");
    expect(prompt).toContain("/repo/docs/spec.md");
    expect(prompt).toContain("spec.md");
    expect(prompt).toContain("Brainstorm canvas");
  });

  it("builds deterministic sanitized snapshot paths under artifacts/", () => {
    const fixedDate = new Date(2026, 11, 20, 9, 5, 3);
    expect(
      buildBrainstormSnapshotFilename(
        "https://www.magicpath.ai/projects/checkout_v2?tab=1",
        fixedDate,
      ),
    ).toBe("artifacts/brainstorm-checkout-v2-20261220-090503.png");
    expect(buildBrainstormSnapshotFilename("https://www.magicpath.ai/", fixedDate)).toBe(
      "artifacts/brainstorm-www-magicpath-ai-20261220-090503.png",
    );
  });

  it("keeps each scope's snapshots in its own folder", () => {
    const fixedDate = new Date(2026, 11, 20, 9, 5, 3);
    expect(brainstormSnapshotFolder("project")).toBe("artifacts/brainstorm/project");
    expect(brainstormSnapshotFolder("Chat 1A2B/../x")).toBe("artifacts/brainstorm/chat-1a2b-x");
    expect(
      buildBrainstormSnapshotFilename("https://www.magicpath.ai/projects/checkout_v2", fixedDate, "chat-1a2b3c4d"),
    ).toBe("artifacts/brainstorm/chat-1a2b3c4d/checkout-v2-20261220-090503.png");
  });

  it("round-trips bytes between base64 and data URL", () => {
    const raw = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const dataUrl = bytesToDataUrl(raw, "image/png");
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    const decoded = base64ToUint8Array(dataUrl.slice("data:image/png;base64,".length));
    expect(Array.from(decoded)).toEqual(Array.from(raw));
  });
});

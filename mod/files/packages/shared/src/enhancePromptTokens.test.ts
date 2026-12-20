import { describe, expect, it } from "vite-plus/test";

import {
  computeWordDiff,
  lockPromptTokens,
  restorePromptTokens,
} from "./enhancePromptTokens.ts";

describe("enhancePromptTokens", () => {
  it("locks and restores t3-context chips in-place without leaking protocol URLs", () => {
    const terminalChip = "[terminal: build log](t3-context://v1/terminal/term_1)";
    const reviewChip = "[review: auth.ts](t3-context://v1/review-comment/rev_2)";
    const draft = `Compare ${terminalChip} against ${reviewChip} and fix the crash.`;

    const locked = lockPromptTokens(draft);
    expect(locked.maskedText).not.toContain("t3-context://");
    expect(locked.maskedText).toContain("[[CTX_1: terminal: terminal: build log]]");
    expect(locked.maskedText).toContain("[[CTX_2: review-comment: review: auth.ts]]");

    const modelOutput =
      "Investigate the failure in [[CTX_1: terminal: terminal: build log]] by cross-referencing [[CTX_2]] and patch the root cause.";
    const restored = restorePromptTokens(modelOutput, locked);

    expect(restored.text).toBe(
      `Investigate the failure in ${terminalChip} by cross-referencing ${reviewChip} and patch the root cause.`,
    );
    expect(restored.missingTokens).toHaveLength(0);
    expect(restored.warnings).toHaveLength(0);
  });

  it("locks fenced code blocks, @mentions, $skills, and leading /slash commands", () => {
    const draft = [
      "/review check @apps/server/src/ws.ts with $tdd for this snippet:",
      "```ts",
      "const kept = '@not-a-mention';",
      "```",
    ].join("\n");

    const locked = lockPromptTokens(draft, { lockCodeBlocks: true });
    expect(locked.maskedText).toContain("[[SLASH_1: /review]]");
    expect(locked.maskedText).toContain("[[FILE_1: apps/server/src/ws.ts]]");
    expect(locked.maskedText).toContain("[[SKILL_1: $tdd]]");
    expect(locked.maskedText).toContain("[[CODE_1: ts]]");
    expect(locked.maskedText).not.toContain("@not-a-mention");

    const restored = restorePromptTokens(
      "[[SLASH_1]] Review [[FILE_1]] using [[SKILL_1]] focusing on:\n[[CODE_1]]",
      locked,
    );
    expect(restored.text).toBe(
      [
        "/review Review @apps/server/src/ws.ts using $tdd focusing on:",
        "```ts",
        "const kept = '@not-a-mention';",
        "```",
      ].join("\n"),
    );
    expect(restored.warnings).toHaveLength(0);
  });

  it("re-attaches omitted chips and restores moved leading slash commands with warnings", () => {
    const imgChip = "![hero.png](t3-context://v1/image/img_9)";
    const draft = `/plan tighten spacing in ${imgChip}\n\n\`\`\`css\n.card { gap: 8px; }\n\`\`\``;
    const locked = lockPromptTokens(draft, { lockCodeBlocks: true });

    // Simulate a model that dropped the image chip, dropped the code block, and moved /plan
    const restored = restorePromptTokens("Tighten spacing and alignment across the card grid.", locked);
    expect(restored.text.startsWith("/plan ")).toBe(true);
    expect(restored.text).toContain(imgChip);
    expect(restored.text).toContain("```css\n.card { gap: 8px; }\n```");
    expect(restored.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it("handles trailing @mentions and $skills without trailing spaces", () => {
    const draft = "Update @src/index.ts with $humanize";
    const locked = lockPromptTokens(draft);
    expect(locked.tokens.map((t) => t.source)).toEqual(["@src/index.ts", "$humanize"]);
    const restored = restorePromptTokens("Refine [[FILE_1]] applying [[SKILL_1]].", locked);
    expect(restored.text).toBe("Refine @src/index.ts applying $humanize.");
  });

  it("produces accurate word-level diffs", () => {
    const before = "fix login bug";
    const after = "fix the OAuth login timeout bug";
    const diff = computeWordDiff(before, after);
    const reconstructedBefore = diff
      .filter((d) => d.kind !== "added")
      .map((d) => d.text)
      .join("");
    const reconstructedAfter = diff
      .filter((d) => d.kind !== "removed")
      .map((d) => d.text)
      .join("");
    expect(reconstructedBefore).toBe(before);
    expect(reconstructedAfter).toBe(after);
    expect(diff.filter((d) => d.kind === "added").map((d) => d.text.trim())).toEqual([
      "the OAuth",
      "timeout",
    ]);
    expect(diff.filter((d) => d.kind === "removed")).toHaveLength(0);
  });
});

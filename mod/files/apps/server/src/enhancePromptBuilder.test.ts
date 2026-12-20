import { describe, expect, it } from "vite-plus/test";

import { buildEnhancePromptInstruction } from "./enhancePromptBuilder.ts";

describe("buildEnhancePromptInstruction", () => {
  it("includes chat history, metadata, and Open Design guidance when context is provided", () => {
    const out = buildEnhancePromptInstruction({
      prompt: "make it darker and tighten the pricing cards",
      creativity: "medium",
      context: {
        projectName: "Vantem",
        threadTitle: "Pricing Landing Page",
        provider: "openDesign",
        activeOptions: ["Design system: Linear", "Project type: Prototype"],
        attachedFiles: ["hero.png", "tokens.css"],
        recentMessages: [
          { role: "user", text: "Build a 3-tier SaaS pricing page for Vantem" },
          { role: "assistant", text: "Generated pricing.html with a light surface palette." },
        ],
      },
    });

    expect(out).toContain("Project: Vantem");
    expect(out).toContain("Thread: Pricing Landing Page");
    expect(out).toContain("Active settings: Design system: Linear; Project type: Prototype");
    expect(out).toContain("Attached files/references: hero.png, tokens.css");
    expect(out).toContain("User: Build a 3-tier SaaS pricing page for Vantem");
    expect(out).toContain("Assistant: Generated pricing.html with a light surface palette.");
    expect(out).toContain("Open Design");
    expect(out).toContain("make it darker and tighten the pricing cards");
  });

  it("omits the context block cleanly when no chat context is passed", () => {
    const out = buildEnhancePromptInstruction({
      prompt: "fix login bug",
      creativity: "low",
    });

    expect(out).not.toContain("Recent chat turns");
    expect(out).toContain("LOW creative freedom");
    expect(out).toContain("fix login bug");
  });

  it("caps long chat histories while prioritizing the newest messages", () => {
    const longText = "a".repeat(2_000);
    const out = buildEnhancePromptInstruction({
      prompt: "continue",
      context: {
        recentMessages: [
          { role: "user", text: `OLDEST_TURN ${longText}` },
          { role: "assistant", text: `MIDDLE_1 ${longText}` },
          { role: "user", text: `MIDDLE_2 ${longText}` },
          { role: "assistant", text: `MIDDLE_3 ${longText}` },
          { role: "user", text: `MIDDLE_4 ${longText}` },
          { role: "assistant", text: `MIDDLE_5 ${longText}` },
          { role: "user", text: "NEWEST_USER_REQUEST fix header contrast" },
          { role: "assistant", text: "NEWEST_ASSISTANT_REPLY updated header.css" },
        ],
      },
    });

    expect(out).toContain("NEWEST_USER_REQUEST fix header contrast");
    expect(out).toContain("NEWEST_ASSISTANT_REPLY updated header.css");
    expect(out.length).toBeLessThan(7_500);
  });

  it("includes writing style and custom instructions when configured", () => {
    const out = buildEnhancePromptInstruction({
      prompt: "build auth flow",
      creativity: "high",
      style: "technical",
      customInstructions: "Always list edge cases and test coverage.",
    });

    expect(out).toContain("HIGH creative freedom");
    expect(out).toContain("crisp engineering brief");
    expect(out).toContain(
      "User preferences for prompt rewriting: Always list edge cases and test coverage.",
    );
  });
});

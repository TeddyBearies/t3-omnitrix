import { describe, expect, it } from "vite-plus/test";

import {
  buildEnhancePromptInstruction,
  classifyDraftShape,
  parseEnhancePromptOutput,
} from "./enhancePromptBuilder.ts";

describe("buildEnhancePromptInstruction", () => {
  it("includes chat history, snippets, workspace snapshot, and Open Design guidance", () => {
    const out = buildEnhancePromptInstruction({
      prompt: "make it darker and tighten the pricing cards",
      creativity: "medium",
      context: {
        projectName: "Vantem",
        threadTitle: "Pricing Landing Page",
        provider: "openDesign",
        targetModel: "deepseek-v4.1-flash",
        runtimeMode: "plan",
        activeOptions: ["Design system: Linear", "Project type: Prototype"],
        attachedFiles: ["hero.png", "tokens.css", "[ignored](t3-context://v1/file/f1)"],
        availableSkills: ["$design-review"],
        composerSnippets: [
          {
            kind: "terminal",
            label: "build log",
            excerpt: "TypeError: Cannot read properties of undefined (reading 'cards')",
          },
        ],
        workspaceSnapshot: {
          branch: "feat/pricing-dark",
          dirtyFiles: ["src/pricing.css", "src/PricingCard.tsx"],
          matchedFiles: ["src/PricingCard.tsx"],
        },
        recentMessages: [
          { role: "user", text: "Build a 3-tier SaaS pricing page for Vantem" },
          { role: "assistant", text: "Generated pricing.html with a light surface palette." },
        ],
      },
    });

    expect(out).toContain("Project: Vantem");
    expect(out).toContain("Thread: Pricing Landing Page");
    expect(out).toContain("Active agent/provider: openDesign (deepseek-v4.1-flash)");
    expect(out).toContain("Runtime mode: plan");
    expect(out).toContain("planning/read-only mode");
    expect(out).toContain("Active settings: Design system: Linear; Project type: Prototype");
    expect(out).toContain("Attached files/references: hero.png, tokens.css");
    expect(out).not.toContain("t3-context://");
    expect(out).toContain("Git branch: feat/pricing-dark");
    expect(out).toContain("Recently modified files: src/pricing.css, src/PricingCard.tsx");
    expect(out).toContain("[terminal: build log]");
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

  it("caps long chat histories while prioritizing the newest messages and snippets", () => {
    const longText = "a".repeat(2_000);
    const out = buildEnhancePromptInstruction({
      prompt: "continue",
      context: {
        composerSnippets: [
          { kind: "review-comment", label: "header.css", excerpt: "contrast < 4.5" },
        ],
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

    expect(out).toContain("[review-comment: header.css]");
    expect(out).toContain("NEWEST_USER_REQUEST fix header contrast");
    expect(out).toContain("NEWEST_ASSISTANT_REPLY updated header.css");
    expect(out.length).toBeLessThan(8_500);
  });

  it("classifies draft shapes accurately and emits tailored guidance", () => {
    expect(classifyDraftShape("", { chipOnly: true })).toBe("empty-with-context");
    expect(classifyDraftShape("fix sidebar")).toBe("short");
    expect(classifyDraftShape("[[SLASH_1: /review]]")).toBe("command-only");
    expect(
      classifyDraftShape(
        "## Goal\n- Item 1\n- Item 2\n- Item 3\n" + "detailed requirement ".repeat(35),
      ),
    ).toBe("detailed");

    const detailedPrompt = buildEnhancePromptInstruction({
      prompt: "## Goal\n- Keep API stable\n- Add tests\n- Update docs\n" + "detail ".repeat(50),
      creativity: "medium",
    });
    expect(detailedPrompt).toContain("Already detailed and structured");

    const selectionPrompt = buildEnhancePromptInstruction({
      prompt: "make this faster",
      selection: {
        surroundingBefore: "We have a slow query in auth.ts.",
        surroundingAfter: "Keep the existing return type.",
      },
    });
    expect(selectionPrompt).toContain("Selection mode:");
    expect(selectionPrompt).toContain("Selected excerpt to enhance:");
  });

  it("includes writing style, refinement, locked token rules, and clarifications when requested", () => {
    const out = buildEnhancePromptInstruction({
      prompt: "build auth flow for [[CTX_1: file: auth.ts]]",
      creativity: "high",
      style: "technical",
      refinement: "shorter",
      includeClarifications: true,
      customInstructions: "Always list edge cases and test coverage.",
    });

    expect(out).toContain("HIGH creative freedom");
    expect(out).toContain("crisp engineering brief");
    expect(out).toContain("Refinement goal: Make the prompt significantly shorter");
    expect(out).toContain("preserve every [[...]] placeholder verbatim");
    expect(out).toContain('"clarifications"');
    expect(out).toContain(
      "User preferences for prompt rewriting: Always list edge cases and test coverage.",
    );
  });

  it("parses structured JSON, fenced JSON, nested JSON, and plain text fallbacks cleanly", () => {
    expect(
      parseEnhancePromptOutput(
        '```json\n{"transcription":"Tighten auth timeout handling.","clarifications":["Web only or Web + Mobile?","Add retry backoff?"],"notes":"Kept scope tight."}\n```',
      ),
    ).toEqual({
      transcription: "Tighten auth timeout handling.",
      clarifications: ["Web only or Web + Mobile?", "Add retry backoff?"],
      notes: "Kept scope tight.",
    });

    expect(
      parseEnhancePromptOutput(
        JSON.stringify({
          transcription: JSON.stringify({
            transcription: "Unwrapped prompt",
            clarifications: ["Include tests?"],
          }),
        }),
      ),
    ).toEqual({
      transcription: "Unwrapped prompt",
      clarifications: ["Include tests?"],
    });

    expect(parseEnhancePromptOutput("Plain fallback response")).toEqual({
      transcription: "Plain fallback response",
      clarifications: [],
    });
  });

  it("cleans typed newlines, broken JSON, and chat references out of rewrites", () => {
    const read = (raw: string, draft = "fix it") =>
      parseEnhancePromptOutput(raw, draft).transcription;

    expect(read(JSON.stringify({ transcription: "Fix:\\n- header\\n- footer" }))).toBe(
      "Fix:\n- header\n- footer",
    );
    expect(read('{"transcription":"Fix:\n- header"}')).toBe("Fix:\n- header");
    expect(read('{"transcription":"Rename the "Save" button"}')).toBe('Rename the "Save" button');
    expect(read("Based on our conversation, tighten the sidebar.")).toBe("Tighten the sidebar.");
    expect(read("Split on `\\n` in parse.ts.")).toBe("Split on `\\n` in parse.ts.");
    expect(read("Print a literal \\n here.", "print a literal \\n")).toBe(
      "Print a literal \\n here.",
    );
  });
});

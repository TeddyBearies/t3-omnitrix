import { EMPTY_BRIEF } from "@t3tools/shared/brainstormBoard";
import { describe, expect, it } from "vite-plus/test";

import {
  buildPrompt,
  buildSources,
  handoffBuildPrompt,
  handoffContext,
  handoffFolder,
  handoffPrompt,
} from "./handoff";

describe("design hand-off", () => {
  it("gives each board its own folder", () => {
    expect(handoffFolder(undefined, null)).toBe("design-handoff/project");
    expect(handoffFolder("Habit tracker!", null)).toBe("design-handoff/habit-tracker");
    expect(handoffFolder("Habit tracker", "1234567890")).toBe(
      "design-handoff/habit-tracker-12345678",
    );
    expect(handoffFolder("\u2026", "abc")).toBe("design-handoff/chat-abc");
  });

  it("writes down the design links and both briefs", () => {
    const context = handoffContext({
      title: "Onboarding",
      projectRoot: "/work/app",
      designs: [
        { kind: "magicpath", title: "Screens", url: "https://www.magicpath.ai/projects/1" },
        { kind: "local", title: "Preview", url: "http://localhost:5173/" },
      ],
      magicpath: "https://www.magicpath.ai/projects/123456",
      brief: { ...EMPTY_BRIEF, must: "Skip allowed", files: ["sketch.png"] },
      projectBrief: { ...EMPTY_BRIEF, what: "Offline first" },
    });
    expect(context).toContain("MagicPath project: https://www.magicpath.ai/projects/123456");
    expect(context).toContain(
      "## MagicPath boards\n\n- Screens: https://www.magicpath.ai/projects/1",
    );
    expect(context).toContain("## Other pages on the board\n\n- Preview: http://localhost:5173/");
    expect(context).toContain("## Brief\n\nMust have:\nSkip allowed\n\nFiles:\n- sketch.png");
    expect(context).toContain("## Project brief\n\nWhat we're making:\nOffline first");
  });

  it("takes code, assets, motion, storyboard and steps", () => {
    const prompt = handoffPrompt(
      "design-handoff/x",
      "/work/app/design-handoff/x/context.md",
      "mascot only",
    );
    expect(prompt.startsWith("mascot only\n\n")).toBe(true);
    expect(prompt).toContain("design-handoff/x/code/<component name>/");
    expect(prompt).toContain("design-handoff/x/assets/");
    expect(prompt).toContain("Storyboard");
    expect(prompt).toContain("Motion and assets");
    expect(prompt).toContain("What to do");
    expect(prompt).toContain("Do not build anything yet");
  });

  it("copies from the saved screens instead of reading MagicPath again", () => {
    const saved = {
      root: "/work/app/.omnitrix/brainstorm/builds/x",
      screens: [{ componentId: "11", name: "Sign in" }],
      colours: "design" as const,
    };
    const prompt = buildPrompt("design-handoff/x", "context.md", "", saved);
    expect(prompt).toContain("- Sign in: /work/app/.omnitrix/brainstorm/builds/x/11/files/");
    expect(prompt).toContain("Do not read these designs from MagicPath again");
    expect(prompt).toContain("keep the design's, on these screens only");
    expect(prompt).not.toContain("get_component_code_context");
    expect(
      buildPrompt("design-handoff/x", "context.md", "", { ...saved, colours: null }),
    ).not.toContain("Colours and fonts:");
  });

  it("has nothing to build from without a brief or a design", () => {
    const home = { kind: "magicpath", url: "https://www.magicpath.ai/" };
    expect(buildSources(EMPTY_BRIEF, [home])).toEqual({ brief: false, design: false });
    expect(
      buildSources({ ...EMPTY_BRIEF, what: "Mascot" }, [
        { kind: "magicpath", url: "https://www.magicpath.ai/files/1" },
      ]),
    ).toEqual({ brief: true, design: true });
  });

  it("hands everything off and builds in one go", () => {
    const prompt = buildPrompt("design-handoff/x", "/work/app/design-handoff/x/context.md");
    expect(prompt).toContain("design-handoff/x/assets/");
    expect(prompt).toContain("4. Build it.");
    expect(prompt).not.toContain("Do not build anything yet");
    const later = handoffBuildPrompt("/work/app/design-handoff/x", "design-handoff/x");
    expect(later).toContain("never swap an animation");
    expect(later).toContain('brainstorm_check_build with handoff "design-handoff/x"');
  });
});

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

  it("writes down the design links and both boards' notes", () => {
    const note = { id: "n1", type: "note", x: 0, y: 0, w: 200, h: 100 } as const;
    const context = handoffContext({
      title: "Onboarding",
      projectRoot: "/work/app",
      designs: [
        { kind: "magicpath", title: "Screens", url: "https://www.magicpath.ai/projects/1" },
        { kind: "local", title: "Preview", url: "http://localhost:5173/" },
      ],
      doc: {
        items: [
          { ...note, text: "Skip allowed", starred: true },
          { ...note, id: "blank", text: " " },
        ],
        links: [],
      },
      projectDoc: { items: [{ ...note, text: "Offline first" }], links: [] },
    });
    expect(context).toContain(
      "## MagicPath boards\n\n- Screens: https://www.magicpath.ai/projects/1",
    );
    expect(context).toContain("## Other pages on the board\n\n- Preview: http://localhost:5173/");
    expect(context).toContain("Skip allowed (starred)");
    expect(context).not.toContain("[blank]");
    expect(context).toContain("## Project notes");
    expect(context).toContain("Offline first");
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

  it("has nothing to build from on an empty board", () => {
    const home = { kind: "magicpath", url: "https://www.magicpath.ai/" };
    const blank = { id: "n", type: "note", x: 0, y: 0, w: 1, h: 1, text: " " } as const;
    expect(buildSources({ items: [blank], links: [] }, [home])).toEqual({
      notes: 0,
      design: false,
    });
    expect(
      buildSources({ items: [{ ...blank, text: "Mascot" }], links: [] }, [
        { kind: "magicpath", url: "https://www.magicpath.ai/files/1" },
      ]),
    ).toEqual({ notes: 1, design: true });
  });

  it("hands everything off and builds in one go", () => {
    const prompt = buildPrompt("design-handoff/x", "/work/app/design-handoff/x/context.md");
    expect(prompt).toContain("design-handoff/x/assets/");
    expect(prompt).toContain("4. Build it.");
    expect(prompt).not.toContain("Do not build anything yet");
    expect(handoffBuildPrompt("/work/app/design-handoff/x")).toContain("never swap an animation");
  });
});

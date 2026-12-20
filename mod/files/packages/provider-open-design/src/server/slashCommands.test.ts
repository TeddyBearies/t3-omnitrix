import { describe, expect, it } from "vite-plus/test";

import { parseOpenDesignSlashPrompt, splitShellArgs } from "./slashCommands.ts";

describe("Open Design slash commands", () => {
  it("splits quoted shell arguments accurately", () => {
    expect(splitShellArgs(`generate --type image --prompt "bold poster" -o hero.png`)).toEqual([
      "generate",
      "--type",
      "image",
      "--prompt",
      "bold poster",
      "-o",
      "hero.png",
    ]);
  });

  it("parses /export and /design-system commands", () => {
    expect(parseOpenDesignSlashPrompt("/export pdf deck.html")).toEqual({
      kind: {
        type: "cli",
        commandLabel: "od export --format pdf deck.html",
        cliArgs: ["export", "--format", "pdf", "deck.html"],
      },
    });
    expect(parseOpenDesignSlashPrompt("/design-system linear.app Build a billing page")).toEqual({
      kind: {
        type: "chat",
        prompt: "Build a billing page",
        sessionModeOverride: "design",
        designSystemOverride: "linear.app",
      },
    });
  });

  it("extracts inline $skill mentions from freeform prompts", () => {
    expect(parseOpenDesignSlashPrompt("Build a hero using $web-design and $motion-design")).toEqual(
      {
        kind: {
          type: "chat",
          prompt: "Build a hero using  and",
          skillIdOverride: "web-design",
          extraSkillIds: ["motion-design"],
        },
      },
    );
  });
});

import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_ENHANCE_PROMPT_SETTINGS,
  readEnhancePromptSettings,
  resetEnhancePromptSettings,
  resolveEffectiveEnhanceConfig,
  updateEnhancePromptSettings,
} from "./enhancePromptSettings";

describe("enhancePromptSettings", () => {
  beforeEach(() => {
    resetEnhancePromptSettings();
  });

  it("returns sensible defaults and persists partial updates including presets and context toggles", () => {
    expect(readEnhancePromptSettings()).toEqual(DEFAULT_ENHANCE_PROMPT_SETTINGS);

    updateEnhancePromptSettings({
      preferredInstanceId: "antigravity:default",
      preferredModel: "gemini-4-argon",
      creativity: "high",
      style: "design",
      activePresetId: "custom-api",
      presets: [
        {
          id: "custom-api",
          name: "API Spec",
          creativity: "medium",
          style: "technical",
          instructions: "Include HTTP status codes.",
        },
      ],
      includeSnippets: false,
      includeWorkspaceContext: false,
      includeClarifications: false,
      allowFallback: false,
      customInstructions: "Keep it visual and scannable.",
    });

    const saved = readEnhancePromptSettings();
    expect(saved).toEqual({
      preferredInstanceId: "antigravity:default",
      preferredModel: "gemini-4-argon",
      creativity: "high",
      style: "design",
      activePresetId: "custom-api",
      presets: [
        {
          id: "custom-api",
          name: "API Spec",
          creativity: "medium",
          style: "technical",
          instructions: "Include HTTP status codes.",
        },
      ],
      includeContext: true,
      includeSnippets: false,
      includeWorkspaceContext: false,
      includeClarifications: false,
      allowFallback: false,
      customInstructions: "Keep it visual and scannable.",
    });

    const effective = resolveEffectiveEnhanceConfig(saved);
    expect(effective.creativity).toBe("medium");
    expect(effective.style).toBe("technical");
    expect(effective.presetName).toBe("API Spec");
    expect(effective.customInstructions).toContain("Include HTTP status codes.");
    expect(effective.customInstructions).toContain("Keep it visual and scannable.");

    resetEnhancePromptSettings();
    expect(readEnhancePromptSettings()).toEqual(DEFAULT_ENHANCE_PROMPT_SETTINGS);
  });
});

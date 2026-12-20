import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_ENHANCE_PROMPT_SETTINGS,
  readEnhancePromptSettings,
  resetEnhancePromptSettings,
  updateEnhancePromptSettings,
} from "./enhancePromptSettings";

describe("enhancePromptSettings", () => {
  beforeEach(() => {
    resetEnhancePromptSettings();
  });

  it("returns sensible defaults and persists partial updates", () => {
    expect(readEnhancePromptSettings()).toEqual(DEFAULT_ENHANCE_PROMPT_SETTINGS);

    updateEnhancePromptSettings({
      preferredInstanceId: "antigravity:default",
      preferredModel: "gemini-4-argon",
      creativity: "high",
      style: "design",
      allowFallback: false,
      customInstructions: "Keep it visual and scannable.",
    });

    expect(readEnhancePromptSettings()).toEqual({
      preferredInstanceId: "antigravity:default",
      preferredModel: "gemini-4-argon",
      creativity: "high",
      style: "design",
      includeContext: true,
      allowFallback: false,
      customInstructions: "Keep it visual and scannable.",
    });

    resetEnhancePromptSettings();
    expect(readEnhancePromptSettings()).toEqual(DEFAULT_ENHANCE_PROMPT_SETTINGS);
  });
});

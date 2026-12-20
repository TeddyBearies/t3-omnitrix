import { describe, expect, it } from "vite-plus/test";

import {
  groupAntigravityModelFamilies,
  openDesignModelSlug,
  parseAgyModelsOutput,
  parseOpenDesignModelSlug,
  resolveAntigravityAgyLabel,
} from "./status.ts";

describe("parseAgyModelsOutput", () => {
  it("strips ANSI spinner sequences, skips orchestrator entries, and preserves exact agy display labels", () => {
    const raw = [
      "\r\u001b[2K⠋ Fetching available models...\r\u001b[2K",
      "gemini-4-neon-high             Gemini 4 Neon (High)",
      "gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)",
      "gemini-pro-orchestrator-neon   Orchestrator (Neon)",
      "claude-opus-5-5-high           Claude Opus 5.5 (High)",
      "gpt-oss-120b-medium            GPT-OSS 120B (Medium)",
    ].join("\n");

    expect(parseAgyModelsOutput(raw)).toEqual([
      { id: "Gemini 4 Neon (High)", label: "Gemini 4 Neon (High)" },
      { id: "Gemini 4 Neon (XHigh)", label: "Gemini 4 Neon (XHigh)" },
      { id: "Claude Opus 5.5 (High)", label: "Claude Opus 5.5 (High)" },
      { id: "GPT-OSS 120B (Medium)", label: "GPT-OSS 120B (Medium)" },
    ]);
  });
  it("parses non-TTY tab-separated agy models output", () => {
    const raw = [
      "gemini-4-neon-high\tGemini 4 Neon (High)",
      "claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)",
      "gemini-pro-orchestrator\tOrchestrator (Carbon)",
    ].join("\n");

    expect(parseAgyModelsOutput(raw)).toEqual([
      { id: "Gemini 4 Neon (High)", label: "Gemini 4 Neon (High)" },
      { id: "Claude Sonnet 5.5 (High)", label: "Claude Sonnet 5.5 (High)" },
    ]);
  });
});

describe("openDesignModelSlug / parseOpenDesignModelSlug", () => {
  it("round-trips antigravity, codex, and amr model slugs cleanly", () => {
    const agySlug = openDesignModelSlug("antigravity", "Gemini 4 Neon (High)");
    expect(parseOpenDesignModelSlug(agySlug)).toEqual({
      agentId: "antigravity",
      modelId: "Gemini 4 Neon (High)",
    });

    const codexSlug = openDesignModelSlug("codex", "gpt-6.2-sol");
    expect(parseOpenDesignModelSlug(codexSlug)).toEqual({
      agentId: "codex",
      modelId: "gpt-6.2-sol",
    });

    const amrSlug = openDesignModelSlug("amr", "deepseek-v4.1-flash");
    expect(parseOpenDesignModelSlug(amrSlug)).toEqual({
      agentId: "amr",
      modelId: "deepseek-v4.1-flash",
    });
  });
});

describe("groupAntigravityModelFamilies & resolveAntigravityAgyLabel", () => {
  it("collapses effort variants into clean model families and resolves exact agy labels", () => {
    const families = groupAntigravityModelFamilies([
      { id: "Gemini 4 Neon (High)", label: "Gemini 4 Neon (High)" },
      { id: "Gemini 4 Neon (XHigh)", label: "Gemini 4 Neon (XHigh)" },
      { id: "Gemini 4 Neon (Medium)", label: "Gemini 4 Neon (Medium)" },
      { id: "Gemini 4 Neon (Low)", label: "Gemini 4 Neon (Low)" },
      { id: "Claude Opus 5.5 (High)", label: "Claude Opus 5.5 (High)" },
      { id: "Claude Opus 5.5 (Low)", label: "Claude Opus 5.5 (Low)" },
      { id: "GPT-OSS 120B (Medium)", label: "GPT-OSS 120B (Medium)" },
    ]);

    expect(families.map((f) => f.baseName)).toEqual([
      "Gemini 4 Neon",
      "Claude Opus 5.5",
      "GPT-OSS 120B",
    ]);
    expect(resolveAntigravityAgyLabel("Gemini 4 Neon", "xhigh")).toBe("Gemini 4 Neon (XHigh)");
    expect(resolveAntigravityAgyLabel("Gemini 4 Neon", "default")).toBe("Gemini 4 Neon (High)");
    expect(resolveAntigravityAgyLabel("Claude Opus 5.5", "low")).toBe("Claude Opus 5.5 (Low)");
    expect(resolveAntigravityAgyLabel("GPT-OSS 120B", "high")).toBe("GPT-OSS 120B (Medium)");
  });
});

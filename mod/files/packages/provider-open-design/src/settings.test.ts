import { describe, expect, it } from "vite-plus/test";
import {
  formatOpenDesignAgentSelection,
  includesOpenDesignAgent,
} from "@t3tools/shared/openDesignAgents";

import { DEFAULT_OPEN_DESIGN_ENABLED_AGENTS, parseOpenDesignEnabledAgents } from "./settings.ts";

describe("parseOpenDesignEnabledAgents", () => {
  it("keeps the previous built-in agents by default", () => {
    const parsed = parseOpenDesignEnabledAgents(undefined);
    expect(parsed.all).toBe(false);
    expect([...parsed.ids].toSorted()).toEqual(["amr", "antigravity", "codex"]);
    expect(parseOpenDesignEnabledAgents(DEFAULT_OPEN_DESIGN_ENABLED_AGENTS).ids.size).toBe(3);
  });

  it("lets the user add Claude Code without code changes", () => {
    const parsed = parseOpenDesignEnabledAgents("Claude, codex");
    expect(parsed.ids.has("claude")).toBe(true);
    expect(parsed.ids.has("amr")).toBe(false);
  });

  it("treats * and all as every installed agent", () => {
    expect(parseOpenDesignEnabledAgents("*").all).toBe(true);
    expect(parseOpenDesignEnabledAgents("codex, all").all).toBe(true);
  });

  it("falls back to the defaults for an empty list", () => {
    expect(parseOpenDesignEnabledAgents("  , ").ids.has("codex")).toBe(true);
  });

  it("preserves exclusions while discovering new agents automatically", () => {
    const selection = parseOpenDesignEnabledAgents("*, -Hermes, -byok-opencode");
    expect(includesOpenDesignAgent(selection, "hermes")).toBe(false);
    expect(includesOpenDesignAgent(selection, "BYOK-OpenCode")).toBe(false);
    expect(includesOpenDesignAgent(selection, "future-agent")).toBe(true);
    expect(formatOpenDesignAgentSelection(selection)).toBe("*, -hermes, -byok-opencode");
  });

  it("keeps a deliberately empty selection empty", () => {
    const selection = parseOpenDesignEnabledAgents("none");
    expect(selection.all).toBe(false);
    expect(includesOpenDesignAgent(selection, "codex")).toBe(false);
    expect(formatOpenDesignAgentSelection(selection)).toBe("none");
  });
});

import { describe, expect, it } from "vite-plus/test";

import {
  formatOpenDesignAgentSelection,
  includesOpenDesignAgent,
  parseOpenDesignEnabledAgents,
  toggleOpenDesignAutoDiscover,
} from "./openDesignAgents.ts";

describe("toggleOpenDesignAutoDiscover", () => {
  const known = ["amr", "antigravity", "codex", "claude", "hermes", "opencode"];

  it("keeps hidden agents excluded when switching auto-discover on", () => {
    const fixed = parseOpenDesignEnabledAgents("antigravity, codex, amr");
    const discovered = toggleOpenDesignAutoDiscover(fixed, known, true);
    expect(discovered.all).toBe(true);
    expect([...discovered.excluded]).toEqual(["claude", "hermes", "opencode"]);
    for (const id of known) {
      expect(includesOpenDesignAgent(discovered, id)).toBe(includesOpenDesignAgent(fixed, id));
    }
    // Brand-new agents discovered later are included automatically.
    expect(includesOpenDesignAgent(discovered, "gemini")).toBe(true);
    expect(formatOpenDesignAgentSelection(discovered)).toBe("*, -claude, -hermes, -opencode");
  });

  it("preserves visible agents as a fixed list when switching auto-discover off", () => {
    const discovered = parseOpenDesignEnabledAgents("*, -claude, -hermes");
    const fixed = toggleOpenDesignAutoDiscover(discovered, known, false);
    expect(fixed.all).toBe(false);
    expect([...fixed.excluded]).toEqual([]);
    expect([...fixed.ids]).toEqual(["amr", "antigravity", "codex", "opencode"]);
  });
});

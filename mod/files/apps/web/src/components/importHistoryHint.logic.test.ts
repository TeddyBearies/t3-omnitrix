import type { ProviderImportSourceSummary } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { summarizeImportHistory } from "./importHistoryHint.logic";

const source = (overrides: Partial<ProviderImportSourceSummary>) =>
  ({
    displayName: "Codex",
    enabled: true,
    status: "ready",
    newChatCount: 3,
    ...overrides,
  }) as ProviderImportSourceSummary;

describe("summarizeImportHistory", () => {
  it("returns nothing when no agent has new chats", () => {
    expect(summarizeImportHistory([])).toBeNull();
    expect(summarizeImportHistory([source({ newChatCount: 0 })])).toBeNull();
  });

  it("ignores agents that are off or not ready", () => {
    expect(summarizeImportHistory([source({ enabled: false })])).toBeNull();
    expect(summarizeImportHistory([source({ status: "blocked_app_running" })])).toBeNull();
  });

  it("adds up chats and lists each agent once", () => {
    expect(
      summarizeImportHistory([
        source({ displayName: "Codex", newChatCount: 3 }),
        source({ displayName: "Claude", newChatCount: 4 }),
        source({ displayName: "Codex", newChatCount: 1 }),
      ]),
    ).toEqual({ chatCount: 8, agentNames: ["Codex", "Claude"] });
  });
});

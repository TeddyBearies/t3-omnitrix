import type { ProviderImportSourceSummary } from "@t3tools/contracts";

export interface ImportHistoryHint {
  readonly chatCount: number;
  readonly agentNames: ReadonlyArray<string>;
}

/** Counts only agents that are on and have chats T3 has not brought in yet. */
export function summarizeImportHistory(
  sources: ReadonlyArray<ProviderImportSourceSummary>,
): ImportHistoryHint | null {
  const ready = sources.filter(
    (source) => source.enabled && source.status === "ready" && source.newChatCount > 0,
  );
  if (ready.length === 0) return null;
  return {
    chatCount: ready.reduce((sum, source) => sum + source.newChatCount, 0),
    agentNames: [...new Set(ready.map((source) => source.displayName))],
  };
}

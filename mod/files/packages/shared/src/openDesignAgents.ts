export const DEFAULT_OPEN_DESIGN_ENABLED_AGENTS = "antigravity, codex, amr";

export function parseOpenDesignEnabledAgents(raw: string | null | undefined) {
  const tokens = (raw?.trim() || DEFAULT_OPEN_DESIGN_ENABLED_AGENTS)
    .split(/[\s,]+/u)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
  const selection = tokens.length > 0 ? tokens : DEFAULT_OPEN_DESIGN_ENABLED_AGENTS.split(", ");
  return {
    all: selection.includes("*") || selection.includes("all"),
    ids: new Set(
      selection.filter(
        (token) => !token.startsWith("-") && token !== "*" && token !== "all" && token !== "none",
      ),
    ),
    excluded: new Set(
      selection
        .filter((token) => token.startsWith("-") && token.length > 1)
        .map((token) => token.slice(1)),
    ),
  };
}

export function includesOpenDesignAgent(
  selection: ReturnType<typeof parseOpenDesignEnabledAgents>,
  id: string,
): boolean {
  const key = id.toLowerCase();
  return selection.all ? !selection.excluded.has(key) : selection.ids.has(key);
}

export function formatOpenDesignAgentSelection(
  selection: ReturnType<typeof parseOpenDesignEnabledAgents>,
): string {
  if (selection.all) return ["*", ...Array.from(selection.excluded, (id) => "-" + id)].join(", ");
  return [...selection.ids].join(", ") || "none";
}

/**
 * Preserves the exact set of visible/hidden known agents when switching between fixed-list mode
 * and auto-discovery mode so hidden agents never pop back in unexpectedly.
 */
export function toggleOpenDesignAutoDiscover(
  current: ReturnType<typeof parseOpenDesignEnabledAgents>,
  knownAgentIds: ReadonlyArray<string>,
  enableAutoDiscover: boolean,
): ReturnType<typeof parseOpenDesignEnabledAgents> {
  if (enableAutoDiscover) {
    return {
      all: true,
      ids: new Set(current.ids),
      excluded: new Set(
        knownAgentIds
          .map((id) => id.toLowerCase())
          .filter((id) => !includesOpenDesignAgent(current, id)),
      ),
    };
  }
  return {
    all: false,
    ids: new Set(
      knownAgentIds
        .map((id) => id.toLowerCase())
        .filter((id) => includesOpenDesignAgent(current, id)),
    ),
    excluded: new Set<string>(),
  };
}

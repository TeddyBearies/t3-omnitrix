export interface ModelOption {
  id: string;
  value: string | boolean | number;
}

export interface ModelSelection {
  instanceId: string;
  model: string;
  options?: ModelOption[];
}

export type RuntimeMode =
  | "approval-required"
  | "auto-accept-edits"
  | "auto"
  | "full-access";

export type ThreadEnvMode = "local" | "worktree";

export const RUNTIME_MODES: readonly { value: RuntimeMode; label: string }[] = [
  { value: "full-access", label: "Full access" },
  { value: "auto", label: "Auto" },
  { value: "auto-accept-edits", label: "Auto-accept edits" },
  { value: "approval-required", label: "Approval required" },
];

export const DRIVER_NAMES: Record<string, string> = {
  claudeAgent: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
  cursor: "Cursor",
  grok: "Grok",
  opencode: "OpenCode",
  openDesign: "Open Design",
};

const isNoiseOption = (option: ModelOption) =>
  (option.id === "fastMode" && String(option.value) === "false") ||
  (option.id === "serviceTier" && option.value === "default") ||
  (option.id === "speed" && option.value === "standard") ||
  option.id === "mode";

const EFFORT_OPTION_IDS = new Set(["effort", "reasoningEffort", "thought_level"]);

export const canonicalModel = (model: string): string =>
  model.startsWith("claude-") ? model.replace(/(\d)\.(\d)/g, "$1-$2") : model;

export const isInternalModel = (model: string): boolean => /^<.*>$/.test(model);

export const meaningfulOptions = (selection: ModelSelection): ModelOption[] =>
  (selection.options ?? []).filter((o) => !isNoiseOption(o));

export function modelKey(selection: ModelSelection): string {
  const opts = meaningfulOptions(selection)
    .map((o) => `${o.id}=${o.value}`)
    .sort()
    .join(",");
  return `${selection.instanceId}|${canonicalModel(selection.model)}|${opts}`;
}

export function prettyModelName(model: string): string {
  const spaced = model
    .replace(/^claude-/, "")
    .replace(/(\d)-(\d)/g, "$1.$2")
    .replace(/-/g, " ")
    .trim();
  return model.startsWith("claude-")
    ? spaced.replace(/^./, (c) => c.toUpperCase())
    : spaced.replace(/^gpt/i, "GPT");
}

export function modelLabel(
  selection: ModelSelection,
  providerNames: Record<string, string> = {},
): string {
  const opts = meaningfulOptions(selection);
  const effort = opts.find((o) => EFFORT_OPTION_IDS.has(o.id));
  const hasEffort =
    effort !== undefined || /^(claudeAgent|codex)/.test(selection.instanceId);
  const extras = opts
    .filter((o) => !EFFORT_OPTION_IDS.has(o.id))
    .map((o) => {
      if (o.id === "contextWindow") return String(o.value).toUpperCase();
      if (o.id === "fastMode") return "fast";
      return `${o.id} ${o.value}`;
    });
  return [
    providerNames[selection.instanceId] ?? DRIVER_NAMES[selection.instanceId],
    prettyModelName(canonicalModel(selection.model)),
    hasEffort ? String(effort?.value ?? "default") : undefined,
    ...extras,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

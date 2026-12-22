import { msg } from "gt-react";

import { createLocalStore } from "./createLocalStore";
import type { OmnitrixSlotGlyphId } from "./OmnitrixGlyphs";

export type OmnitrixBuiltInActionId =
  | "next-waiting"
  | "quick-chat"
  | "new-thread"
  | "live-threads"
  | "artifacts"
  | "brainstorm"
  | "stop-run"
  | "slash-compact"
  | "slash-plan"
  | "slash-hub"
  | "model-picker"
  | "approvals"
  | "mode-switch"
  | "tools-hub"
  | "command-palette"
  | "usage-quotas"
  | "pull-requests"
  | "settings";

export type OmnitrixWheelActionId =
  | OmnitrixBuiltInActionId
  | `custom-slash:${string}`
  | `custom-branch:${string}`;

export type OmnitrixWheelContextMode = "idle" | "running" | "waiting";
export type OmnitrixWheelPresetId = "default" | "focus" | "reviewer" | "ship-it";

export interface OmnitrixCustomSlashAction {
  readonly id: `custom-slash:${string}`;
  readonly label: string;
  readonly command: string;
  readonly description: string;
  readonly acceptsArgs?: boolean;
}

export interface OmnitrixCustomBranch {
  readonly id: `custom-branch:${string}`;
  readonly label: string;
  readonly description: string;
  readonly glyphId: OmnitrixSlotGlyphId;
  readonly childIds: ReadonlyArray<OmnitrixWheelActionId>;
}

export interface OmnitrixWheelActionDef {
  readonly id: OmnitrixWheelActionId;
  readonly label: string;
  readonly kind: "leaf" | "branch";
  readonly category: "Urgent" | "Action" | "Slash" | "Workspace" | "System";
  readonly description: string;
  readonly glyphId: OmnitrixSlotGlyphId;
  readonly slashCommand?: string | undefined;
  readonly acceptsArgs?: boolean | undefined;
}

export interface OmnitrixWheelLoadout {
  readonly schemaVersion: 2;
  readonly activeIds: ReadonlyArray<OmnitrixWheelActionId>;
  readonly customSlashActions: ReadonlyArray<OmnitrixCustomSlashAction>;
  readonly customBranches: ReadonlyArray<OmnitrixCustomBranch>;
  readonly contextOverrides: Readonly<
    Partial<Record<OmnitrixWheelContextMode, ReadonlyArray<OmnitrixWheelActionId>>>
  >;
}

export const MIN_WHEEL_SLOTS = 4;
export const MAX_WHEEL_SLOTS = 10;

const STORAGE_KEY = "t3.omnitrixWheelLoadout.v1";
const CUSTOM_SLASH_PREFIX = "custom-slash:" as const;
const CUSTOM_BRANCH_PREFIX = "custom-branch:" as const;

export const DEFAULT_OMNITRIX_WHEEL_IDS: ReadonlyArray<OmnitrixBuiltInActionId> = [
  "quick-chat",
  "live-threads",
  "new-thread",
  "slash-hub",
  "model-picker",
  "tools-hub",
];

const LEGACY_DEFAULT_WHEEL_IDS: ReadonlyArray<OmnitrixBuiltInActionId> = [
  "next-waiting",
  "live-threads",
  "new-thread",
  "slash-hub",
  "model-picker",
  "mode-switch",
  "pull-requests",
  "tools-hub",
];

export const OMNITRIX_WHEEL_PRESETS: ReadonlyArray<{
  readonly id: OmnitrixWheelPresetId;
  readonly label: string;
  readonly summary: string;
  readonly activeIds: ReadonlyArray<OmnitrixBuiltInActionId>;
}> = [
  {
    id: "default",
    label: "Omnitrix Core",
    summary:
      "Calm 6-slot dial: Quick Chat (or Approve when waiting), Threads, New Thread, Slash, Models & Tools.",
    activeIds: DEFAULT_OMNITRIX_WHEEL_IDS,
  },
  {
    id: "focus",
    label: "Focus",
    summary: "Minimal 6-slot coding dial: Threads, New Thread, Slash, Model, Quick Chat & Tools.",
    activeIds: [
      "live-threads",
      "new-thread",
      "slash-hub",
      "model-picker",
      "quick-chat",
      "tools-hub",
    ],
  },
  {
    id: "reviewer",
    label: "Reviewer",
    summary: "Triage & review first: Approvals, Next Waiting, PRs, Live Threads, Slash & Tools.",
    activeIds: [
      "approvals",
      "next-waiting",
      "pull-requests",
      "live-threads",
      "slash-hub",
      "tools-hub",
    ],
  },
  {
    id: "ship-it",
    label: "Ship-it",
    summary:
      "Fast execution: Stop Run, Mode, Model, Slash, New Thread, PRs, Quick Chat & Settings.",
    activeIds: [
      "stop-run",
      "mode-switch",
      "model-picker",
      "slash-hub",
      "new-thread",
      "pull-requests",
      "quick-chat",
      "settings",
    ],
  },
];

export const OMNITRIX_BUILT_IN_ACTIONS: ReadonlyArray<OmnitrixWheelActionDef> = [
  {
    id: "next-waiting",
    label: msg("Next waiting"),
    kind: "leaf",
    category: "Urgent",
    description: msg("Jump straight to the next thread that is waiting on you."),
    glyphId: "next-waiting",
  },
  {
    id: "approvals",
    label: msg("Approvals"),
    kind: "branch",
    category: "Urgent",
    description: msg("Open a sub-wheel to approve, deny, or jump to pending requests."),
    glyphId: "approvals",
  },
  {
    id: "stop-run",
    label: msg("Stop run"),
    kind: "leaf",
    category: "Urgent",
    description: msg("Stop the active run immediately and keep the conversation."),
    glyphId: "stop-run",
  },
  {
    id: "live-threads",
    label: msg("Live threads"),
    kind: "branch",
    category: "Action",
    description: msg("Spin into a live ring of running and waiting threads across projects."),
    glyphId: "threads",
  },
  {
    id: "new-thread",
    label: msg("New thread"),
    kind: "branch",
    category: "Action",
    description: msg("Click a project to launch immediately, or hold to choose a model."),
    glyphId: "new-thread",
  },
  {
    id: "slash-hub",
    label: msg("Slash powers"),
    kind: "branch",
    category: "Slash",
    description: msg("Open a nested ring of /compact, /plan, /review, and custom slash commands."),
    glyphId: "slash-power",
  },
  {
    id: "model-picker",
    label: msg("Model"),
    kind: "branch",
    category: "Action",
    description: msg("Switch the current thread model from a ring of favorite models."),
    glyphId: "modelPicker",
  },
  {
    id: "mode-switch",
    label: msg("Mode"),
    kind: "branch",
    category: "Action",
    description: msg("Switch between Chat, Plan, Auto-accept, and Full-access runtime modes."),
    glyphId: "mode",
  },
  {
    id: "pull-requests",
    label: msg("Pull requests"),
    kind: "branch",
    category: "Workspace",
    description: msg("Spin through linked pull requests with quick actions and CI status."),
    glyphId: "pull-requests",
  },
  {
    id: "tools-hub",
    label: msg("Tools"),
    kind: "branch",
    category: "Workspace",
    description: msg("Mode, Clips & Screenshots, Artifacts, PRs, Usage Quotas, and Settings."),
    glyphId: "tools",
  },
  {
    id: "quick-chat",
    label: msg("Quick chat"),
    kind: "leaf",
    category: "Action",
    description: msg("Open a fast side chat without leaving the current thread."),
    glyphId: "quick-chat",
  },
  {
    id: "artifacts",
    label: msg("Artifacts"),
    kind: "leaf",
    category: "Workspace",
    description: msg("Open the artifacts explorer for this workspace."),
    glyphId: "artifactsExplorer",
  },
  {
    id: "brainstorm",
    label: msg("Brainstorm"),
    kind: "leaf",
    category: "Workspace",
    description: msg("Open the MagicPath Brainstorm canvas beside the active thread."),
    glyphId: "brainstorm",
  },
  {
    id: "slash-compact",
    label: msg("/compact"),
    kind: "leaf",
    category: "Slash",
    description: msg("Compact the conversation context to free up room in the window."),
    glyphId: "slash-power",
    slashCommand: "/compact",
  },
  {
    id: "slash-plan",
    label: msg("/plan"),
    kind: "leaf",
    category: "Slash",
    description: msg("Switch the agent into planning mode before it edits files."),
    glyphId: "slash-power",
    slashCommand: "/plan",
  },
  {
    id: "command-palette",
    label: msg("Command palette"),
    kind: "leaf",
    category: "Action",
    description: msg("Search commands, files, and threads from one place."),
    glyphId: "command-palette",
  },
  {
    id: "usage-quotas",
    label: msg("Usage quotas"),
    kind: "leaf",
    category: "Workspace",
    description: msg("Check pooled usage and the quota left for this environment."),
    glyphId: "pooledUsage",
  },
  {
    id: "settings",
    label: msg("Settings"),
    kind: "leaf",
    category: "System",
    description: msg("Open Omnitrix settings for this workspace."),
    glyphId: "settings",
  },
];

const BUILT_IN_ACTIONS_BY_ID: ReadonlyMap<OmnitrixBuiltInActionId, OmnitrixWheelActionDef> =
  new Map(
    OMNITRIX_BUILT_IN_ACTIONS.map((action) => [action.id as OmnitrixBuiltInActionId, action]),
  );

const DEFAULT_LOADOUT: OmnitrixWheelLoadout = {
  schemaVersion: 2,
  activeIds: DEFAULT_OMNITRIX_WHEEL_IDS,
  customSlashActions: [],
  customBranches: [],
  contextOverrides: {},
};

function isBuiltInActionId(value: unknown): value is OmnitrixBuiltInActionId {
  return typeof value === "string" && BUILT_IN_ACTIONS_BY_ID.has(value as OmnitrixBuiltInActionId);
}

function normalizeCommand(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const command = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return command.slice(1).trim() ? command : "";
}

function slugifyText(value: string): string {
  const slug = value
    .replace(/^\/+/u, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slug || "action";
}

function normalizeCustomAction(value: unknown): OmnitrixCustomSlashAction | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<OmnitrixCustomSlashAction>;
  if (
    typeof candidate.id !== "string" ||
    !candidate.id.startsWith(CUSTOM_SLASH_PREFIX) ||
    candidate.id.length === CUSTOM_SLASH_PREFIX.length
  ) {
    return null;
  }
  const label = typeof candidate.label === "string" ? candidate.label.trim() : "";
  const command = normalizeCommand(typeof candidate.command === "string" ? candidate.command : "");
  if (!label || !command) return null;
  const description =
    typeof candidate.description === "string" && candidate.description.trim()
      ? candidate.description.trim()
      : msg("Run this slash command from the Omnitrix wheel.");
  return {
    id: candidate.id as `custom-slash:${string}`,
    label,
    command,
    description,
    ...(candidate.acceptsArgs ? { acceptsArgs: true } : {}),
  };
}

function normalizeCustomBranch(
  value: unknown,
  knownLeafIds: ReadonlySet<OmnitrixWheelActionId>,
): OmnitrixCustomBranch | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<OmnitrixCustomBranch>;
  if (
    typeof candidate.id !== "string" ||
    !candidate.id.startsWith(CUSTOM_BRANCH_PREFIX) ||
    candidate.id.length === CUSTOM_BRANCH_PREFIX.length
  ) {
    return null;
  }
  const label = typeof candidate.label === "string" ? candidate.label.trim() : "";
  if (!label) return null;
  const childIds: OmnitrixWheelActionId[] = [];
  if (Array.isArray(candidate.childIds)) {
    for (const childId of candidate.childIds) {
      if (
        typeof childId === "string" &&
        !childId.startsWith(CUSTOM_BRANCH_PREFIX) &&
        (isBuiltInActionId(childId) || knownLeafIds.has(childId as OmnitrixWheelActionId)) &&
        !childIds.includes(childId as OmnitrixWheelActionId)
      ) {
        childIds.push(childId as OmnitrixWheelActionId);
      }
    }
  }
  if (childIds.length === 0) return null;
  const description =
    typeof candidate.description === "string" && candidate.description.trim()
      ? candidate.description.trim()
      : msg("Custom sub-wheel with pinned actions.");
  const glyphId: OmnitrixSlotGlyphId =
    typeof candidate.glyphId === "string" ? (candidate.glyphId as OmnitrixSlotGlyphId) : "tools";
  return {
    id: candidate.id as `custom-branch:${string}`,
    label,
    description,
    glyphId,
    childIds: childIds.slice(0, MAX_WHEEL_SLOTS),
  };
}

function fillActiveIds(
  ids: ReadonlyArray<OmnitrixWheelActionId>,
  knownCustomIds: ReadonlySet<OmnitrixWheelActionId>,
): Array<OmnitrixWheelActionId> {
  const known = ids
    .filter((id) => isBuiltInActionId(id) || knownCustomIds.has(id))
    .slice(0, MAX_WHEEL_SLOTS);
  if (known.length === 0) return [...DEFAULT_OMNITRIX_WHEEL_IDS];
  for (const defaultId of DEFAULT_OMNITRIX_WHEEL_IDS) {
    if (known.length >= MIN_WHEEL_SLOTS) break;
    if (!known.includes(defaultId)) known.push(defaultId);
  }
  return known;
}

function normalizeIdList(
  raw: unknown,
  knownCustomIds: ReadonlySet<OmnitrixWheelActionId>,
): Array<OmnitrixWheelActionId> {
  const out: Array<OmnitrixWheelActionId> = [];
  if (!Array.isArray(raw)) return out;
  for (const entry of raw) {
    if (typeof entry !== "string" || out.includes(entry as OmnitrixWheelActionId)) continue;
    if (!isBuiltInActionId(entry) && !knownCustomIds.has(entry as OmnitrixWheelActionId)) continue;
    out.push(entry as OmnitrixWheelActionId);
  }
  return out;
}

function normalizeLoadout(value: unknown): OmnitrixWheelLoadout {
  if (!value || typeof value !== "object") return DEFAULT_LOADOUT;
  const parsed = value as Partial<OmnitrixWheelLoadout> & { schemaVersion?: number };

  const customSlashActions: Array<OmnitrixCustomSlashAction> = [];
  if (Array.isArray(parsed.customSlashActions)) {
    for (const entry of parsed.customSlashActions) {
      const action = normalizeCustomAction(entry);
      if (action && !customSlashActions.some((existing) => existing.id === action.id)) {
        customSlashActions.push(action);
      }
    }
  }
  const slashIds = new Set<OmnitrixWheelActionId>(customSlashActions.map((a) => a.id));

  const customBranches: Array<OmnitrixCustomBranch> = [];
  if (Array.isArray(parsed.customBranches)) {
    for (const entry of parsed.customBranches) {
      const branch = normalizeCustomBranch(entry, slashIds);
      if (branch && !customBranches.some((existing) => existing.id === branch.id)) {
        customBranches.push(branch);
      }
    }
  }

  const allCustomIds = new Set<OmnitrixWheelActionId>([
    ...slashIds,
    ...customBranches.map((b) => b.id),
  ]);

  const rawActiveIds = normalizeIdList(parsed.activeIds, allCustomIds);
  const isUntouchedLegacyDefault =
    rawActiveIds.length === LEGACY_DEFAULT_WHEEL_IDS.length &&
    rawActiveIds.every((id, idx) => id === LEGACY_DEFAULT_WHEEL_IDS[idx]) &&
    customSlashActions.length === 0 &&
    customBranches.length === 0;
  const activeIds = fillActiveIds(
    isUntouchedLegacyDefault ? DEFAULT_OMNITRIX_WHEEL_IDS : rawActiveIds,
    allCustomIds,
  );

  const contextOverrides: Partial<
    Record<OmnitrixWheelContextMode, ReadonlyArray<OmnitrixWheelActionId>>
  > = {};
  if (parsed.contextOverrides && typeof parsed.contextOverrides === "object") {
    for (const ctx of ["idle", "running", "waiting"] as const) {
      const candidate = (parsed.contextOverrides as Record<string, unknown>)[ctx];
      const cleaned = normalizeIdList(candidate, allCustomIds);
      if (cleaned.length >= MIN_WHEEL_SLOTS) {
        contextOverrides[ctx] = cleaned.slice(0, MAX_WHEEL_SLOTS);
      }
    }
  }

  return {
    schemaVersion: 2,
    activeIds,
    customSlashActions,
    customBranches,
    contextOverrides,
  };
}

const wheelStore = createLocalStore<OmnitrixWheelLoadout>({
  storageKey: STORAGE_KEY,
  fallback: DEFAULT_LOADOUT,
  normalize: normalizeLoadout,
});

function definitionForId(
  id: OmnitrixWheelActionId,
  loadout: OmnitrixWheelLoadout,
): OmnitrixWheelActionDef | null {
  if (isBuiltInActionId(id)) return BUILT_IN_ACTIONS_BY_ID.get(id) ?? null;
  if (id.startsWith(CUSTOM_SLASH_PREFIX)) {
    const custom = loadout.customSlashActions.find((action) => action.id === id);
    if (!custom) return null;
    return {
      id: custom.id,
      label: custom.label,
      kind: "leaf",
      category: "Slash",
      description: custom.description,
      glyphId: "slash-power",
      slashCommand: custom.command,
      ...(custom.acceptsArgs ? { acceptsArgs: true } : {}),
    };
  }
  if (id.startsWith(CUSTOM_BRANCH_PREFIX)) {
    const branch = loadout.customBranches.find((b) => b.id === id);
    if (!branch) return null;
    return {
      id: branch.id,
      label: branch.label,
      kind: "branch",
      category: "Workspace",
      description: branch.description,
      glyphId: branch.glyphId,
    };
  }
  return null;
}

export function getOmnitrixWheelActionById(
  id: OmnitrixWheelActionId,
  loadout: OmnitrixWheelLoadout,
): OmnitrixWheelActionDef | null {
  return definitionForId(id, loadout);
}

export function getOmnitrixWheelActions(
  loadout: OmnitrixWheelLoadout,
): ReadonlyArray<OmnitrixWheelActionDef> {
  const ids = loadout.activeIds.length > 0 ? loadout.activeIds : DEFAULT_OMNITRIX_WHEEL_IDS;
  const actions: Array<OmnitrixWheelActionDef> = [];
  for (const id of ids) {
    const definition = definitionForId(id, loadout);
    if (definition) actions.push(definition);
  }
  if (actions.length > 0) return actions;
  return DEFAULT_OMNITRIX_WHEEL_IDS.map((id) => BUILT_IN_ACTIONS_BY_ID.get(id)).filter(
    (action): action is OmnitrixWheelActionDef => action !== undefined,
  );
}

/**
 * Context-reshaped ring: honors per-context loadout overrides when configured,
 * and surfaces `approvals` / `stop-run` near the top when urgent events are live.
 */
export function getOmnitrixWheelActionsForContext(
  loadout: OmnitrixWheelLoadout,
  context: {
    readonly waitingCount: number;
    readonly activeThreadRunning: boolean;
    readonly hasPendingApproval?: boolean;
  },
): ReadonlyArray<OmnitrixWheelActionDef> {
  const ctxKey: OmnitrixWheelContextMode =
    context.waitingCount > 0 ? "waiting" : context.activeThreadRunning ? "running" : "idle";
  const overrideIds = loadout.contextOverrides?.[ctxKey];
  const baseIds =
    overrideIds && overrideIds.length >= MIN_WHEEL_SLOTS ? overrideIds : loadout.activeIds;

  const actions: OmnitrixWheelActionDef[] = [];
  for (const id of baseIds) {
    const def = definitionForId(id, loadout);
    if (def) actions.push(def);
  }
  if (actions.length === 0) return getOmnitrixWheelActions(loadout);

  const hasExplicitOverride = Boolean(overrideIds && overrideIds.length >= MIN_WHEEL_SLOTS);
  const canSwapSmartSlotZero = !hasExplicitOverride && actions[0]?.id === "quick-chat";

  // Dynamically promote Approvals at slot 0 when an approval or question is waiting.
  if (context.hasPendingApproval && !actions.some((a) => a.id === "approvals")) {
    const approvalsDef = BUILT_IN_ACTIONS_BY_ID.get("approvals");
    if (approvalsDef) {
      if (canSwapSmartSlotZero) actions[0] = approvalsDef;
      else if (actions.length < MAX_WHEEL_SLOTS) actions.unshift(approvalsDef);
    }
  } else if (
    context.activeThreadRunning &&
    !context.hasPendingApproval &&
    !actions.some((a) => a.id === "stop-run")
  ) {
    // Dynamically promote Stop Run at slot 0 when active thread is running and nothing waits.
    const stopDef = BUILT_IN_ACTIONS_BY_ID.get("stop-run");
    if (stopDef) {
      if (canSwapSmartSlotZero) actions[0] = stopDef;
      else if (actions.length < MAX_WHEEL_SLOTS) actions.unshift(stopDef);
    }
  }

  return actions;
}

export function resolveSmartDefaultSlotIndex(
  slots: ReadonlyArray<OmnitrixWheelActionDef>,
  context: {
    readonly waitingCount: number;
    readonly activeThreadRunning: boolean;
    readonly hasPendingApproval?: boolean;
    readonly lastSelectedId?: OmnitrixWheelActionId | null;
  },
): number {
  const findSlot = (id: OmnitrixWheelActionId): number => slots.findIndex((slot) => slot.id === id);
  if (context.hasPendingApproval) {
    const approvalIdx = findSlot("approvals");
    if (approvalIdx >= 0) return approvalIdx;
  }
  if (context.waitingCount > 0) {
    const waitingIndex = findSlot("next-waiting");
    if (waitingIndex >= 0) return waitingIndex;
  }
  if (context.activeThreadRunning) {
    const stopIndex = findSlot("stop-run");
    if (stopIndex >= 0) return stopIndex;
  }
  if (context.lastSelectedId) {
    const lastIndex = findSlot(context.lastSelectedId);
    if (lastIndex >= 0) return lastIndex;
  }
  return 0;
}

export function readOmnitrixWheelLoadout(): OmnitrixWheelLoadout {
  return wheelStore.read();
}

export function useOmnitrixWheelLoadout(): OmnitrixWheelLoadout {
  return wheelStore.useStore();
}

export function toggleWheelActionId(id: OmnitrixWheelActionId): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  if (current.activeIds.includes(id)) {
    if (current.activeIds.length <= MIN_WHEEL_SLOTS) return current;
    return wheelStore.commit({
      ...current,
      activeIds: current.activeIds.filter((activeId) => activeId !== id),
    });
  }
  if (current.activeIds.length >= MAX_WHEEL_SLOTS) return current;
  if (
    id.startsWith(CUSTOM_SLASH_PREFIX) &&
    !current.customSlashActions.some((action) => action.id === id)
  ) {
    return current;
  }
  if (
    id.startsWith(CUSTOM_BRANCH_PREFIX) &&
    !current.customBranches.some((branch) => branch.id === id)
  ) {
    return current;
  }
  return wheelStore.commit({ ...current, activeIds: [...current.activeIds, id] });
}

export function moveWheelActionId(
  id: OmnitrixWheelActionId,
  direction: "up" | "down",
): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  const index = current.activeIds.indexOf(id);
  if (index < 0) return current;
  const target = direction === "up" ? index - 1 : index + 1;
  const moving = current.activeIds[index];
  const displaced = current.activeIds[target];
  if (!moving || !displaced) return current;
  const activeIds = current.activeIds.map((activeId, at) => {
    if (at === index) return displaced;
    if (at === target) return moving;
    return activeId;
  });
  return wheelStore.commit({ ...current, activeIds });
}

export function reorderWheelActiveIds(
  nextIds: ReadonlyArray<OmnitrixWheelActionId>,
): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  return wheelStore.commit({ ...current, activeIds: nextIds });
}

export function applyOmnitrixWheelPreset(presetId: OmnitrixWheelPresetId): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  const preset = OMNITRIX_WHEEL_PRESETS.find((p) => p.id === presetId);
  if (!preset) return current;
  return wheelStore.commit({
    ...current,
    activeIds: [...preset.activeIds],
  });
}

export function setContextWheelLoadout(
  context: OmnitrixWheelContextMode,
  ids: ReadonlyArray<OmnitrixWheelActionId> | null,
): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  const nextOverrides = { ...current.contextOverrides };
  if (ids === null || ids.length < MIN_WHEEL_SLOTS) {
    delete nextOverrides[context];
  } else {
    nextOverrides[context] = ids.slice(0, MAX_WHEEL_SLOTS);
  }
  return wheelStore.commit({ ...current, contextOverrides: nextOverrides });
}

export function addCustomSlashAction(input: {
  readonly label: string;
  readonly command: string;
  readonly description?: string;
  readonly acceptsArgs?: boolean;
}): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  const label = input.label.trim();
  const command = normalizeCommand(input.command);
  if (!label || !command) return current;
  if (
    current.customSlashActions.some(
      (action) => action.command.toLowerCase() === command.toLowerCase(),
    )
  ) {
    return current;
  }
  const baseId = `${CUSTOM_SLASH_PREFIX}${slugifyText(command)}`;
  let id = baseId;
  let suffix = 2;
  while (current.customSlashActions.some((action) => action.id === id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const description =
    input.description?.trim() || msg("Run this slash command from the Omnitrix wheel.");
  const action: OmnitrixCustomSlashAction = {
    id: id as `custom-slash:${string}`,
    label,
    command,
    description,
    ...(input.acceptsArgs ? { acceptsArgs: true } : {}),
  };
  const activeIds: ReadonlyArray<OmnitrixWheelActionId> =
    current.activeIds.length < MAX_WHEEL_SLOTS
      ? [...current.activeIds, action.id]
      : current.activeIds;
  return wheelStore.commit({
    ...current,
    activeIds,
    customSlashActions: [...current.customSlashActions, action],
  });
}

export function removeCustomSlashAction(id: `custom-slash:${string}`): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  if (!current.customSlashActions.some((action) => action.id === id)) return current;
  const customSlashActions = current.customSlashActions.filter((action) => action.id !== id);
  const customBranches = current.customBranches
    .map((b) => ({ ...b, childIds: b.childIds.filter((c) => c !== id) }))
    .filter((b) => b.childIds.length > 0);
  return wheelStore.commit({
    ...current,
    activeIds: current.activeIds.filter((activeId) => activeId !== id),
    customSlashActions,
    customBranches,
  });
}

export function addCustomBranch(input: {
  readonly label: string;
  readonly description?: string;
  readonly glyphId?: OmnitrixSlotGlyphId;
  readonly childIds: ReadonlyArray<OmnitrixWheelActionId>;
}): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  const label = input.label.trim();
  if (!label || input.childIds.length === 0) return current;
  const baseId = `${CUSTOM_BRANCH_PREFIX}${slugifyText(label)}`;
  let id = baseId;
  let suffix = 2;
  while (current.customBranches.some((b) => b.id === id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const branch: OmnitrixCustomBranch = {
    id: id as `custom-branch:${string}`,
    label,
    description: input.description?.trim() || msg("Custom sub-wheel with pinned actions."),
    glyphId: input.glyphId ?? "tools",
    childIds: input.childIds.slice(0, MAX_WHEEL_SLOTS),
  };
  const activeIds =
    current.activeIds.length < MAX_WHEEL_SLOTS
      ? [...current.activeIds, branch.id]
      : current.activeIds;
  return wheelStore.commit({
    ...current,
    activeIds,
    customBranches: [...current.customBranches, branch],
  });
}

export function removeCustomBranch(id: `custom-branch:${string}`): OmnitrixWheelLoadout {
  const current = wheelStore.read();
  if (!current.customBranches.some((b) => b.id === id)) return current;
  return wheelStore.commit({
    ...current,
    activeIds: current.activeIds.filter((activeId) => activeId !== id),
    customBranches: current.customBranches.filter((b) => b.id !== id),
  });
}

export function exportOmnitrixWheelLoadoutJson(): string {
  return JSON.stringify(wheelStore.read(), null, 2);
}

export function importOmnitrixWheelLoadoutJson(
  rawJson: string,
):
  | { readonly ok: true; readonly loadout: OmnitrixWheelLoadout }
  | { readonly ok: false; readonly error: string } {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "JSON must be an object." };
    }
    const loadout = wheelStore.commit(parsed as OmnitrixWheelLoadout);
    return { ok: true, loadout };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid JSON",
    };
  }
}

export function resetOmnitrixWheelLoadout(): OmnitrixWheelLoadout {
  return wheelStore.commit(DEFAULT_LOADOUT);
}

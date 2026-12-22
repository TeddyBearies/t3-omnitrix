import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { lockPromptTokens, restorePromptTokens } from "@t3tools/shared/enhancePromptTokens";
import { useSyncExternalStore } from "react";

import {
  composerTargetKey,
  readComposerDraftPrompt,
  useComposerDraftStore,
  type DraftId,
} from "./composerDraftStore";
import {
  readEnhancePromptSettings,
  resolveEffectiveEnhanceConfig,
  type EnhancePromptCreativity,
  type EnhancePromptRefinement,
  type EnhancePromptStyle,
} from "./enhancePromptSettings";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { serverEnvironment } from "./state/server";

export type PromptEnhancerDraftTarget = ScopedThreadRef | DraftId;

export interface PromptEnhancerSnippetPayload {
  readonly kind: string;
  readonly label: string;
  readonly excerpt: string;
}

export interface PromptEnhancerContextPayload {
  readonly threadTitle?: string | undefined;
  readonly projectName?: string | undefined;
  readonly provider?: string | undefined;
  readonly targetModel?: string | undefined;
  readonly runtimeMode?: string | undefined;
  readonly activeOptions?: ReadonlyArray<string> | undefined;
  readonly attachedFiles?: ReadonlyArray<string> | undefined;
  readonly availableSkills?: ReadonlyArray<string> | undefined;
  readonly composerSnippets?: ReadonlyArray<PromptEnhancerSnippetPayload> | undefined;
  readonly chipOnly?: boolean | undefined;
  readonly recentMessages?:
    | ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string }>
    | undefined;
}

export interface PromptEnhancerSelectionSpan {
  readonly start: number;
  readonly end: number;
  readonly selectedOriginal: string;
}

export interface PromptEnhancerVersion {
  readonly text: string;
  readonly model?: string | undefined;
  readonly providerLabel?: string | undefined;
  readonly creativity?: EnhancePromptCreativity | undefined;
  readonly style?: EnhancePromptStyle | undefined;
  readonly presetName?: string | null | undefined;
  readonly refinement?: EnhancePromptRefinement | undefined;
  readonly fallbackUsed?: boolean | undefined;
  readonly skippedReasons?: ReadonlyArray<string> | undefined;
  readonly draftShape?: string | undefined;
  readonly clarifications?: ReadonlyArray<string> | undefined;
  readonly notes?: string | undefined;
  readonly warnings?: ReadonlyArray<string> | undefined;
  readonly appliedAt: number;
}

export interface PromptEnhancerThreadEntry {
  readonly targetKey: string;
  readonly status: "idle" | "running" | "review" | "conflict" | "error";
  readonly runId: number;
  readonly startedAt?: number | undefined;
  readonly threadTitle?: string | undefined;
  readonly originalPrompt: string;
  readonly requestBasePrompt: string;
  readonly selection?: PromptEnhancerSelectionSpan | undefined;
  readonly history: ReadonlyArray<PromptEnhancerVersion>;
  readonly historyIndex: number;
  readonly pendingConflict?: PromptEnhancerVersion | undefined;
  readonly errorMessage?: string | undefined;
  readonly contextBadges: ReadonlyArray<string>;
}

export interface StartPromptEnhancementInput {
  readonly environmentId: EnvironmentId;
  readonly target: PromptEnhancerDraftTarget;
  readonly projectId?: ProjectId | null | undefined;
  readonly currentPrompt: string;
  readonly selection?: { readonly start: number; readonly end: number } | undefined;
  readonly override?: {
    readonly creativity?: EnhancePromptCreativity | undefined;
    readonly style?: EnhancePromptStyle | undefined;
    readonly presetId?: string | null | undefined;
    readonly refinement?: EnhancePromptRefinement | undefined;
  };
  readonly context?: PromptEnhancerContextPayload | undefined;
  readonly contextBadges?: ReadonlyArray<string> | undefined;
  readonly onBackgroundComplete?: (entry: PromptEnhancerThreadEntry) => void;
  readonly onError?: (detail: string, wasBackground: boolean) => void;
}

export interface EnhanceRpcResponse {
  readonly text: string;
  readonly model: string;
  readonly providerLabel?: string | undefined;
  readonly fallbackUsed?: boolean | undefined;
  readonly skippedReasons?: ReadonlyArray<string> | undefined;
  readonly draftShape?: string | undefined;
  readonly clarifications?: ReadonlyArray<string> | undefined;
  readonly notes?: string | undefined;
  readonly warnings?: ReadonlyArray<string> | undefined;
}

export interface PromptEnhancerStoreRuntime {
  readonly executeRpc: (
    environmentId: EnvironmentId,
    input: Parameters<typeof serverEnvironment.enhancePrompt.run>[1]["input"],
    signal: AbortSignal,
  ) => Promise<EnhanceRpcResponse>;
  readonly readDraft: (target: PromptEnhancerDraftTarget) => string;
  readonly writeDraft: (target: PromptEnhancerDraftTarget, prompt: string) => void;
}

const SESSION_STORAGE_KEY = "t3.promptEnhancerReviews.v1";
const MAX_PERSISTED_ENTRIES = 20;

const defaultRuntime: PromptEnhancerStoreRuntime = {
  executeRpc: async (environmentId, input, signal) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.enhancePrompt,
      { environmentId, input },
      { reportFailure: false, signal },
    );
    if (isAtomCommandInterrupted(result) || signal.aborted) {
      throw new DOMException("Enhancement cancelled", "AbortError");
    }
    if (result._tag !== "Success") {
      throw squashAtomCommandFailure(result);
    }
    return result.value;
  },
  readDraft: (target) => readComposerDraftPrompt(target) ?? "",
  writeDraft: (target, prompt) => {
    useComposerDraftStore.getState().setPrompt(target, prompt);
  },
};

let runtime: PromptEnhancerStoreRuntime = defaultRuntime;

/** For unit testing only. */
export function setPromptEnhancerStoreRuntimeForTesting(
  custom: Partial<PromptEnhancerStoreRuntime> | null,
): void {
  runtime = custom ? { ...defaultRuntime, ...custom } : defaultRuntime;
}

const entries = new Map<string, PromptEnhancerThreadEntry>();
const activeControllers = new Map<string, AbortController>();
const activeTargets = new Map<string, PromptEnhancerDraftTarget>();
const activeViewers = new Map<
  string,
  {
    readonly applyPrompt: (nextPrompt: string, expectedText?: string) => boolean;
    readonly readPrompt: () => string;
  }
>();
const listeners = new Set<() => void>();
let snapshotCache: ReadonlyMap<string, PromptEnhancerThreadEntry> = new Map();
let runCounter = 0;

function loadPersistedReviews(): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as ReadonlyArray<PromptEnhancerThreadEntry>;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (
        item &&
        typeof item.targetKey === "string" &&
        (item.status === "review" || item.status === "conflict")
      ) {
        entries.set(item.targetKey, item);
      }
    }
    snapshotCache = new Map(entries);
  } catch {
    // ignore storage errors
  }
}

function persistReviews(): void {
  if (typeof window === "undefined") return;
  try {
    const persistable = [...entries.values()]
      .filter((entry) => entry.status === "review" || entry.status === "conflict")
      .slice(-MAX_PERSISTED_ENTRIES);
    if (persistable.length === 0) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(persistable));
    }
  } catch {
    // ignore quota errors
  }
}

loadPersistedReviews();

function emitChange(): void {
  snapshotCache = new Map(entries);
  persistReviews();
  for (const listener of listeners) listener();
}

function writePromptForTarget(
  targetKey: string,
  target: PromptEnhancerDraftTarget | undefined,
  nextPrompt: string,
  expectedText?: string,
): void {
  const viewer = activeViewers.get(targetKey);
  if (viewer) {
    if (viewer.applyPrompt(nextPrompt, expectedText)) {
      return;
    }
  }
  const resolvedTarget = target ?? activeTargets.get(targetKey);
  if (resolvedTarget !== undefined) {
    runtime.writeDraft(resolvedTarget, nextPrompt);
  }
}

function readPromptForTarget(
  targetKey: string,
  target: PromptEnhancerDraftTarget | undefined,
): string {
  const viewer = activeViewers.get(targetKey);
  if (viewer) return viewer.readPrompt();
  const resolvedTarget = target ?? activeTargets.get(targetKey);
  return resolvedTarget !== undefined ? runtime.readDraft(resolvedTarget) : "";
}

/**
 * Registers the currently mounted composer for `targetKey` so live updates sync straight
 * into the Tiptap editor. Unmounting ONLY detaches the viewer — in-flight requests KEEP
 * RUNNING in the background and persist straight into `composerDraftStore` on completion.
 */
export function registerPromptEnhancerViewer(
  targetKey: string,
  target: PromptEnhancerDraftTarget,
  viewer: {
    readonly applyPrompt: (nextPrompt: string, expectedText?: string) => boolean;
    readonly readPrompt: () => string;
  },
): () => void {
  activeTargets.set(targetKey, target);
  activeViewers.set(targetKey, viewer);
  return () => {
    if (activeViewers.get(targetKey) === viewer) {
      activeViewers.delete(targetKey);
    }
  };
}

export function getPromptEnhancerEntry(targetKey: string): PromptEnhancerThreadEntry | undefined {
  return entries.get(targetKey);
}

export function getRunningPromptEnhancementCount(): number {
  let count = 0;
  for (const entry of entries.values()) {
    if (entry.status === "running") count += 1;
  }
  return count;
}

export function clearPromptEnhancerStoreForTesting(): void {
  for (const controller of activeControllers.values()) {
    controller.abort();
  }
  activeControllers.clear();
  activeTargets.clear();
  activeViewers.clear();
  entries.clear();
  runCounter = 0;
  emitChange();
}

/** Explicitly cancels an in-flight enhancement (ONLY invoked by user Stop action, never on unmount). */
export function cancelPromptEnhancement(targetKey: string): void {
  const controller = activeControllers.get(targetKey);
  if (controller) {
    activeControllers.delete(targetKey);
    controller.abort();
  }
  const current = entries.get(targetKey);
  if (!current || current.status !== "running") return;

  if (current.history.length > 1) {
    entries.set(targetKey, {
      ...current,
      status: "review",
      runId: current.runId + 1,
      errorMessage: undefined,
    });
  } else {
    entries.delete(targetKey);
  }
  emitChange();
}

export function acceptPromptEnhancement(targetKey: string): void {
  const current = entries.get(targetKey);
  if (!current || current.status === "running") return;
  entries.delete(targetKey);
  emitChange();
}

export function dismissPromptEnhancementConflict(targetKey: string): void {
  const current = entries.get(targetKey);
  if (!current) return;
  if (current.history.length > 1) {
    entries.set(targetKey, {
      ...current,
      status: "review",
      pendingConflict: undefined,
      errorMessage: undefined,
    });
  } else {
    entries.delete(targetKey);
  }
  emitChange();
}

export function applyPendingConflictEnhancement(targetKey: string): void {
  const current = entries.get(targetKey);
  if (!current || !current.pendingConflict) return;
  const nextVersion = current.pendingConflict;
  const nextHistory = [...current.history.slice(0, current.historyIndex + 1), nextVersion];
  writePromptForTarget(targetKey, activeTargets.get(targetKey), nextVersion.text);
  entries.set(targetKey, {
    ...current,
    status: "review",
    requestBasePrompt: nextVersion.text,
    history: nextHistory,
    historyIndex: nextHistory.length - 1,
    pendingConflict: undefined,
    errorMessage: undefined,
  });
  emitChange();
}

export function revertPromptEnhancement(targetKey: string): boolean {
  const current = entries.get(targetKey);
  if (!current) return false;
  writePromptForTarget(targetKey, activeTargets.get(targetKey), current.originalPrompt);
  entries.delete(targetKey);
  emitChange();
  return true;
}

export function stepPromptEnhancementHistory(targetKey: string, direction: -1 | 1): boolean {
  const current = entries.get(targetKey);
  if (!current || current.history.length < 2) return false;
  const nextIndex = current.historyIndex + direction;
  if (nextIndex < 0 || nextIndex >= current.history.length) return false;
  const version = current.history[nextIndex]!;
  writePromptForTarget(targetKey, activeTargets.get(targetKey), version.text);
  entries.set(targetKey, {
    ...current,
    status: "review",
    historyIndex: nextIndex,
    requestBasePrompt: version.text,
  });
  emitChange();
  return true;
}

export function startPromptEnhancement(input: StartPromptEnhancementInput): Promise<void> {
  const targetKey = composerTargetKey(input.target);
  activeTargets.set(targetKey, input.target);

  // If already running for this exact thread, abort only when explicitly replaced.
  const prevController = activeControllers.get(targetKey);
  if (prevController) {
    prevController.abort();
    activeControllers.delete(targetKey);
  }

  const settings = readEnhancePromptSettings();
  const effective = resolveEffectiveEnhanceConfig(settings, input.override);
  const effectiveCreativity: EnhancePromptCreativity =
    input.override?.refinement === "low-polish" ? "low" : effective.creativity;
  const effectiveStyle: EnhancePromptStyle =
    input.override?.refinement === "shorter"
      ? "concise"
      : input.override?.refinement === "technical"
        ? "technical"
        : input.override?.refinement === "design"
          ? "design"
          : effective.style;

  const fullPrompt = input.currentPrompt;
  const hasSelection =
    input.selection !== undefined &&
    input.selection.start >= 0 &&
    input.selection.end > input.selection.start &&
    input.selection.end <= fullPrompt.length;

  const selectionSpan: PromptEnhancerSelectionSpan | undefined = hasSelection
    ? {
        start: input.selection!.start,
        end: input.selection!.end,
        selectedOriginal: fullPrompt.slice(input.selection!.start, input.selection!.end),
      }
    : undefined;

  const sourceSlice = selectionSpan ? selectionSpan.selectedOriginal : fullPrompt;
  const locked = lockPromptTokens(sourceSlice, {
    lockCodeBlocks: effectiveCreativity !== "high",
  });

  const existing = entries.get(targetKey);
  const preserveChain =
    existing !== undefined &&
    (existing.status === "review" || existing.status === "conflict") &&
    existing.history.length > 0;
  const originalPrompt = preserveChain ? existing.originalPrompt : fullPrompt;
  const baseHistory: ReadonlyArray<PromptEnhancerVersion> = preserveChain
    ? existing.history.slice(0, existing.historyIndex + 1)
    : [{ text: fullPrompt, appliedAt: Date.now() }];

  runCounter += 1;
  const runId = runCounter;
  const controller = new AbortController();
  activeControllers.set(targetKey, controller);

  entries.set(targetKey, {
    targetKey,
    status: "running",
    runId,
    startedAt: Date.now(),
    threadTitle: input.context?.threadTitle,
    originalPrompt,
    requestBasePrompt: fullPrompt,
    selection: selectionSpan,
    history: baseHistory,
    historyIndex: baseHistory.length - 1,
    pendingConflict: undefined,
    errorMessage: undefined,
    contextBadges: input.contextBadges ?? [],
  });
  emitChange();

  const selectionContext = selectionSpan
    ? {
        ...(selectionSpan.start > 0
          ? {
              surroundingBefore: fullPrompt.slice(
                Math.max(0, selectionSpan.start - 1000),
                selectionSpan.start,
              ),
            }
          : {}),
        ...(selectionSpan.end < fullPrompt.length
          ? {
              surroundingAfter: fullPrompt.slice(
                selectionSpan.end,
                Math.min(fullPrompt.length, selectionSpan.end + 1000),
              ),
            }
          : {}),
      }
    : undefined;

  const rpcPayload: Parameters<typeof serverEnvironment.enhancePrompt.run>[1]["input"] = {
    prompt: locked.maskedText,
    creativity: effectiveCreativity,
    style: effectiveStyle,
    allowFallback: settings.allowFallback,
    includeWorkspaceContext: settings.includeWorkspaceContext,
    includeClarifications: settings.includeClarifications,
    ...(effective.customInstructions ? { customInstructions: effective.customInstructions } : {}),
    ...(input.override?.refinement ? { refinement: input.override.refinement } : {}),
    ...(selectionContext ? { selection: selectionContext } : {}),
    ...(settings.preferredInstanceId
      ? { preferredInstanceId: ProviderInstanceId.make(settings.preferredInstanceId) }
      : {}),
    ...(settings.preferredModel ? { preferredModel: settings.preferredModel } : {}),
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.context ? { context: input.context } : {}),
  };

  return (async () => {
    try {
      const response = await runtime.executeRpc(input.environmentId, rpcPayload, controller.signal);

      // Ignore stale result only if explicitly cancelled or superseded by a newer run for this thread.
      const latest = entries.get(targetKey);
      if (controller.signal.aborted || !latest || latest.runId !== runId) {
        return;
      }

      const restored = restorePromptTokens(response.text, locked);
      const mergedWarnings = [
        ...(response.warnings ?? []),
        ...restored.warnings.filter((w) => !(response.warnings ?? []).includes(w)),
      ];

      const finalPrompt = selectionSpan
        ? `${fullPrompt.slice(0, selectionSpan.start)}${restored.text}${fullPrompt.slice(selectionSpan.end)}`
        : restored.text;

      const nextVersion: PromptEnhancerVersion = {
        text: finalPrompt,
        model: response.model,
        providerLabel: response.providerLabel,
        creativity: effectiveCreativity,
        style: effectiveStyle,
        presetName: effective.presetName,
        refinement: input.override?.refinement,
        fallbackUsed: response.fallbackUsed,
        skippedReasons: response.skippedReasons,
        draftShape: response.draftShape,
        clarifications: response.clarifications,
        notes: response.notes,
        warnings: mergedWarnings.length > 0 ? mergedWarnings : undefined,
        appliedAt: Date.now(),
      };

      const liveDraft = readPromptForTarget(targetKey, input.target);
      const isCurrentlyViewed = activeViewers.has(targetKey);

      if (liveDraft === fullPrompt) {
        // Safe to persist immediately (whether the user is on this thread OR switched away!).
        writePromptForTarget(targetKey, input.target, finalPrompt, fullPrompt);
        const nextHistory = [...latest.history, nextVersion];
        const nextEntry: PromptEnhancerThreadEntry = {
          ...latest,
          status: "review",
          requestBasePrompt: finalPrompt,
          history: nextHistory,
          historyIndex: nextHistory.length - 1,
          pendingConflict: undefined,
          errorMessage: undefined,
        };
        entries.set(targetKey, nextEntry);
        emitChange();
        if (!isCurrentlyViewed) {
          input.onBackgroundComplete?.(nextEntry);
        }
      } else {
        // Draft was edited while in flight: NEVER overwrite and NEVER silently discard.
        const nextEntry: PromptEnhancerThreadEntry = {
          ...latest,
          status: "conflict",
          pendingConflict: nextVersion,
          errorMessage: undefined,
        };
        entries.set(targetKey, nextEntry);
        emitChange();
        if (!isCurrentlyViewed) {
          input.onBackgroundComplete?.(nextEntry);
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const latest = entries.get(targetKey);
      if (!latest || latest.runId !== runId) return;
      const detail =
        error instanceof Error && error.message
          ? error.message
          : typeof error === "object" &&
              error !== null &&
              "detail" in error &&
              typeof (error as { detail?: unknown }).detail === "string"
            ? (error as { detail: string }).detail
            : "Could not enhance prompt. Check your connected provider.";

      if (latest.history.length > 1) {
        entries.set(targetKey, {
          ...latest,
          status: "review",
          errorMessage: detail,
        });
      } else {
        entries.set(targetKey, {
          ...latest,
          status: "error",
          errorMessage: detail,
        });
      }
      emitChange();
      input.onError?.(detail, !activeViewers.has(targetKey));
    } finally {
      if (activeControllers.get(targetKey) === controller) {
        activeControllers.delete(targetKey);
      }
    }
  })();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ReadonlyMap<string, PromptEnhancerThreadEntry> {
  return snapshotCache;
}

export function usePromptEnhancerEntry(
  targetKey: string,
): PromptEnhancerThreadEntry | undefined {
  const map = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return map.get(targetKey);
}

export function useRunningPromptEnhancementKeys(): ReadonlyArray<string> {
  const map = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const running: string[] = [];
  for (const [key, entry] of map.entries()) {
    if (entry.status === "running") running.push(key);
  }
  return running;
}

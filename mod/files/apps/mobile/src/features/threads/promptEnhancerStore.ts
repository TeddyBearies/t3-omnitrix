import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { lockPromptTokens, restorePromptTokens } from "@t3tools/shared/enhancePromptTokens";
import { useSyncExternalStore } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../state/use-composer-drafts";

export interface MobilePromptEnhancerEntry {
  readonly draftKey: string;
  readonly status: "running" | "review" | "conflict" | "error";
  readonly runId: number;
  readonly originalPrompt: string;
  readonly enhancedPrompt?: string | undefined;
  readonly model?: string | undefined;
  readonly providerLabel?: string | undefined;
  readonly warnings?: ReadonlyArray<string> | undefined;
  readonly clarifications?: ReadonlyArray<string> | undefined;
  readonly errorMessage?: string | undefined;
}

const entries = new Map<string, MobilePromptEnhancerEntry>();
const controllers = new Map<string, AbortController>();
const viewers = new Set<string>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, MobilePromptEnhancerEntry> = new Map();
let nextRunId = 0;

function emit(): void {
  snapshot = new Map(entries);
  for (const listener of listeners) listener();
}

export function registerMobilePromptEnhancerViewer(draftKey: string): () => void {
  viewers.add(draftKey);
  return () => {
    viewers.delete(draftKey);
  };
}

export function cancelMobilePromptEnhancement(draftKey: string): void {
  const controller = controllers.get(draftKey);
  if (controller) {
    controllers.delete(draftKey);
    controller.abort();
  }
  const current = entries.get(draftKey);
  if (!current || current.status !== "running") return;
  entries.delete(draftKey);
  emit();
}

export function acceptMobilePromptEnhancement(draftKey: string): void {
  const current = entries.get(draftKey);
  if (!current || current.status === "running") return;
  entries.delete(draftKey);
  emit();
}

export function revertMobilePromptEnhancement(draftKey: string): boolean {
  const current = entries.get(draftKey);
  if (!current) return false;
  setComposerDraftText(draftKey, current.originalPrompt);
  entries.delete(draftKey);
  emit();
  return true;
}

export function applyMobileConflictPromptEnhancement(draftKey: string): void {
  const current = entries.get(draftKey);
  if (!current?.enhancedPrompt) return;
  setComposerDraftText(draftKey, current.enhancedPrompt);
  entries.set(draftKey, { ...current, status: "review", errorMessage: undefined });
  emit();
}

export function startMobilePromptEnhancement(input: {
  readonly environmentId: EnvironmentId;
  readonly draftKey: string;
  readonly projectId?: ProjectId | undefined;
  readonly threadTitle?: string | undefined;
  readonly projectName?: string | undefined;
  readonly onErrorWhileViewing?: (message: string) => void;
}): Promise<void> {
  const { environmentId, draftKey, projectId } = input;
  const original = getComposerDraftSnapshot(draftKey).text;
  if (!original.trim() || original.length > 32000) return Promise.resolve();

  const existingController = controllers.get(draftKey);
  if (existingController) {
    existingController.abort();
    controllers.delete(draftKey);
  }

  const locked = lockPromptTokens(original, { lockCodeBlocks: true });
  nextRunId += 1;
  const runId = nextRunId;
  const controller = new AbortController();
  controllers.set(draftKey, controller);

  entries.set(draftKey, {
    draftKey,
    status: "running",
    runId,
    originalPrompt: original,
  });
  emit();

  return (async () => {
    try {
      // Pull synced Omnitrix prompt enhancer settings from the server if available.
      const cfgResult = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.omnitrixConfigGet,
        { environmentId, input: {} },
        { reportFailure: false, signal: controller.signal },
      ).catch(() => null);
      const prefs =
        cfgResult && cfgResult._tag === "Success" ? cfgResult.value.config.promptEnhancer : undefined;

      if (controller.signal.aborted) return;

      const result = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.enhancePrompt,
        {
          environmentId,
          input: {
            prompt: locked.maskedText,
            ...(projectId ? { projectId } : {}),
            ...(prefs?.creativity ? { creativity: prefs.creativity } : {}),
            ...(prefs?.style ? { style: prefs.style } : {}),
            ...(prefs?.allowFallback !== undefined ? { allowFallback: prefs.allowFallback } : {}),
            ...(prefs?.includeWorkspaceContext !== undefined
              ? { includeWorkspaceContext: prefs.includeWorkspaceContext }
              : {}),
            ...(prefs?.includeClarifications !== undefined
              ? { includeClarifications: prefs.includeClarifications }
              : {}),
            ...(prefs?.customInstructions?.trim()
              ? { customInstructions: prefs.customInstructions.trim() }
              : {}),
            ...(prefs?.preferredInstanceId
              ? { preferredInstanceId: ProviderInstanceId.make(prefs.preferredInstanceId) }
              : {}),
            ...(prefs?.preferredModel ? { preferredModel: prefs.preferredModel } : {}),
            ...(input.threadTitle || input.projectName
              ? {
                  context: {
                    ...(input.threadTitle ? { threadTitle: input.threadTitle } : {}),
                    ...(input.projectName ? { projectName: input.projectName } : {}),
                  },
                }
              : {}),
          },
        },
        { reportFailure: false, signal: controller.signal },
      );

      if (isAtomCommandInterrupted(result) || controller.signal.aborted) return;
      const latest = entries.get(draftKey);
      if (!latest || latest.runId !== runId) return;
      if (result._tag !== "Success") throw squashAtomCommandFailure(result);

      const restored = restorePromptTokens(result.value.text, locked);
      const enhancedText = restored.text.trim();
      const currentDraftText = getComposerDraftSnapshot(draftKey).text;
      const warnings = [
        ...(result.value.warnings ?? []),
        ...restored.warnings.filter((w) => !(result.value.warnings ?? []).includes(w)),
      ];

      if (currentDraftText === original) {
        // Persist straight into the thread draft store even if the user navigated away!
        setComposerDraftText(draftKey, enhancedText);
        entries.set(draftKey, {
          ...latest,
          status: "review",
          enhancedPrompt: enhancedText,
          model: result.value.model,
          providerLabel: result.value.providerLabel,
          clarifications: result.value.clarifications,
          warnings: warnings.length > 0 ? warnings : undefined,
        });
      } else {
        entries.set(draftKey, {
          ...latest,
          status: "conflict",
          enhancedPrompt: enhancedText,
          model: result.value.model,
          providerLabel: result.value.providerLabel,
          clarifications: result.value.clarifications,
          warnings: warnings.length > 0 ? warnings : undefined,
        });
      }
      emit();
    } catch (error) {
      if (controller.signal.aborted) return;
      const latest = entries.get(draftKey);
      if (!latest || latest.runId !== runId) return;
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Could not enhance prompt. Check your connected provider.";
      entries.set(draftKey, {
        ...latest,
        status: "error",
        errorMessage: message,
      });
      emit();
      if (viewers.has(draftKey)) {
        input.onErrorWhileViewing?.(message);
      }
    } finally {
      if (controllers.get(draftKey) === controller) {
        controllers.delete(draftKey);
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

function readSnapshot(): ReadonlyMap<string, MobilePromptEnhancerEntry> {
  return snapshot;
}

export function useMobilePromptEnhancerEntry(
  draftKey: string,
): MobilePromptEnhancerEntry | undefined {
  return useSyncExternalStore(subscribe, readSnapshot, readSnapshot).get(draftKey);
}

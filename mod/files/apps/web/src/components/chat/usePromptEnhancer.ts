import type {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderOptionSelection,
  ResolvedKeybindingsConfig,
  RuntimeMode,
  ScopedThreadRef,
  ServerProviderSkill,
} from "@t3tools/contracts";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { useGT } from "gt-react";
import { useEffect, type RefObject } from "react";

import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  DraftId,
} from "../../composerDraftStore";
import {
  useEnhancePromptSettings,
  type EnhancePromptCreativity,
  type EnhancePromptRefinement,
  type EnhancePromptStyle,
} from "../../enhancePromptSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { stripInlineContextReferences } from "../../lib/composerContextReferences";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import {
  acceptPromptEnhancement,
  applyPendingConflictEnhancement,
  cancelPromptEnhancement,
  dismissPromptEnhancementConflict,
  registerPromptEnhancerViewer,
  revertPromptEnhancement,
  startPromptEnhancement,
  stepPromptEnhancementHistory,
  usePromptEnhancerEntry,
  type PromptEnhancerContextPayload,
  type PromptEnhancerSnippetPayload,
  type PromptEnhancerThreadEntry,
} from "../../promptEnhancerStore";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import type { TimelineEntry } from "../../session-logic";
import { registerCommands } from "../../shortcuts/dispatcher";
import type { ShortcutMatchContext } from "../../keybindings";
import type { PreviewAnnotationPayload } from "@t3tools/contracts";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { toastManager } from "../ui/toast";

const MAX_ENHANCE_PROMPT_CHARS = 32_000;

function clipExcerpt(text: string, maxChars: number): string {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

function isInSideChatPane(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-side-chat-pane='true']") !== null;
}

export interface UsePromptEnhancerInput {
  readonly enabled: boolean;
  readonly backgroundThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly composerDraftTargetKey: string;
  readonly canOperateThread: boolean;
  readonly activeProjectId: ProjectId | null;
  readonly projectName: string | null;
  readonly threadTitle: string | undefined;
  readonly selectedProvider: ProviderDriverKind | undefined;
  readonly selectedModel: string | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly selectedModelOptionsForDispatch: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly availableSkills: ReadonlyArray<ServerProviderSkill>;
  readonly promptHistoryEntries: ReadonlyArray<TimelineEntry>;
  readonly promptRef: RefObject<string>;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerFilesRef: RefObject<ComposerFileAttachment[]>;
  readonly composerImagesRef: RefObject<ComposerImageAttachment[]>;
  readonly composerTerminalContexts: ReadonlyArray<TerminalContextDraft>;
  readonly composerReviewComments: ReadonlyArray<ReviewCommentContext>;
  readonly composerPreviewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  readonly replyToExcerpt?: string | undefined;
  readonly applyPromptReplacement: (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    options?: { expectedText?: string },
  ) => boolean;
  readonly getShortcutContext: (target?: EventTarget | null) => ShortcutMatchContext;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly onOpenSettings: () => void;
}

export interface UsePromptEnhancerReturn {
  readonly entry: PromptEnhancerThreadEntry | undefined;
  readonly enhancing: boolean;
  readonly canEnhance: boolean;
  readonly hasAttachedContext: boolean;
  readonly enhanceDraft: (override?: {
    readonly creativity?: EnhancePromptCreativity | undefined;
    readonly style?: EnhancePromptStyle | undefined;
    readonly presetId?: string | null | undefined;
    readonly refinement?: EnhancePromptRefinement | undefined;
    readonly ignoreSelection?: boolean | undefined;
  }) => Promise<void>;
  readonly applyClarification: (clarification: string) => Promise<void>;
  readonly cancel: () => void;
  readonly accept: () => void;
  readonly revert: () => void;
  readonly stepHistory: (direction: -1 | 1) => void;
  readonly applyConflict: () => void;
  readonly dismissConflict: () => void;
}

export function usePromptEnhancer(input: UsePromptEnhancerInput): UsePromptEnhancerReturn {
  const gt = useGT();
  const enhanceSettings = useEnhancePromptSettings();
  const entry = usePromptEnhancerEntry(input.composerDraftTargetKey);
  const enhancing = entry?.status === "running";

  const hasAttachedContext =
    input.composerTerminalContexts.length > 0 ||
    input.composerReviewComments.length > 0 ||
    input.composerPreviewAnnotations.length > 0 ||
    input.composerFilesRef.current.length > 0 ||
    input.composerImagesRef.current.length > 0 ||
    Boolean(input.replyToExcerpt) ||
    collectComposerContextReferences(input.promptRef.current).length > 0;

  const canEnhance =
    input.enabled &&
    input.canOperateThread &&
    input.promptRef.current.length <= MAX_ENHANCE_PROMPT_CHARS &&
    (stripInlineContextReferences(input.promptRef.current).trim().length > 0 || hasAttachedContext);

  const applyLivePrompt = useStableCallback((nextPrompt: string, expectedText?: string) => {
    const current = input.promptRef.current;
    if (expectedText !== undefined && current !== expectedText) {
      return false;
    }
    return input.applyPromptReplacement(0, current.length, nextPrompt, {
      ...(expectedText !== undefined ? { expectedText } : {}),
    });
  });

  const readLivePrompt = useStableCallback(() => input.promptRef.current);

  // Register live composer viewer; unmounting ONLY detaches the viewer so background
  // enhancement keeps running and persists straight into composerDraftStore!
  useEffect(() => {
    if (input.backgroundThread) return;
    return registerPromptEnhancerViewer(input.composerDraftTargetKey, input.composerDraftTarget, {
      applyPrompt: applyLivePrompt,
      readPrompt: readLivePrompt,
    });
  }, [
    input.backgroundThread,
    input.composerDraftTargetKey,
    input.composerDraftTarget,
    applyLivePrompt,
    readLivePrompt,
  ]);

  const buildContextPayload = (
    draftText: string,
  ): {
    readonly context: PromptEnhancerContextPayload | undefined;
    readonly badges: ReadonlyArray<string>;
  } => {
    const badges: string[] = [];
    const plainProse = stripInlineContextReferences(draftText).trim();
    const chipOnly = plainProse.length === 0 && hasAttachedContext;

    const recentMessages: Array<{ readonly role: "user" | "assistant"; readonly text: string }> =
      [];
    if (enhanceSettings.includeContext) {
      for (const item of input.promptHistoryEntries) {
        if (item.kind === "message") {
          const role = item.message.role;
          if (role !== "user" && role !== "assistant") continue;
          const cleaned = item.message.text.trim();
          if (!cleaned) continue;
          recentMessages.push({
            role,
            text: clipExcerpt(cleaned, 1800),
          });
        } else if (item.kind === "proposed-plan") {
          const planText = item.proposedPlan.planMarkdown.trim();
          if (!planText) continue;
          recentMessages.push({
            role: "assistant",
            text: clipExcerpt(planText, 1200),
          });
        }
      }
    }
    const recentSlice = recentMessages.slice(-8);
    if (recentSlice.length > 0) {
      badges.push(gt("{count} turns", { count: recentSlice.length }));
    }

    const composerSnippets: PromptEnhancerSnippetPayload[] = [];
    if (enhanceSettings.includeSnippets) {
      for (const term of input.composerTerminalContexts.slice(0, 3)) {
        const excerpt = clipExcerpt(term.text, 700);
        if (!excerpt) continue;
        composerSnippets.push({
          kind: "terminal",
          label: `${term.terminalLabel} (L${term.lineStart}-${term.lineEnd})`,
          excerpt,
        });
      }
      for (const review of input.composerReviewComments.slice(0, 3)) {
        const parts = [
          review.text.trim() ? `Comment: ${review.text.trim()}` : "",
          review.diff.trim() ? `Diff:\n${review.diff.trim()}` : "",
        ].filter(Boolean);
        if (parts.length === 0) continue;
        composerSnippets.push({
          kind: "review-comment",
          label: `${review.filePath} (${review.rangeLabel})`,
          excerpt: clipExcerpt(parts.join("\n"), 700),
        });
      }
      for (const annotation of input.composerPreviewAnnotations.slice(0, 3)) {
        const parts = [
          annotation.comment.trim() ? `Note: ${annotation.comment.trim()}` : "",
          annotation.targetSummary ? `Target: ${annotation.targetSummary}` : "",
          annotation.styleChanges.length > 0
            ? `Visual changes: ${annotation.styleChanges.join("; ")}`
            : "",
        ].filter(Boolean);
        if (parts.length === 0) continue;
        composerSnippets.push({
          kind: "preview-annotation",
          label: annotation.pageTitle?.trim() || annotation.pageUrl,
          excerpt: clipExcerpt(parts.join("\n"), 700),
        });
      }
      if (input.replyToExcerpt?.trim()) {
        composerSnippets.push({
          kind: "reply-quote",
          label: "Replying to assistant excerpt",
          excerpt: clipExcerpt(input.replyToExcerpt, 500),
        });
      }
    }
    if (composerSnippets.length > 0) {
      badges.push(
        composerSnippets.length === 1
          ? gt("1 snippet")
          : gt("{count} snippets", { count: composerSnippets.length }),
      );
    }

    if (enhanceSettings.includeWorkspaceContext && input.activeProjectId) {
      badges.push(gt("Repo"));
    }

    const activeOptions = enhanceSettings.includeContext
      ? (input.selectedModelOptionsForDispatch ?? [])
          .filter(
            (opt) =>
              opt.value !== undefined &&
              opt.value !== null &&
              opt.value !== "" &&
              opt.value !== "default" &&
              opt.value !== false,
          )
          .map((opt) => `${opt.id}: ${String(opt.value)}`)
          .slice(0, 8)
      : [];

    // Send clean display names only — NEVER leak raw t3-context:// markdown strings.
    const chipLabels = collectComposerContextReferences(draftText).map(
      (ref) => `${ref.kind}: ${ref.label}`,
    );
    const attachedFiles =
      enhanceSettings.includeContext || chipOnly
        ? [
            ...input.composerFilesRef.current.map((f) => f.name),
            ...input.composerImagesRef.current.map((img) => img.name),
            ...chipLabels,
          ]
            .filter(Boolean)
            .slice(0, 12)
        : [];

    const loweredDraft = draftText.toLowerCase();
    const matchedSkills = input.availableSkills
      .filter((skill) => {
        const name = skill.name.toLowerCase();
        return loweredDraft.includes(name) || loweredDraft.includes(`$${name}`);
      })
      .map((skill) => `$${skill.name}`)
      .slice(0, 5);

    const runtimeModeStr = String(input.runtimeMode);
    if (runtimeModeStr.toLowerCase().includes("plan")) {
      badges.push(gt("Plan mode"));
    }

    const hasContext =
      chipOnly ||
      recentSlice.length > 0 ||
      composerSnippets.length > 0 ||
      activeOptions.length > 0 ||
      attachedFiles.length > 0 ||
      matchedSkills.length > 0 ||
      Boolean(input.projectName) ||
      Boolean(input.threadTitle) ||
      Boolean(input.selectedProvider);

    const context: PromptEnhancerContextPayload | undefined = hasContext
      ? {
          ...(input.threadTitle ? { threadTitle: input.threadTitle } : {}),
          ...(input.projectName ? { projectName: input.projectName } : {}),
          ...(input.selectedProvider ? { provider: input.selectedProvider } : {}),
          ...(input.selectedModel ? { targetModel: input.selectedModel } : {}),
          ...(runtimeModeStr ? { runtimeMode: runtimeModeStr } : {}),
          ...(activeOptions.length > 0 ? { activeOptions } : {}),
          ...(attachedFiles.length > 0 ? { attachedFiles } : {}),
          ...(matchedSkills.length > 0 ? { availableSkills: matchedSkills } : {}),
          ...(composerSnippets.length > 0 ? { composerSnippets } : {}),
          ...(chipOnly ? { chipOnly: true } : {}),
          ...(recentSlice.length > 0 ? { recentMessages: recentSlice } : {}),
        }
      : undefined;

    return { context, badges };
  };

  const enhanceDraft = useStableCallback(
    async (override?: {
      readonly creativity?: EnhancePromptCreativity | undefined;
      readonly style?: EnhancePromptStyle | undefined;
      readonly presetId?: string | null | undefined;
      readonly refinement?: EnhancePromptRefinement | undefined;
      readonly ignoreSelection?: boolean | undefined;
    }) => {
      if (!input.enabled) return;
      if (enhancing && !override) {
        cancelPromptEnhancement(input.composerDraftTargetKey);
        return;
      }
      const original = input.promptRef.current;
      if (original.length > MAX_ENHANCE_PROMPT_CHARS) return;
      const plain = stripInlineContextReferences(original).trim();
      if (!plain && !hasAttachedContext) return;

      let selection: { readonly start: number; readonly end: number } | undefined;
      if (!override?.ignoreSelection && !override?.refinement) {
        const range = input.composerEditorRef.current?.readSelectionRange();
        if (
          range &&
          range.end > range.start &&
          range.end - range.start < original.length &&
          original.slice(range.start, range.end).trim().length > 0
        ) {
          selection = range;
        }
      }

      const { context, badges } = buildContextPayload(original);

      await startPromptEnhancement({
        environmentId: input.environmentId,
        target: input.composerDraftTarget,
        projectId: input.activeProjectId,
        currentPrompt: original,
        selection,
        override,
        context,
        contextBadges: badges,
        onBackgroundComplete: (completedEntry) => {
          const latestVersion =
            completedEntry.status === "conflict"
              ? completedEntry.pendingConflict
              : completedEntry.history[completedEntry.historyIndex];
          const label = completedEntry.threadTitle?.trim() || gt("another chat");
          toastManager.add({
            type: "success",
            title: gt("Prompt enhanced in {thread}", { thread: label }),
            description: latestVersion?.model
              ? gt("Ready to review ({model}) when you return.", { model: latestVersion.model })
              : gt("Saved to that thread's draft."),
          });
        },
        onError: (detail, wasBackground) => {
          if (wasBackground) {
            toastManager.add({
              type: "error",
              title: gt("Could not enhance prompt"),
              description: detail,
              actionProps: {
                children: gt("Settings"),
                onClick: input.onOpenSettings,
              },
            });
          }
        },
      });
    },
  );

  const applyClarification = useStableCallback(async (clarification: string) => {
    const cleaned = clarification.trim();
    if (!cleaned || !input.canOperateThread) return;
    const current = input.promptRef.current.trimEnd();
    const updated = current ? `${current}\n- Clarification: ${cleaned}` : cleaned;
    applyLivePrompt(updated);
    await enhanceDraft({ ignoreSelection: true, refinement: "more-specific" });
  });

  const handleShortcut = useStableCallback((event: KeyboardEvent) => {
    if (!input.enabled) return false;
    if (!input.canOperateThread && !enhancing) return false;
    event.preventDefault();
    void enhanceDraft();
    return true;
  });

  // Register `composer.enhance` through T3 Code's keybinding command registry so users
  // can customize it in Settings -> Keybindings cleanly.
  useEffect(() => {
    if (input.backgroundThread || !input.enabled) return;
    return registerCommands(
      { "composer.enhance": handleShortcut },
      {
        capture: true,
        context: input.getShortcutContext,
        when: (event) => !isInSideChatPane(event.target),
      },
    );
  }, [input.backgroundThread, input.enabled, handleShortcut, input.getShortcutContext]);

  return {
    entry,
    enhancing,
    canEnhance,
    hasAttachedContext,
    enhanceDraft,
    applyClarification,
    cancel: () => cancelPromptEnhancement(input.composerDraftTargetKey),
    accept: () => acceptPromptEnhancement(input.composerDraftTargetKey),
    revert: () => {
      revertPromptEnhancement(input.composerDraftTargetKey);
    },
    stepHistory: (direction) => {
      stepPromptEnhancementHistory(input.composerDraftTargetKey, direction);
    },
    applyConflict: () => applyPendingConflictEnhancement(input.composerDraftTargetKey),
    dismissConflict: () => dismissPromptEnhancementConflict(input.composerDraftTargetKey),
  };
}

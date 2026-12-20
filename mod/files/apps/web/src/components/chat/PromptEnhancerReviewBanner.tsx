import { computeWordDiff } from "@t3tools/shared/enhancePromptTokens";
import { useGT } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DiffIcon,
  Loader2Icon,
  RotateCcwIcon,
  SparklesIcon,
  SquareIcon,
  Wand2Icon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";

import type { EnhancePromptRefinement } from "../../enhancePromptSettings";
import type { PromptEnhancerThreadEntry } from "../../promptEnhancerStore";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

interface PromptEnhancerReviewBannerProps {
  readonly entry: PromptEnhancerThreadEntry | undefined;
  readonly onCancel: () => void;
  readonly onAccept: () => void;
  readonly onRevert: () => void;
  readonly onStepHistory: (direction: -1 | 1) => void;
  readonly onRefine: (refinement: EnhancePromptRefinement) => void;
  readonly onApplyClarification: (clarification: string) => void;
  readonly onApplyConflict: () => void;
  readonly onDismissConflict: () => void;
  readonly onRetry: () => void;
  readonly onOpenSettings: () => void;
}

const REFINEMENT_CHIPS: ReadonlyArray<{
  readonly id: EnhancePromptRefinement;
  readonly label: string;
}> = [
  { id: "shorter", label: "Shorter" },
  { id: "more-specific", label: "More specific" },
  { id: "technical", label: "Technical" },
  { id: "design", label: "Design" },
  { id: "low-polish", label: "Low polish" },
];

export function PromptEnhancerReviewBanner({
  entry,
  onCancel,
  onAccept,
  onRevert,
  onStepHistory,
  onRefine,
  onApplyClarification,
  onApplyConflict,
  onDismissConflict,
  onRetry,
  onOpenSettings,
}: PromptEnhancerReviewBannerProps) {
  const gt = useGT();
  const [showDiff, setShowDiff] = useState(false);

  const currentVersion =
    entry?.status === "conflict"
      ? entry.pendingConflict
      : entry?.history[entry.historyIndex];

  const diffSegments = useMemo(() => {
    if (!showDiff || !entry || !currentVersion) return [];
    const baseText =
      entry.status === "conflict" ? entry.requestBasePrompt : entry.originalPrompt;
    return computeWordDiff(baseText, currentVersion.text);
  }, [showDiff, entry, currentVersion]);

  if (!entry || entry.status === "idle") return null;

  if (entry.status === "running") {
    return (
      <ComposerBanner.Attachment>
        <ComposerBanner.Root
          variant="info"
          data-prompt-enhancer-banner="running"
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
              <span className="truncate font-medium text-foreground">
                {entry.selection
                  ? gt("Enhancing selection…")
                  : gt("Enhancing prompt…")}
              </span>
              {entry.contextBadges.length > 0 ? (
                <span className="hidden items-center gap-1 rounded-md bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline-flex">
                  {entry.contextBadges.join(" · ")}
                </span>
              ) : null}
              <span className="hidden text-[11px] text-muted-foreground md:inline">
                {gt("Keeps running if you switch chats")}
              </span>
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-6 gap-1 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={onCancel}
            >
              <SquareIcon className="size-2.5 fill-current" />
              {gt("Stop")}
            </Button>
          </div>
        </ComposerBanner.Root>
      </ComposerBanner.Attachment>
    );
  }

  if (entry.status === "error") {
    return (
      <ComposerBanner.Attachment>
        <ComposerBanner.Root variant="error" data-prompt-enhancer-banner="error">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1">
            <div className="flex min-w-0 items-center gap-2 text-destructive">
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span className="truncate font-medium">
                {entry.errorMessage ?? gt("Could not enhance prompt.")}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <Button type="button" size="xs" variant="ghost" className="h-6 px-2" onClick={onRetry}>
                {gt("Retry")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-6 px-2"
                onClick={onOpenSettings}
              >
                {gt("Settings")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="size-6 p-0"
                aria-label={gt("Dismiss error")}
                onClick={onAccept}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          </div>
        </ComposerBanner.Root>
      </ComposerBanner.Attachment>
    );
  }

  if (entry.status === "conflict" && entry.pendingConflict) {
    return (
      <ComposerBanner.Attachment>
        <ComposerBanner.Root variant="warning" data-prompt-enhancer-banner="conflict">
          <div className="flex flex-col gap-1.5 px-2 py-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangleIcon className="size-3.5 shrink-0 text-warning" />
                <span className="truncate font-medium text-foreground">
                  {gt("Draft changed while enhancing")}
                </span>
                {entry.pendingConflict.model ? (
                  <span className="truncate text-[11px] text-muted-foreground">
                    {entry.pendingConflict.providerLabel
                      ? `${entry.pendingConflict.providerLabel} · ${entry.pendingConflict.model}`
                      : entry.pendingConflict.model}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant={showDiff ? "secondary" : "ghost"}
                  className="h-6 gap-1 px-2"
                  onClick={() => setShowDiff((v) => !v)}
                >
                  <DiffIcon className="size-3" />
                  {gt("Diff")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  className="h-6 gap-1 px-2"
                  onClick={() => {
                    setShowDiff(false);
                    onApplyConflict();
                  }}
                >
                  <CheckIcon className="size-3" />
                  {gt("Apply enhanced")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-6 px-2"
                  onClick={() => {
                    setShowDiff(false);
                    onDismissConflict();
                  }}
                >
                  {gt("Keep mine")}
                </Button>
              </div>
            </div>

            {showDiff ? (
              <div className="max-h-36 overflow-y-auto rounded-lg border border-border/60 bg-background/70 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
                {diffSegments.map((seg, idx) => (
                  <span
                    key={idx}
                    className={cn(
                      seg.kind === "added" &&
                        "rounded-xs bg-emerald-500/18 text-emerald-700 dark:text-emerald-300",
                      seg.kind === "removed" &&
                        "rounded-xs bg-rose-500/18 text-rose-700 line-through dark:text-rose-300",
                    )}
                  >
                    {seg.text}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </ComposerBanner.Root>
      </ComposerBanner.Attachment>
    );
  }

  // Review state
  const versionCount = entry.history.length;
  const canStepBack = entry.historyIndex > 0;
  const canStepForward = entry.historyIndex < versionCount - 1;
  const warnings = currentVersion?.warnings ?? [];
  const skippedReasons = currentVersion?.skippedReasons ?? [];
  const clarifications = currentVersion?.clarifications ?? [];

  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root
        variant="default"
        data-prompt-enhancer-banner="review"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onRevert();
          }
        }}
      >
        <div className="flex flex-col gap-1.5 px-2 py-1">
          {/* Primary bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Wand2Icon className="size-3.5 shrink-0 text-primary" />
              <span className="font-medium text-foreground">
                {entry.selection ? gt("Selection enhanced") : gt("Prompt enhanced")}
              </span>
              {currentVersion?.model ? (
                <span className="truncate text-[11px] text-muted-foreground">
                  {currentVersion.providerLabel
                    ? `${currentVersion.providerLabel} · ${currentVersion.model}`
                    : currentVersion.model}
                </span>
              ) : null}
              {currentVersion?.presetName ? (
                <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  {currentVersion.presetName}
                </span>
              ) : null}
              {versionCount > 2 ? (
                <span className="inline-flex items-center gap-0.5 rounded-md border border-border/60 bg-background/50 px-1 py-0.5 text-[10px] text-muted-foreground">
                  <button
                    type="button"
                    disabled={!canStepBack}
                    aria-label={gt("Previous enhanced version")}
                    className="disabled:opacity-35 hover:text-foreground"
                    onClick={() => onStepHistory(-1)}
                  >
                    <ChevronLeftIcon className="size-3" />
                  </button>
                  <span>
                    v{entry.historyIndex}/{versionCount - 1}
                  </span>
                  <button
                    type="button"
                    disabled={!canStepForward}
                    aria-label={gt("Next enhanced version")}
                    className="disabled:opacity-35 hover:text-foreground"
                    onClick={() => onStepHistory(1)}
                  >
                    <ChevronRightIcon className="size-3" />
                  </button>
                </span>
              ) : null}
              {entry.contextBadges.length > 0 ? (
                <span className="hidden rounded-md bg-muted/65 px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">
                  {entry.contextBadges.join(" · ")}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant={showDiff ? "secondary" : "ghost"}
                className="h-6 gap-1 px-2"
                onClick={() => setShowDiff((v) => !v)}
              >
                <DiffIcon className="size-3" />
                {gt("Diff")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-6 gap-1 px-2"
                onClick={() => {
                  setShowDiff(false);
                  onRevert();
                }}
              >
                <RotateCcwIcon className="size-3" />
                {gt("Revert")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                className="h-6 gap-1 px-2"
                onClick={() => {
                  setShowDiff(false);
                  onAccept();
                }}
              >
                <CheckIcon className="size-3" />
                {gt("Keep")}
              </Button>
            </div>
          </div>

          {/* Skipped providers / fallback / token preservation warnings */}
          {skippedReasons.length > 0 || warnings.length > 0 || entry.errorMessage ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              {skippedReasons.length > 0 ? (
                <span className="rounded-md bg-muted/60 px-1.5 py-0.5">
                  {gt("Skipped: {reasons}", { reasons: skippedReasons.join("; ") })}
                </span>
              ) : null}
              {warnings.map((warning, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-500/12 px-1.5 py-0.5 text-amber-700 dark:text-amber-300"
                >
                  <AlertTriangleIcon className="size-3 shrink-0" />
                  {warning}
                </span>
              ))}
              {entry.errorMessage ? (
                <span className="text-destructive">{entry.errorMessage}</span>
              ) : null}
            </div>
          ) : null}

          {/* Word-level diff view */}
          {showDiff ? (
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border/60 bg-background/75 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
              {diffSegments.map((seg, idx) => (
                <span
                  key={idx}
                  className={cn(
                    seg.kind === "added" &&
                      "rounded-xs bg-emerald-500/18 text-emerald-700 dark:text-emerald-300",
                    seg.kind === "removed" &&
                      "rounded-xs bg-rose-500/18 text-rose-700 line-through dark:text-rose-300",
                  )}
                >
                  {seg.text}
                </span>
              ))}
            </div>
          ) : null}

          {/* One-shot refinement chips (does not mutate global defaults) */}
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-0.5 text-[10px] text-muted-foreground">{gt("Refine:")}</span>
            {REFINEMENT_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => onRefine(chip.id)}
                className="rounded-md border border-border/60 bg-background/50 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/8 hover:text-foreground"
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Optional non-blocking Clarify chips for ambiguous drafts */}
          {clarifications.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 border-t border-border/40 pt-1">
              <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-primary">
                <SparklesIcon className="size-2.5" />
                {gt("Clarify:")}
              </span>
              {clarifications.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onApplyClarification(item)}
                  className="rounded-md border border-primary/25 bg-primary/6 px-2 py-0.5 text-[11px] text-foreground transition-colors hover:border-primary/50 hover:bg-primary/14"
                >
                  + {item}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

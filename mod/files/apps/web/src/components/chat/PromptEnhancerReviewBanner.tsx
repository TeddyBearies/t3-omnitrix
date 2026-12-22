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
  SquareIcon,
  Wand2Icon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";

import type { EnhancePromptRefinement } from "../../enhancePromptSettings";
import type { PromptEnhancerThreadEntry } from "../../promptEnhancerStore";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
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
  { id: "more-specific", label: "More detail" },
];

const CHIP_CLASS =
  "rounded-md border border-border/60 bg-background/50 px-2 py-0.5 text-left text-2xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/8 hover:text-foreground";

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
  const [addedKeys, setAddedKeys] = useState<ReadonlySet<string>>(new Set());

  const currentVersion =
    entry?.status === "conflict" ? entry.pendingConflict : entry?.history[entry.historyIndex];

  const diffSegments = useMemo(() => {
    if (!showDiff || !entry || !currentVersion) return [];
    const baseText = entry.status === "conflict" ? entry.requestBasePrompt : entry.originalPrompt;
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
          <div className="flex items-center gap-2 px-2 py-1">
            <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">
              {entry.selection ? gt("Enhancing selection…") : gt("Enhancing prompt…")}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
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
          <div className="flex flex-wrap items-center justify-end gap-2 px-2 py-1">
            <div className="flex min-w-48 flex-1 items-center gap-2 text-destructive">
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span className="line-clamp-3 font-medium">
                {entry.errorMessage ?? gt("Could not enhance prompt.")}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <Button type="button" size="xs" variant="ghost" onClick={onRetry}>
                {gt("Retry")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"

                onClick={onOpenSettings}
              >
                {gt("Settings")}
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"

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
                  {gt("You edited the draft")}
                </span>
                {entry.pendingConflict.model ? (
                  <span className="truncate text-2xs text-muted-foreground">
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
                  onClick={() => setShowDiff((v) => !v)}
                >
                  <DiffIcon className="size-3" />
                  {gt("Diff")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => {
                    setShowDiff(false);
                    onApplyConflict();
                  }}
                >
                  <CheckIcon className="size-3" />
                  {gt("Use enhanced")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"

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
              <div className="max-h-36 overflow-y-auto rounded-lg border border-border/60 bg-background/70 p-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap">
                {diffSegments.map((seg, idx) => (
                  <span
                    key={idx}
                    className={cn(
                      seg.kind === "added" && "rounded-xs bg-board-green/18",
                      seg.kind === "removed" && "rounded-xs bg-board-pink/18 line-through",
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
  const clarifications = (currentVersion?.clarifications ?? []).filter(
    (item) => !addedKeys.has(`${currentVersion?.appliedAt}:${item}`),
  );
  const details = [
    currentVersion?.providerLabel,
    currentVersion?.model,
    currentVersion?.presetName,
    ...entry.contextBadges,
    ...(currentVersion?.skippedReasons?.length
      ? [gt("Skipped: {reasons}", { reasons: currentVersion.skippedReasons.join("; ") })]
      : []),
  ]
    .filter(Boolean)
    .join(" · ");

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
          <div className="flex items-center gap-1.5">
            <Wand2Icon className="size-3.5 shrink-0 text-primary" />
            <Tooltip>
              <TooltipTrigger
                render={<span className="min-w-0 flex-1 truncate font-medium text-foreground" />}
              >
                {entry.selection ? gt("Selection enhanced") : gt("Prompt enhanced")}
              </TooltipTrigger>
              <TooltipPopup side="top">{details}</TooltipPopup>
            </Tooltip>
            {versionCount > 2 ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-3xs text-muted-foreground">
                <button
                  type="button"
                  disabled={!canStepBack}
                  aria-label={gt("Previous enhanced version")}
                  className="hover:text-foreground disabled:opacity-35"
                  onClick={() => onStepHistory(-1)}
                >
                  <ChevronLeftIcon className="size-3" />
                </button>
                <span>
                  {entry.historyIndex}/{versionCount - 1}
                </span>
                <button
                  type="button"
                  disabled={!canStepForward}
                  aria-label={gt("Next enhanced version")}
                  className="hover:text-foreground disabled:opacity-35"
                  onClick={() => onStepHistory(1)}
                >
                  <ChevronRightIcon className="size-3" />
                </button>
              </span>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                setShowDiff(false);
                onRevert();
              }}
            >
              <RotateCcwIcon className="size-3" />
              {gt("Undo")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => {
                setShowDiff(false);
                onAccept();
              }}
            >
              <CheckIcon className="size-3" />
              {gt("Keep")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {REFINEMENT_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => onRefine(chip.id)}
                className={CHIP_CLASS}
              >
                {chip.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={showDiff}
              onClick={() => setShowDiff((v) => !v)}
              className={cn(CHIP_CLASS, "inline-flex items-center gap-1")}
            >
              <DiffIcon className="size-3" />
              {showDiff ? gt("Hide changes") : gt("Show changes")}
            </button>
          </div>

          {warnings.length > 0 || entry.errorMessage ? (
            <div className="flex flex-col gap-0.5 text-2xs">
              {warnings.map((warning, idx) => (
                <span key={idx} className="text-warning">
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
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border/60 bg-background/75 p-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap">
              {diffSegments.map((seg, idx) => (
                <span
                  key={idx}
                  className={cn(
                    seg.kind === "added" && "rounded-xs bg-board-green/18",
                    seg.kind === "removed" && "rounded-xs bg-board-pink/18 line-through",
                  )}
                >
                  {seg.text}
                </span>
              ))}
            </div>
          ) : null}

          {clarifications.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 border-t border-border/40 pt-1.5">
              <span className="mr-0.5 text-3xs text-muted-foreground">{gt("Add:")}</span>
              {clarifications.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setAddedKeys(
                      (keys) => new Set([...keys, `${currentVersion?.appliedAt}:${item}`]),
                    );
                    onApplyClarification(item);
                  }}
                  className={CHIP_CLASS}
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

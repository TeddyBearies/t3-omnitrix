import type { ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, Settings2Icon, Wand2Icon } from "lucide-react";
import { useState } from "react";

import {
  listAllEnhancePromptPresets,
  updateEnhancePromptSettings,
  useEnhancePromptSettings,
  type EnhancePromptCreativity,
  type EnhancePromptStyle,
} from "../../enhancePromptSettings";
import { shortcutLabelForCommand, type ShortcutMatchContext } from "../../keybindings";
import type { PromptEnhancerThreadEntry } from "../../promptEnhancerStore";
import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

interface PromptEnhancerTriggerProps {
  readonly entry: PromptEnhancerThreadEntry | undefined;
  readonly enhancing: boolean;
  readonly canEnhance: boolean;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly shortcutContext: ShortcutMatchContext;
  readonly onEnhance: (override?: {
    readonly creativity?: EnhancePromptCreativity | undefined;
    readonly style?: EnhancePromptStyle | undefined;
    readonly presetId?: string | null | undefined;
  }) => void;
  readonly onOpenSettings: () => void;
}

const CREATIVITY_OPTIONS: ReadonlyArray<{
  readonly id: EnhancePromptCreativity;
  readonly label: string;
}> = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

const STYLE_OPTIONS: ReadonlyArray<{
  readonly id: EnhancePromptStyle;
  readonly label: string;
}> = [
  { id: "default", label: "Adaptive" },
  { id: "concise", label: "Concise" },
  { id: "technical", label: "Technical" },
  { id: "design", label: "Design" },
];

export function PromptEnhancerTrigger({
  entry,
  enhancing,
  canEnhance,
  keybindings,
  shortcutContext,
  onEnhance,
  onOpenSettings,
}: PromptEnhancerTriggerProps) {
  const gt = useGT();
  const settings = useEnhancePromptSettings();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);

  const shortcut =
    shortcutLabelForCommand(keybindings, "composer.enhance", {
      context: { ...shortcutContext, composerFocus: true },
    }) ?? "⌘⇧E";

  const modeLabel =
    settings.creativity === "low"
      ? gt("Low")
      : settings.creativity === "high"
        ? gt("High")
        : gt("Medium");

  const allPresets = listAllEnhancePromptPresets(settings);
  const inReview = entry?.status === "review" || entry?.status === "conflict";

  return (
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <div className="me-1 inline-flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={enhancing ? gt("Stop enhancing prompt") : gt("Enhance prompt")}
                aria-busy={enhancing}
                aria-disabled={!enhancing && !canEnhance}
                onClick={() => {
                  if (!enhancing && !canEnhance) return;
                  onEnhance();
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setMenuOpen((prev) => !prev);
                }}
                className={cn(
                  "inline-flex size-7 shrink-0 items-center justify-center rounded-s-md text-muted-foreground transition-all hover:bg-muted hover:text-foreground",
                  !enhancing && !canEnhance && "opacity-40",
                  !enhancing &&
                    (settings.creativity === "high" || inReview) &&
                    "text-primary/85 hover:text-primary",
                  enhancing &&
                    "bg-primary/12 text-primary ring-1 ring-primary/35 hover:bg-destructive/15 hover:text-destructive hover:ring-destructive/40",
                )}
              />
            }
          >
            {enhancing ? (
              <span className="relative flex size-4 items-center justify-center">
                <span className="absolute inset-0 rounded-full bg-current opacity-20 motion-safe:animate-ping" />
                <span className="size-2 rounded-xs bg-current" />
              </span>
            ) : (
              <Wand2Icon className="size-4" />
            )}
          </TooltipTrigger>
          <TooltipPopup side="top">
            {enhancing
              ? gt("Enhancing prompt… Click or press {shortcut} to stop", { shortcut })
              : !canEnhance
                ? gt("Type a prompt or attach context to enhance ({mode})", { mode: modeLabel })
                : gt("Enhance prompt ({mode}) · {shortcut} · Right-click for options", {
                    mode: modeLabel,
                    shortcut,
                  })}
          </TooltipPopup>
        </Tooltip>

        <PopoverTrigger
          aria-label={gt("Prompt enhancer options")}
          className="inline-flex h-7 w-4 shrink-0 items-center justify-center rounded-e-md text-muted-foreground/75 transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronDownIcon className="size-3" />
        </PopoverTrigger>
      </div>

      <PopoverPopup
        side="top"
        align="end"
        width="sm"
        padding="compact"
        className="max-h-(--available-height) w-72 overflow-y-auto"
      >
        <div className="flex flex-col gap-3 text-xs">
          {/* Creativity */}
          <div className="flex flex-col gap-1.5">
            <span className="text-2xs font-medium text-muted-foreground">
              {gt("Enhancement level")}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/60 p-0.5">
              {CREATIVITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateEnhancePromptSettings({ creativity: opt.id })}
                  className={cn(
                    "rounded-md px-2 py-1 text-2xs font-medium transition-colors",
                    settings.creativity === opt.id
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-2xs text-muted-foreground">
              {settings.creativity === "low"
                ? gt("Fixes spelling and grammar only.")
                : settings.creativity === "high"
                  ? gt("Rewrites and fills in the details.")
                  : gt("Makes it clearer without changing what you meant.")}
            </span>
          </div>

          <button
            type="button"
            aria-expanded={showMore}
            onClick={() => setShowMore((v) => !v)}
            className="flex items-center justify-between text-2xs font-medium text-muted-foreground hover:text-foreground"
          >
            {gt("More options")}
            <ChevronDownIcon className={cn("size-3", showMore && "rotate-180")} />
          </button>

          {showMore ? (
            <>
              {/* Style */}
              <div className="flex flex-col gap-1.5">
                <span className="text-2xs font-medium text-muted-foreground">
                  {gt("Writing style")}
                </span>
                <div className="grid grid-cols-2 gap-1">
                  {STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateEnhancePromptSettings({ style: opt.id })}
                      className={cn(
                        "flex items-center justify-between rounded-md border px-2 py-1 text-2xs transition-colors",
                        settings.style === opt.id
                          ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                          : "border-border/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <span>{opt.label}</span>
                      {settings.style === opt.id ? (
                        <CheckIcon className="size-3 text-primary" />
                      ) : null}
                    </button>
                  ))}
                </div>
              </div>

              {/* One-shot presets */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-2xs font-medium text-muted-foreground">
                    {gt("Run with preset (one-shot)")}
                  </span>
                  {settings.activePresetId ? (
                    <button
                      type="button"
                      className="text-3xs text-muted-foreground hover:text-foreground"
                      onClick={() => updateEnhancePromptSettings({ activePresetId: null })}
                    >
                      {gt("Clear pinned")}
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  {allPresets.slice(0, 8).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!canEnhance && !enhancing}
                      onClick={() => {
                        setMenuOpen(false);
                        onEnhance({ presetId: preset.id });
                      }}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-2xs transition-colors disabled:opacity-40",
                        settings.activePresetId === preset.id
                          ? "border-primary/45 bg-primary/10 font-medium text-primary"
                          : "border-border/60 text-muted-foreground hover:border-primary/35 hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Context toggles */}
              <div className="flex flex-col gap-2 border-t border-border/60 pt-2.5">
                <span className="text-2xs font-medium text-muted-foreground">
                  {gt("Context & guidance")}
                </span>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-foreground">{gt("Recent chat turns")}</span>
                  <Switch
                    checked={settings.includeContext}
                    onCheckedChange={(checked) =>
                      updateEnhancePromptSettings({ includeContext: Boolean(checked) })
                    }
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-foreground">{gt("Attached snippets")}</span>
                  <Switch
                    checked={settings.includeSnippets}
                    onCheckedChange={(checked) =>
                      updateEnhancePromptSettings({ includeSnippets: Boolean(checked) })
                    }
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-foreground">{gt("Workspace branch & files")}</span>
                  <Switch
                    checked={settings.includeWorkspaceContext}
                    onCheckedChange={(checked) =>
                      updateEnhancePromptSettings({ includeWorkspaceContext: Boolean(checked) })
                    }
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-foreground">{gt("Clarify chips on vague drafts")}</span>
                  <Switch
                    checked={settings.includeClarifications}
                    onCheckedChange={(checked) =>
                      updateEnhancePromptSettings({ includeClarifications: Boolean(checked) })
                    }
                  />
                </label>
              </div>
            </>
          ) : null}

          {/* Settings link */}
          <div className="border-t border-border/60 pt-2">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenSettings();
              }}
              className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-2xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              <Settings2Icon className="size-3.5" />
              {gt("Prompt Enhancer settings…")}
            </button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

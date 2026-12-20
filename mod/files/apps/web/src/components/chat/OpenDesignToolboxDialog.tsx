import type { EnvironmentId } from "@t3tools/contracts";
import { T, msg, useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  BrainIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  CloudIcon,
  Code2Icon,
  CopyIcon,
  CpuIcon,
  FilePenLineIcon,
  LayoutGridIcon,
  Loader2Icon,
  PaletteIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SaveIcon,
  SearchIcon,
  SendIcon,
  StarIcon,
  Wand2Icon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  type StudioCloudAccount,
  type StudioMemoryState,
  type StudioRepoTokens,
  type StudioSkillItem,
  type StudioState,
  type StudioTemplateItem,
  readFavoriteSkills,
  readFavoriteTemplates,
  saveFavoriteSkills,
  saveFavoriteTemplates,
} from "./OpenDesignStudioShared";

export type ToolboxTab = "brief" | "codebase" | "templates" | "skills" | "memory" | "engine";

export interface OpenDesignCatalogData {
  readonly skills: ReadonlyArray<StudioSkillItem>;
  readonly templates: ReadonlyArray<StudioTemplateItem>;
  readonly memory: StudioMemoryState | null;
  readonly cloudAccount: StudioCloudAccount | null;
}

const BRIEF_DELIVERABLES = [
  { id: "prototype", label: msg("Web App / Prototype") },
  { id: "landing", label: msg("Landing Page") },
  { id: "deck", label: msg("Slide Deck") },
  { id: "brand", label: msg("Brand Identity & Logo") },
  { id: "components", label: msg("UI Component Kit") },
  { id: "motion", label: msg("Motion / Interactive") },
] as const;

const BRIEF_MOODS = [
  {
    id: "editorial",
    label: msg("Editorial Minimal"),
    detail: msg("Calm neutral canvas, generous spacing, refined serif/sans hierarchy."),
  },
  {
    id: "tactile-dark",
    label: msg("Tactile Dark"),
    detail: msg("Deep matte dark surfaces, razor-thin borders, crisp tabular metrics."),
  },
  {
    id: "liquid-glass",
    label: msg("Liquid Glass"),
    detail: msg("Frosted translucent layers, soft edge sheen, floating pill chrome."),
  },
  {
    id: "swiss-grid",
    label: msg("Swiss Grid"),
    detail: msg("Strict typographic alignment, high contrast, disciplined asymmetric grid."),
  },
  {
    id: "warm-craft",
    label: msg("Warm Craft"),
    detail: msg("Warm stone paper tones, understated ink contrast, human editorial warmth."),
  },
  {
    id: "technical",
    label: msg("Technical Studio"),
    detail: msg("Precision engineering aesthetic, monospace labels, clean data density."),
  },
] as const;

const TEMPLATE_DIRECTIONS = [
  { id: "minimal", label: msg("Minimal"), clause: "Keep the layout calm, spacious, and minimal." },
  {
    id: "editorial",
    label: msg("Editorial"),
    clause: "Use editorial typography hierarchy and strong visual rhythm.",
  },
  {
    id: "interactive",
    label: msg("Interactive"),
    clause: "Include responsive interactive states and crisp micro-interactions.",
  },
  {
    id: "high-contrast",
    label: msg("High contrast"),
    clause: "Prioritize sharp contrast and unmistakable focal hierarchy.",
  },
  {
    id: "mobile-first",
    label: msg("Mobile-first"),
    clause: "Optimize cleanly for both 390px mobile and desktop viewports.",
  },
] as const;

const MEMORY_SNIPPETS = [
  {
    id: "voice",
    label: msg("Brand voice"),
    snippet:
      "## Brand Voice\n- Concise, direct, and confident product copy.\n- Avoid generic filler headlines.",
  },
  {
    id: "type",
    label: msg("Typography"),
    snippet:
      "## Typography\n- Crisp geometric sans for UI, refined serif or display sans for heroes.\n- Tabular numerals for metrics and tables.",
  },
  {
    id: "color",
    label: msg("Color & contrast"),
    snippet:
      "## Color & Contrast\n- Restrained neutral canvas with one intentional primary accent.\n- Meet WCAG AA contrast on all body text and controls.",
  },
  {
    id: "layout",
    label: msg("Layout & density"),
    snippet:
      "## Layout & Density\n- Generous whitespace, consistent 4px/8px rhythm, and clean alignment.\n- Keep primary actions visible without visual clutter.",
  },
  {
    id: "avoid",
    label: msg("Avoid"),
    snippet:
      "## Avoid\n- Avoid generic rainbow gradients, stock cliché copy, or overloaded dashboards.",
  },
] as const;

function buildRepoTokensContextBlock(tokens: StudioRepoTokens): string {
  const lines = [`Match the active codebase's design system (${tokens.workspaceName}):`];
  if (tokens.stack.length > 0) {
    lines.push(`- UI Stack: ${tokens.stack.join(", ")}`);
  }
  if (tokens.colors.length > 0) {
    lines.push(
      `- Color Tokens: ${tokens.colors
        .slice(0, 12)
        .map((c) => `${c.name}: ${c.value}`)
        .join(", ")}`,
    );
  }
  if (tokens.fonts.length > 0) {
    lines.push(`- Typography: ${tokens.fonts.join(", ")}`);
  }
  if (tokens.radii.length > 0) {
    lines.push(
      `- Radii: ${tokens.radii
        .slice(0, 4)
        .map((r) => `${r.name}: ${r.value}`)
        .join(", ")}`,
    );
  }
  return lines.join("\n");
}

export function OpenDesignToolboxDialog({
  open,
  onOpenChange,
  initialTab = "templates",
  environmentId,
  workspaceCwd,
  studio,
  catalog,
  repoTokens,
  repoTokensLoading,
  loading,
  onRefreshCatalog,
  onScanRepoTokens,
  onCreateSystemFromRepo,
  onReconnectDaemon,
  onCatalogUpdate,
  onUsePrompt,
  onOpenDesignSystems,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialTab?: ToolboxTab;
  readonly environmentId: EnvironmentId;
  readonly workspaceCwd: string | null;
  readonly studio: StudioState;
  readonly catalog: OpenDesignCatalogData;
  readonly repoTokens: StudioRepoTokens | null;
  readonly repoTokensLoading: boolean;
  readonly loading: boolean;
  readonly onRefreshCatalog: () => void;
  readonly onScanRepoTokens: () => void;
  readonly onCreateSystemFromRepo?: ((tokens: StudioRepoTokens) => Promise<void>) | undefined;
  readonly onReconnectDaemon: () => void;
  readonly onCatalogUpdate: (next: Partial<OpenDesignCatalogData>) => void;
  readonly onUsePrompt: (prompt: string) => void;
  readonly onOpenDesignSystems?: (() => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="w-full max-w-5xl overflow-hidden">
        {open ? (
          <ToolboxDialogBody
            key={initialTab}
            initialTab={initialTab}
            environmentId={environmentId}
            workspaceCwd={workspaceCwd}
            studio={studio}
            catalog={catalog}
            repoTokens={repoTokens}
            repoTokensLoading={repoTokensLoading}
            loading={loading}
            onRefreshCatalog={onRefreshCatalog}
            onScanRepoTokens={onScanRepoTokens}
            onCreateSystemFromRepo={onCreateSystemFromRepo}
            onReconnectDaemon={onReconnectDaemon}
            onCatalogUpdate={onCatalogUpdate}
            onUsePrompt={onUsePrompt}
            onOpenDesignSystems={onOpenDesignSystems}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function ToolboxDialogBody({
  initialTab,
  environmentId,
  workspaceCwd,
  studio,
  catalog,
  repoTokens,
  repoTokensLoading,
  loading,
  onRefreshCatalog,
  onScanRepoTokens,
  onCreateSystemFromRepo,
  onReconnectDaemon,
  onCatalogUpdate,
  onUsePrompt,
  onOpenDesignSystems,
  onClose,
}: {
  readonly initialTab: ToolboxTab;
  readonly environmentId: EnvironmentId;
  readonly workspaceCwd: string | null;
  readonly studio: StudioState;
  readonly catalog: OpenDesignCatalogData;
  readonly repoTokens: StudioRepoTokens | null;
  readonly repoTokensLoading: boolean;
  readonly loading: boolean;
  readonly onRefreshCatalog: () => void;
  readonly onScanRepoTokens: () => void;
  readonly onCreateSystemFromRepo?: ((tokens: StudioRepoTokens) => Promise<void>) | undefined;
  readonly onReconnectDaemon: () => void;
  readonly onCatalogUpdate: (next: Partial<OpenDesignCatalogData>) => void;
  readonly onUsePrompt: (prompt: string) => void;
  readonly onOpenDesignSystems?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const runStudio = useAtomCommand(serverEnvironment.openDesignStudio, { reportFailure: false });
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<ToolboxTab>(initialTab);
  const [briefDeliverable, setBriefDeliverable] = useState<string>("prototype");
  const [briefMood, setBriefMood] = useState<string>("editorial");
  const [briefGoal, setBriefGoal] = useState("");
  const [briefAudience, setBriefAudience] = useState("");
  const [briefIncludeRepoTokens, setBriefIncludeRepoTokens] = useState(true);
  const [savingRepoSystem, setSavingRepoSystem] = useState(false);
  const [copiedSwatch, setCopiedSwatch] = useState<string | null>(null);

  const [templateQuery, setTemplateQuery] = useState("");
  const [templateCategory, setTemplateCategory] = useState("all");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [templateBrief, setTemplateBrief] = useState("");
  const [selectedDirections, setSelectedDirections] = useState<ReadonlyArray<string>>([]);
  const [favoriteTemplateIds, setFavoriteTemplateIds] = useState<ReadonlyArray<string>>(() =>
    readFavoriteTemplates(),
  );

  const [skillQuery, setSkillQuery] = useState("");
  const [skillCategory, setSkillCategory] = useState("all");
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [stagedSkillIds, setStagedSkillIds] = useState<ReadonlyArray<string>>([]);
  const [favoriteSkillIds, setFavoriteSkillIds] = useState<ReadonlyArray<string>>(() =>
    readFavoriteSkills(),
  );

  const [memoryEnabledDraft, setMemoryEnabledDraft] = useState<boolean | null>(null);
  const [memoryIndexDraft, setMemoryIndexDraft] = useState<string | null>(null);
  const [savingMemory, setSavingMemory] = useState(false);

  const effectiveMemoryEnabled = memoryEnabledDraft ?? catalog.memory?.enabled ?? true;
  const effectiveMemoryIndex = memoryIndexDraft ?? catalog.memory?.index ?? "";
  const memoryDirty =
    (memoryEnabledDraft !== null && memoryEnabledDraft !== (catalog.memory?.enabled ?? true)) ||
    (memoryIndexDraft !== null && memoryIndexDraft !== (catalog.memory?.index ?? ""));

  const favoriteTemplateSet = new Set(favoriteTemplateIds);
  const favoriteSkillSet = new Set(favoriteSkillIds);
  const stagedSkillSet = new Set(stagedSkillIds);

  const toggleFavoriteTemplate = (id: string) => {
    setFavoriteTemplateIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev];
      saveFavoriteTemplates(next);
      return next;
    });
  };

  const toggleFavoriteSkill = (id: string) => {
    setFavoriteSkillIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev];
      saveFavoriteSkills(next);
      return next;
    });
  };

  const toggleStageSkill = (id: string) => {
    setStagedSkillIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleDirection = (id: string) => {
    setSelectedDirections((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const templateCategories = [
    "all",
    ...(favoriteTemplateIds.length > 0 ? ["saved"] : []),
    ...[...new Set(catalog.templates.map((t) => t.category))].sort((a, b) => a.localeCompare(b)),
  ];
  const skillCategories = [
    "all",
    ...(favoriteSkillIds.length > 0 ? ["saved"] : []),
    ...[...new Set(catalog.skills.map((s) => s.category))].sort((a, b) => a.localeCompare(b)),
  ];

  const templateNeedle = templateQuery.trim().toLowerCase();
  const filteredTemplates = catalog.templates.filter((item) => {
    if (templateCategory === "saved") {
      if (!favoriteTemplateSet.has(item.id)) return false;
    } else if (templateCategory !== "all" && item.category !== templateCategory) {
      return false;
    }
    if (!templateNeedle) return true;
    return [item.name, item.id, item.category, item.description ?? ""].some((field) =>
      field.toLowerCase().includes(templateNeedle),
    );
  });

  const skillNeedle = skillQuery.trim().toLowerCase();
  const filteredSkills = catalog.skills.filter((item) => {
    if (skillCategory === "saved") {
      if (!favoriteSkillSet.has(item.id)) return false;
    } else if (skillCategory !== "all" && item.category !== skillCategory) {
      return false;
    }
    if (!skillNeedle) return true;
    return [item.name, item.id, item.category, item.description ?? ""].some((field) =>
      field.toLowerCase().includes(skillNeedle),
    );
  });

  const activeTemplate =
    filteredTemplates.find((item) => item.id === selectedTemplateId) ??
    filteredTemplates[0] ??
    null;
  const activeSkill =
    filteredSkills.find((item) => item.id === selectedSkillId) ?? filteredSkills[0] ?? null;

  const launchCreativeBrief = () => {
    const deliverable =
      BRIEF_DELIVERABLES.find((d) => d.id === briefDeliverable) ?? BRIEF_DELIVERABLES[0];
    const mood = BRIEF_MOODS.find((item) => item.id === briefMood) ?? BRIEF_MOODS[0];
    const lines = [
      `Design a high-craft ${m(deliverable.label)}.`,
      `Visual Direction: ${m(mood.label)} (${m(mood.detail)})`,
      ...(briefGoal.trim() ? [`Goal & Content: ${briefGoal.trim()}`] : []),
      ...(briefAudience.trim() ? [`Target Audience: ${briefAudience.trim()}`] : []),
      ...(briefIncludeRepoTokens && repoTokens
        ? ["", buildRepoTokensContextBlock(repoTokens)]
        : []),
    ];
    onUsePrompt(lines.join("\n"));
    toastManager.add({
      type: "success",
      title: gt("Creative brief loaded into composer"),
      description: m(deliverable.label),
    });
    onClose();
  };

  const launchTemplate = (template: StudioTemplateItem) => {
    const customBrief = templateBrief.trim();
    const directionClauses = TEMPLATE_DIRECTIONS.filter((dir) =>
      selectedDirections.includes(dir.id),
    ).map((dir) => dir.clause);
    const parts = [
      `Start from the "${template.name}" Open Design template (${template.id}).`,
      ...(customBrief ? [`Project brief: ${customBrief}`] : []),
      ...(directionClauses.length > 0 ? [`Visual direction: ${directionClauses.join(" ")}`] : []),
      ...(customBrief
        ? []
        : ["Adapt it cleanly to my project and ask only essential clarifying details if needed."]),
    ];
    onUsePrompt(parts.join("\n"));
    toastManager.add({
      type: "success",
      title: gt("Template loaded into composer"),
      description: template.name,
    });
    onClose();
  };

  const insertStagedSkills = () => {
    if (stagedSkillIds.length === 0) return;
    const prefix = stagedSkillIds.map((id) => `$${id}`).join(" ") + " ";
    onUsePrompt(prefix);
    toastManager.add({
      type: "success",
      title: gt("Inserted {count} skill(s)", { count: stagedSkillIds.length }),
      description: stagedSkillIds.map((id) => `$${id}`).join(", "),
    });
    setStagedSkillIds([]);
    onClose();
  };

  const handleSaveMemory = async () => {
    setSavingMemory(true);
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "saveMemory",
          cwd: workspaceCwd,
          memoryUpdate: {
            enabled: effectiveMemoryEnabled,
            index: effectiveMemoryIndex,
          },
        },
      });
      if (result._tag !== "Success" || result.value.error) {
        toastManager.add({
          type: "error",
          title: gt("Could not save Open Design memory"),
          description:
            result._tag === "Success"
              ? (result.value.error ?? gt("Daemon rejected the update."))
              : gt("Make sure the Open Design engine is connected."),
        });
        return;
      }
      if (result.value.memory) {
        onCatalogUpdate({ memory: result.value.memory });
      }
      setMemoryEnabledDraft(null);
      setMemoryIndexDraft(null);
      toastManager.add({
        type: "success",
        title: gt("Design memory saved"),
        description: gt("Updated persistent preferences for future Open Design turns."),
      });
    } finally {
      setSavingMemory(false);
    }
  };

  const handleWorkbenchKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && tab === "memory") {
      event.preventDefault();
      if (memoryDirty && !savingMemory) void handleSaveMemory();
      return;
    }
    const target = event.target as HTMLElement | null;
    const inField =
      target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
    if (event.key === "/" && !inField && (tab === "templates" || tab === "skills")) {
      event.preventDefault();
      searchInputRef.current?.focus();
      return;
    }
    if (inField && target !== searchInputRef.current) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const delta = event.key === "ArrowDown" ? 1 : -1;
      if (tab === "templates" && filteredTemplates.length > 0) {
        event.preventDefault();
        const idx = activeTemplate
          ? filteredTemplates.findIndex((item) => item.id === activeTemplate.id)
          : -1;
        const nextIdx = (idx + delta + filteredTemplates.length) % filteredTemplates.length;
        const next = filteredTemplates[nextIdx];
        if (next) setSelectedTemplateId(next.id);
      } else if (tab === "skills" && filteredSkills.length > 0) {
        event.preventDefault();
        const idx = activeSkill
          ? filteredSkills.findIndex((item) => item.id === activeSkill.id)
          : -1;
        const nextIdx = (idx + delta + filteredSkills.length) % filteredSkills.length;
        const next = filteredSkills[nextIdx];
        if (next) setSelectedSkillId(next.id);
      }
    }
  };

  const statusDotClass =
    studio.status === "connected"
      ? "bg-success od-status-live"
      : studio.status === "connecting"
        ? "animate-pulse bg-warning"
        : "bg-destructive";

  const navItems: ReadonlyArray<{
    readonly id: ToolboxTab;
    readonly label: string;
    readonly meta: string | null;
    readonly dotClass?: string;
    readonly icon: typeof LayoutGridIcon;
  }> = [
    {
      id: "brief",
      label: gt("Creative Brief"),
      meta: null,
      icon: FilePenLineIcon,
    },
    {
      id: "codebase",
      label: gt("Codebase Sync"),
      meta: repoTokens && repoTokens.colors.length > 0 ? String(repoTokens.colors.length) : null,
      icon: Code2Icon,
    },
    {
      id: "templates",
      label: gt("Templates"),
      meta: catalog.templates.length > 0 ? String(catalog.templates.length) : null,
      icon: LayoutGridIcon,
    },
    {
      id: "skills",
      label: gt("Skills"),
      meta:
        stagedSkillIds.length > 0
          ? `${stagedSkillIds.length} staged`
          : catalog.skills.length > 0
            ? String(catalog.skills.length)
            : null,
      icon: BookOpenIcon,
    },
    {
      id: "memory",
      label: gt("Memory"),
      meta: catalog.memory ? String(catalog.memory.entryCount) : null,
      dotClass: memoryDirty
        ? "bg-warning"
        : effectiveMemoryEnabled
          ? "bg-success"
          : "bg-muted-foreground/40",
      icon: BrainIcon,
    },
    {
      id: "engine",
      label: gt("Engine & Cloud"),
      meta: null,
      dotClass: statusDotClass,
      icon: CpuIcon,
    },
  ];

  const activeSearchValue = tab === "templates" ? templateQuery : skillQuery;
  const activeSearchPlaceholder =
    tab === "templates"
      ? gt("Search {count} starter templates (press / to focus)...", {
          count: catalog.templates.length,
        })
      : gt("Search {count} design skills (press / to focus)...", {
          count: catalog.skills.length,
        });

  return (
    <div
      onKeyDown={handleWorkbenchKeyDown}
      className="flex h-136 max-h-[82vh] flex-col overflow-hidden sm:flex-row"
    >
      {/* Open Design Neutral Navigation Rail with Signature Studio Emerald Indicator */}
      <aside className="flex shrink-0 flex-col border-b border-border/70 bg-muted/25 sm:w-52 sm:border-r sm:border-b-0">
        <div className="border-b border-border/60 px-3.5 py-3">
          <div className="flex items-center gap-2">
            <span className={cn("size-2 shrink-0 rounded-full", statusDotClass)} />
            <DialogTitle>
              <T>Open Design</T>
            </DialogTitle>
          </div>
          <DialogDescription>
            {studio.version
              ? gt("Studio engine v{version}", { version: studio.version })
              : gt("Embedded design studio")}
          </DialogDescription>
        </div>

        <nav className="flex flex-row gap-1 overflow-x-auto p-2 sm:flex-1 sm:flex-col sm:overflow-visible">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  if (item.id === "codebase" && !repoTokens && !repoTokensLoading) {
                    onScanRepoTokens();
                  }
                }}
                className={cn(
                  "od-pressable group relative flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium sm:w-full",
                  active
                    ? "bg-success/12 text-foreground"
                    : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                )}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="od-pop-in hidden h-4 w-0.5 rounded-full bg-success sm:absolute sm:top-1/2 sm:left-0.5 sm:block sm:-translate-y-1/2"
                  />
                ) : null}
                <Icon className={cn("size-3.5 shrink-0", active && "text-success")} />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.dotClass ? (
                  <span className={cn("size-1.5 shrink-0 rounded-full", item.dotClass)} />
                ) : null}
                {item.meta ? (
                  <span className="rounded-xs bg-background/60 px-1.5 py-0.5 font-mono text-3xs tabular-nums text-muted-foreground">
                    {item.meta}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {onOpenDesignSystems ? (
          <div className="hidden border-t border-border/60 p-2 sm:block">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDesignSystems();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
            >
              <PaletteIcon className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                <T>Design Systems</T>
              </span>
              {studio.designSystems.length > 0 ? (
                <span className="font-mono text-3xs tabular-nums opacity-75">
                  {studio.designSystems.length}
                </span>
              ) : null}
              <ChevronRightIcon className="size-3.5 shrink-0 opacity-60" />
            </button>
          </div>
        ) : null}
      </aside>

      {/* Main Stage */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* Top Bar */}
        <div className="shrink-0 border-b border-border/70 px-4 pt-3 pb-2.5 pr-11">
          {tab === "templates" || tab === "skills" ? (
            <div className="flex items-center gap-2 border-b border-border/70 pb-1.5 transition-colors focus-within:border-success/60">
              <SearchIcon className="size-4 shrink-0 text-muted-foreground/60" />
              <input
                ref={searchInputRef}
                type="text"
                value={activeSearchValue}
                onChange={(event) => {
                  if (tab === "templates") setTemplateQuery(event.target.value);
                  else setSkillQuery(event.target.value);
                }}
                placeholder={activeSearchPlaceholder}
                className="h-6.5 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/65"
              />
              {activeSearchValue ? (
                <button
                  type="button"
                  aria-label={gt("Clear search")}
                  onClick={() => {
                    if (tab === "templates") setTemplateQuery("");
                    else setSkillQuery("");
                  }}
                  className="inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              ) : null}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={loading}
                      aria-label={gt("Refresh catalog")}
                      onClick={onRefreshCatalog}
                    />
                  }
                >
                  <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Refresh catalog")}</TooltipPopup>
              </Tooltip>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {tab === "brief" ? (
                    <T>Creative Brief Builder</T>
                  ) : tab === "codebase" ? (
                    <T>Codebase Design Token Sync</T>
                  ) : tab === "memory" ? (
                    <T>Persistent Design Memory</T>
                  ) : (
                    <T>Engine & Cloud</T>
                  )}
                </h3>
                <p className="text-2xs text-muted-foreground">
                  {tab === "brief" ? (
                    <T>
                      Shape deliverable, aesthetic direction, and codebase alignment before
                      generating.
                    </T>
                  ) : tab === "codebase" ? (
                    <T>
                      Extract live colors, typography, radii, and UI stack directly from your repo.
                    </T>
                  ) : tab === "memory" ? (
                    <T>Brand voice, typography tastes, and constraints shared across sessions.</T>
                  ) : (
                    <T>Embedded headless Open Design daemon and Cloud account status.</T>
                  )}
                </p>
              </div>
              {tab === "codebase" ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={repoTokensLoading}
                  onClick={onScanRepoTokens}
                >
                  <RefreshCwIcon className={cn("size-3.5", repoTokensLoading && "animate-spin")} />
                  <T>Rescan repo</T>
                </Button>
              ) : tab !== "brief" ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={loading}
                  onClick={onRefreshCatalog}
                >
                  <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
                  <T>Refresh</T>
                </Button>
              ) : null}
            </div>
          )}

          {tab === "templates" && templateCategories.length > 2 ? (
            <div className="mt-2.5 flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {templateCategories.slice(0, 14).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setTemplateCategory(cat)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs font-medium capitalize transition-colors",
                    templateCategory === cat
                      ? "bg-success/15 text-success"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  {cat === "saved" ? <StarIcon className="size-2.5 fill-current" /> : null}
                  {cat === "all" ? gt("All") : cat === "saved" ? gt("Saved") : cat}
                </button>
              ))}
            </div>
          ) : null}

          {tab === "skills" && skillCategories.length > 2 ? (
            <div className="mt-2.5 flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {skillCategories.slice(0, 14).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSkillCategory(cat)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs font-medium capitalize transition-colors",
                    skillCategory === cat
                      ? "bg-success/15 text-success"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  {cat === "saved" ? <StarIcon className="size-2.5 fill-current" /> : null}
                  {cat === "all" ? gt("All") : cat === "saved" ? gt("Saved") : cat}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Creative Brief Builder Pane */}
        {tab === "brief" ? (
          <div key="brief" className="od-view-enter flex min-h-0 flex-1 flex-col overflow-hidden">
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-4 p-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-foreground">
                    <T>1. Deliverable</T>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {BRIEF_DELIVERABLES.map((item) => {
                      const active = briefDeliverable === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setBriefDeliverable(item.id)}
                          className={cn(
                            "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                            active
                              ? "border-success/50 bg-success/15 text-success"
                              : "border-border/70 bg-card/50 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {m(item.label)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-foreground">
                    <T>2. Visual Direction</T>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {BRIEF_MOODS.map((mood) => {
                      const active = briefMood === mood.id;
                      return (
                        <button
                          key={mood.id}
                          type="button"
                          onClick={() => setBriefMood(mood.id)}
                          className={cn(
                            "od-pressable flex flex-col gap-1 rounded-xl border p-3 text-left",
                            active
                              ? "border-success/50 bg-success/10 text-foreground"
                              : "border-border/60 bg-card/40 text-muted-foreground hover:border-border hover:text-foreground",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-foreground">
                              {m(mood.label)}
                            </span>
                            {active ? <CheckIcon className="size-3.5 text-success" /> : null}
                          </div>
                          <span className="text-2xs leading-relaxed text-muted-foreground">
                            {m(mood.detail)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-foreground">
                      <T>3. What are we designing?</T>
                    </label>
                    <textarea
                      rows={3}
                      value={briefGoal}
                      onChange={(event) => setBriefGoal(event.target.value)}
                      placeholder={gt(
                        "e.g. A calmer portfolio analytics workspace with live holdings, performance chart, and alert rules...",
                      )}
                      className="w-full resize-none rounded-xl border border-border/70 bg-muted/15 p-2.5 text-xs text-foreground outline-none transition-colors focus:border-success/60 focus:bg-background"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-foreground">
                      <T>4. Audience & constraints (optional)</T>
                    </label>
                    <textarea
                      rows={3}
                      value={briefAudience}
                      onChange={(event) => setBriefAudience(event.target.value)}
                      placeholder={gt(
                        "e.g. Product founders on desktop + mobile, WCAG AA contrast, zero stock clichés...",
                      )}
                      className="w-full resize-none rounded-xl border border-border/70 bg-muted/15 p-2.5 text-xs text-foreground outline-none transition-colors focus:border-success/60 focus:bg-background"
                    />
                  </div>
                </div>

                {repoTokens && (repoTokens.colors.length > 0 || repoTokens.stack.length > 0) ? (
                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">
                        {gt("Align with {repo} codebase tokens & stack", {
                          repo: repoTokens.workspaceName,
                        })}
                      </div>
                      <p className="text-2xs text-muted-foreground">
                        {gt("{colors} colors · {fonts} fonts · {stack}", {
                          colors: repoTokens.colors.length,
                          fonts: repoTokens.fonts.length,
                          stack: repoTokens.stack.slice(0, 3).join(", ") || "Web",
                        })}
                      </p>
                    </div>
                    <Switch
                      size="sm"
                      checked={briefIncludeRepoTokens}
                      onCheckedChange={setBriefIncludeRepoTokens}
                    />
                  </label>
                ) : null}
              </div>
            </ScrollArea>

            <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/15 px-4 py-3">
              <span className="text-2xs text-muted-foreground">
                <T>Loads a structured Open Design brief into your composer.</T>
              </span>
              <Button type="button" size="sm" onClick={launchCreativeBrief}>
                <Wand2Icon className="size-3.5" />
                <T>Launch brief in composer</T>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Codebase Design Token Sync Pane */}
        {tab === "codebase" ? (
          <ScrollArea key="codebase" className="min-h-0 flex-1">
            <div className="od-view-enter space-y-4 p-4">
              {repoTokensLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" />
                  <T>Scanning workspace CSS variables, typography, and UI stack...</T>
                </div>
              ) : !repoTokens ? (
                <div className="space-y-3 rounded-xl border border-dashed border-border/70 bg-muted/15 p-8 text-center">
                  <Code2Icon className="mx-auto size-6 text-muted-foreground" />
                  <div className="text-xs font-medium text-foreground">
                    <T>Scan your active workspace to match its exact design language</T>
                  </div>
                  <p className="mx-auto max-w-md text-2xs text-muted-foreground">
                    <T>
                      Extracts CSS color tokens, font families, corner radii, and your UI framework
                      stack so Open Design creates native-feeling screens.
                    </T>
                  </p>
                  <Button type="button" size="xs" onClick={onScanRepoTokens}>
                    <RefreshCwIcon className="size-3.5" />
                    <T>Scan workspace tokens</T>
                  </Button>
                </div>
              ) : (
                <>
                  {/* Detected Stack & Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/50 p-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {repoTokens.workspaceName}
                        </span>
                        {repoTokens.sourceFiles.length > 0 ? (
                          <span className="rounded-xs bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
                            {repoTokens.sourceFiles[0]}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {repoTokens.stack.length > 0 ? (
                          repoTokens.stack.map((tech) => (
                            <span
                              key={tech}
                              className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-3xs font-medium text-success"
                            >
                              {tech}
                            </span>
                          ))
                        ) : (
                          <span className="text-2xs text-muted-foreground">
                            <T>No frontend framework detected in root package.json</T>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          onUsePrompt(buildRepoTokensContextBlock(repoTokens));
                          toastManager.add({
                            type: "success",
                            title: gt("Repo tokens injected into composer"),
                            description: repoTokens.workspaceName,
                          });
                          onClose();
                        }}
                      >
                        <SendIcon className="size-3" />
                        <T>Inject into prompt</T>
                      </Button>
                      {onCreateSystemFromRepo ? (
                        <Button
                          type="button"
                          size="xs"
                          disabled={savingRepoSystem}
                          onClick={() => {
                            setSavingRepoSystem(true);
                            void onCreateSystemFromRepo(repoTokens)
                              .then(() => onClose())
                              .finally(() => setSavingRepoSystem(false));
                          }}
                        >
                          {savingRepoSystem ? (
                            <Loader2Icon className="size-3 animate-spin" />
                          ) : (
                            <PaletteIcon className="size-3" />
                          )}
                          <T>Save as Open Design System</T>
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {/* Extracted Color Swatches */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">
                        <T>Extracted Color Tokens</T> ({repoTokens.colors.length})
                      </span>
                      <span className="text-3xs text-muted-foreground">
                        <T>Click any swatch to copy</T>
                      </span>
                    </div>
                    {repoTokens.colors.length === 0 ? (
                      <p className="rounded-lg border border-border/50 bg-muted/15 p-3 text-2xs text-muted-foreground">
                        <T>No CSS color custom properties found in standard stylesheet paths.</T>
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                        {repoTokens.colors.map((color) => {
                          const key = `${color.name}:${color.value}`;
                          const isCopied = copiedSwatch === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => {
                                void navigator.clipboard
                                  ?.writeText(`${color.name}: ${color.value};`)
                                  .then(() => {
                                    setCopiedSwatch(key);
                                    window.setTimeout(() => setCopiedSwatch(null), 1200);
                                  });
                              }}
                              className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 px-2.5 py-2 text-left transition-colors hover:border-border hover:bg-card"
                            >
                              <span
                                className="size-5 shrink-0 rounded-md border border-foreground/15"
                                style={{ backgroundColor: color.value }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-mono text-3xs font-medium text-foreground">
                                  {color.name}
                                </span>
                                <span className="block truncate font-mono text-3xs text-muted-foreground">
                                  {isCopied ? gt("Copied!") : color.value}
                                </span>
                              </span>
                              <CopyIcon className="size-3 shrink-0 text-muted-foreground/60" />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Fonts & Radii */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-border/60 bg-card/40 p-3">
                      <div className="text-xs font-semibold text-foreground">
                        <T>Typography</T>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {repoTokens.fonts.length > 0 ? (
                          repoTokens.fonts.map((font) => (
                            <span
                              key={font}
                              className="rounded-md border border-border/60 bg-background px-2 py-1 text-2xs font-medium text-foreground"
                            >
                              {font}
                            </span>
                          ))
                        ) : (
                          <span className="text-2xs text-muted-foreground">
                            <T>System defaults</T>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/60 bg-card/40 p-3">
                      <div className="text-xs font-semibold text-foreground">
                        <T>Corner Radii</T>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {repoTokens.radii.length > 0 ? (
                          repoTokens.radii.map((radius) => (
                            <span
                              key={radius.name}
                              className="rounded-md border border-border/60 bg-background px-2 py-1 font-mono text-2xs text-foreground"
                            >
                              {radius.name}: {radius.value}
                            </span>
                          ))
                        ) : (
                          <span className="text-2xs text-muted-foreground">
                            <T>No radius tokens found</T>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </ScrollArea>
        ) : null}

        {/* Templates Master-Detail Workbench */}
        {tab === "templates" ? (
          <div
            key="templates"
            className="od-view-enter flex min-h-0 flex-1 divide-x divide-border/60 overflow-hidden"
          >
            <ScrollArea className="min-h-0 flex-1">
              {loading && catalog.templates.length === 0 ? (
                <div className="p-10 text-center text-xs text-muted-foreground">
                  <T>Loading starter templates from the headless engine...</T>
                </div>
              ) : filteredTemplates.length === 0 ? (
                <div className="space-y-2 p-10 text-center text-xs text-muted-foreground">
                  <p>
                    <T>No templates match your filter.</T>
                  </p>
                  {templateQuery || templateCategory !== "all" ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setTemplateQuery("");
                        setTemplateCategory("all");
                      }}
                    >
                      <T>Reset filter</T>
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-1 p-2.5">
                  {filteredTemplates.map((template) => {
                    const selected = activeTemplate?.id === template.id;
                    const starred = favoriteTemplateSet.has(template.id);
                    return (
                      <div
                        key={template.id}
                        className={cn(
                          "group/row flex items-start gap-2 rounded-lg border px-3 py-2 transition-colors",
                          selected
                            ? "border-success/40 bg-success/8"
                            : "border-transparent hover:bg-foreground/5",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedTemplateId(template.id)}
                          onDoubleClick={() => launchTemplate(template)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {template.name}
                            </span>
                            <span className="shrink-0 rounded-xs bg-muted/80 px-1.5 py-0.5 text-3xs font-medium text-muted-foreground capitalize">
                              {template.category}
                            </span>
                          </div>
                          {template.description ? (
                            <p className="mt-0.5 line-clamp-1 text-2xs text-muted-foreground">
                              {template.description}
                            </p>
                          ) : null}
                        </button>
                        <button
                          type="button"
                          aria-label={starred ? gt("Remove favorite") : gt("Save template")}
                          onClick={() => toggleFavoriteTemplate(template.id)}
                          className={cn(
                            "mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-colors",
                            starred
                              ? "text-warning"
                              : "text-muted-foreground/40 opacity-0 hover:text-foreground group-hover/row:opacity-100",
                          )}
                        >
                          <StarIcon className={cn("size-3.5", starred && "fill-current")} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>

            {/* Right Template Brief Inspector */}
            {activeTemplate ? (
              <div className="hidden w-80 shrink-0 flex-col bg-muted/15 sm:flex">
                <ScrollArea className="min-h-0 flex-1">
                  <div className="space-y-3.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block rounded-full bg-success/12 px-2 py-0.5 text-3xs font-medium text-success capitalize">
                          {activeTemplate.category}
                        </span>
                        <h4 className="mt-1.5 text-sm font-semibold text-foreground">
                          {activeTemplate.name}
                        </h4>
                        <div className="mt-0.5 truncate font-mono text-3xs text-muted-foreground">
                          {activeTemplate.id}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={
                          favoriteTemplateSet.has(activeTemplate.id)
                            ? gt("Remove favorite")
                            : gt("Save template")
                        }
                        onClick={() => toggleFavoriteTemplate(activeTemplate.id)}
                        className={cn(
                          "inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border/60 transition-colors",
                          favoriteTemplateSet.has(activeTemplate.id)
                            ? "bg-warning/10 text-warning"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <StarIcon
                          className={cn(
                            "size-3.5",
                            favoriteTemplateSet.has(activeTemplate.id) && "fill-current",
                          )}
                        />
                      </button>
                    </div>

                    {activeTemplate.description ? (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {activeTemplate.description}
                      </p>
                    ) : null}

                    <div className="space-y-1.5 border-t border-border/50 pt-3">
                      <label className="block text-2xs font-medium text-foreground">
                        <T>Customize brief (optional)</T>
                      </label>
                      <textarea
                        rows={3}
                        value={templateBrief}
                        onChange={(event) => setTemplateBrief(event.target.value)}
                        placeholder={gt(
                          "Describe your product, audience, or content to tailor this template...",
                        )}
                        className="w-full resize-none rounded-lg border border-border/70 bg-background p-2.5 text-xs text-foreground outline-none transition-colors focus:border-success/60"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-2xs font-medium text-muted-foreground">
                        <T>Visual direction</T>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {TEMPLATE_DIRECTIONS.map((dir) => {
                          const active = selectedDirections.includes(dir.id);
                          return (
                            <button
                              key={dir.id}
                              type="button"
                              onClick={() => toggleDirection(dir.id)}
                              className={cn(
                                "rounded-full border px-2.5 py-0.5 text-2xs font-medium transition-colors",
                                active
                                  ? "border-success/50 bg-success/15 text-success"
                                  : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {active ? "✓ " : "+ "}
                              {m(dir.label)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </ScrollArea>

                <div className="border-t border-border/60 bg-background/60 p-3">
                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    onClick={() => launchTemplate(activeTemplate)}
                  >
                    <Wand2Icon className="size-3.5" />
                    <T>Launch template in composer</T>
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Skills Master-Detail Workbench + Multi-Skill Staging Bar */}
        {tab === "skills" ? (
          <div key="skills" className="od-view-enter flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex min-h-0 flex-1 divide-x divide-border/60 overflow-hidden">
              <ScrollArea className="min-h-0 flex-1">
                {loading && catalog.skills.length === 0 ? (
                  <div className="p-10 text-center text-xs text-muted-foreground">
                    <T>Loading design skills from the headless engine...</T>
                  </div>
                ) : filteredSkills.length === 0 ? (
                  <div className="space-y-2 p-10 text-center text-xs text-muted-foreground">
                    <p>
                      <T>No skills match your filter.</T>
                    </p>
                    {skillQuery || skillCategory !== "all" ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setSkillQuery("");
                          setSkillCategory("all");
                        }}
                      >
                        <T>Reset filter</T>
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-1 p-2.5">
                    {filteredSkills.map((skill) => {
                      const selected = activeSkill?.id === skill.id;
                      const staged = stagedSkillSet.has(skill.id);
                      const starred = favoriteSkillSet.has(skill.id);
                      return (
                        <div
                          key={skill.id}
                          className={cn(
                            "group/row flex items-start gap-2 rounded-lg border px-3 py-2 transition-colors",
                            selected
                              ? "border-success/40 bg-success/8"
                              : "border-transparent hover:bg-foreground/5",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedSkillId(skill.id)}
                            onDoubleClick={() => toggleStageSkill(skill.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-2">
                              <span className="truncate text-xs font-semibold text-foreground">
                                {skill.name}
                              </span>
                              <span className="shrink-0 rounded-xs bg-muted/80 px-1.5 py-0.5 text-3xs font-medium text-muted-foreground capitalize">
                                {skill.category}
                              </span>
                              {staged ? (
                                <span className="shrink-0 rounded-full bg-success/15 px-1.5 py-0.5 text-3xs font-medium text-success">
                                  <T>Staged</T>
                                </span>
                              ) : null}
                            </div>
                            {skill.description ? (
                              <p className="mt-0.5 line-clamp-1 text-2xs text-muted-foreground">
                                {skill.description}
                              </p>
                            ) : null}
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              aria-label={staged ? gt("Unstage skill") : gt("Stage skill")}
                              onClick={() => toggleStageSkill(skill.id)}
                              className={cn(
                                "inline-flex size-6 items-center justify-center rounded-md transition-colors",
                                staged
                                  ? "bg-success/15 text-success"
                                  : "text-muted-foreground/60 opacity-0 hover:bg-muted hover:text-foreground group-hover/row:opacity-100",
                              )}
                            >
                              {staged ? (
                                <CheckIcon className="size-3.5" />
                              ) : (
                                <PlusIcon className="size-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label={starred ? gt("Remove favorite") : gt("Save skill")}
                              onClick={() => toggleFavoriteSkill(skill.id)}
                              className={cn(
                                "inline-flex size-6 items-center justify-center rounded-md transition-colors",
                                starred
                                  ? "text-warning"
                                  : "text-muted-foreground/40 opacity-0 hover:text-foreground group-hover/row:opacity-100",
                              )}
                            >
                              <StarIcon className={cn("size-3.5", starred && "fill-current")} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </ScrollArea>

              {/* Right Skill Inspector */}
              {activeSkill ? (
                <div className="hidden w-80 shrink-0 flex-col bg-muted/15 sm:flex">
                  <ScrollArea className="min-h-0 flex-1">
                    <div className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="inline-block rounded-full bg-success/12 px-2 py-0.5 text-3xs font-medium text-success capitalize">
                            {activeSkill.category}
                          </span>
                          <h4 className="mt-1.5 text-sm font-semibold text-foreground">
                            {activeSkill.name}
                          </h4>
                          <div className="mt-1 inline-flex items-center rounded-md border border-border/60 bg-background px-2 py-0.5 font-mono text-2xs text-success">
                            ${activeSkill.id}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={
                            favoriteSkillSet.has(activeSkill.id)
                              ? gt("Remove favorite")
                              : gt("Save skill")
                          }
                          onClick={() => toggleFavoriteSkill(activeSkill.id)}
                          className={cn(
                            "inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border/60 transition-colors",
                            favoriteSkillSet.has(activeSkill.id)
                              ? "bg-warning/10 text-warning"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <StarIcon
                            className={cn(
                              "size-3.5",
                              favoriteSkillSet.has(activeSkill.id) && "fill-current",
                            )}
                          />
                        </button>
                      </div>

                      {activeSkill.description ? (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {activeSkill.description}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          <T>Invoke this skill in your prompt to guide Open Design's workflow.</T>
                        </p>
                      )}

                      <p className="rounded-lg border border-border/50 bg-background/60 p-2.5 text-2xs text-muted-foreground">
                        <T>
                          Tip: Stage multiple complementary skills to combine workflows in a single
                          turn, or insert right away.
                        </T>
                      </p>
                    </div>
                  </ScrollArea>

                  <div className="flex flex-col gap-1.5 border-t border-border/60 bg-background/60 p-3">
                    <Button
                      type="button"
                      size="sm"
                      variant={stagedSkillSet.has(activeSkill.id) ? "secondary" : "outline"}
                      className="w-full"
                      onClick={() => toggleStageSkill(activeSkill.id)}
                    >
                      {stagedSkillSet.has(activeSkill.id) ? (
                        <>
                          <CheckIcon className="size-3.5" />
                          <T>Staged for turn</T>
                        </>
                      ) : (
                        <>
                          <PlusIcon className="size-3.5" />
                          <T>Stage skill</T>
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="w-full"
                      onClick={() => {
                        onUsePrompt(`$${activeSkill.id} `);
                        toastManager.add({
                          type: "success",
                          title: gt("Skill inserted"),
                          description: `$${activeSkill.id}`,
                        });
                        onClose();
                      }}
                    >
                      <SendIcon className="size-3.5" />
                      <T>Insert now</T>
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Live Multi-Skill Staging Footer */}
            {stagedSkillIds.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/35 px-4 py-2.5">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="text-2xs font-medium text-muted-foreground">
                    <T>Staged:</T>
                  </span>
                  {stagedSkillIds.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/12 px-2 py-0.5 font-mono text-2xs text-success"
                    >
                      <span>${id}</span>
                      <button
                        type="button"
                        aria-label={gt("Remove {id}", { id })}
                        onClick={() => toggleStageSkill(id)}
                        className="opacity-70 hover:opacity-100"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setStagedSkillIds([])}
                  >
                    <T>Clear</T>
                  </Button>
                  <Button type="button" size="xs" onClick={insertStagedSkills}>
                    <SendIcon className="size-3" />
                    {gt("Insert all ({count})", { count: stagedSkillIds.length })}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Guided Persistent Memory Pane */}
        {tab === "memory" ? (
          <div key="memory" className="od-view-enter flex min-h-0 flex-1 flex-col gap-3 p-4">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/25 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <T>Inject memory on Open Design turns</T>
                  <span
                    className={cn(
                      "rounded-xs px-1.5 py-0.5 text-3xs font-medium",
                      effectiveMemoryEnabled
                        ? "bg-success/15 text-success"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {effectiveMemoryEnabled ? <T>Active</T> : <T>Paused</T>}
                  </span>
                  {memoryDirty ? (
                    <span className="rounded-xs bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning">
                      <T>Unsaved</T>
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-2xs text-muted-foreground">
                  <T>Keeps typography preferences, brand colors, and visual rules consistent.</T>
                </p>
              </div>
              <Switch
                size="sm"
                checked={effectiveMemoryEnabled}
                onCheckedChange={(checked) => setMemoryEnabledDraft(checked)}
              />
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-2xs text-muted-foreground">
                <T>Add section:</T>
              </span>
              {MEMORY_SNIPPETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    const current = effectiveMemoryIndex.trimEnd();
                    const next = current ? `${current}\n\n${item.snippet}\n` : `${item.snippet}\n`;
                    setMemoryIndexDraft(next);
                  }}
                  className="rounded-full border border-border/60 bg-muted/35 px-2.5 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  + {m(item.label)}
                </button>
              ))}
            </div>

            <textarea
              value={effectiveMemoryIndex}
              onChange={(event) => setMemoryIndexDraft(event.target.value)}
              placeholder={gt(
                "Add persistent design preferences, typography tastes, brand rules, or layout constraints...",
              )}
              className="min-h-0 flex-1 resize-none rounded-lg border border-border/70 bg-muted/15 p-3 font-mono text-xs leading-relaxed text-foreground outline-none transition-colors focus:border-success/60 focus:bg-background"
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-2xs text-muted-foreground">
                {catalog.memory
                  ? gt("{count} saved memory entries · Cmd+S to save", {
                      count: catalog.memory.entryCount,
                    })
                  : gt("Connect the engine to inspect saved memory entries.")}
              </span>
              <div className="flex items-center gap-1.5">
                {memoryDirty ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setMemoryEnabledDraft(null);
                      setMemoryIndexDraft(null);
                    }}
                  >
                    <RotateCcwIcon className="size-3" />
                    <T>Reset</T>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  disabled={savingMemory || !memoryDirty}
                  onClick={() => void handleSaveMemory()}
                >
                  <SaveIcon className="size-3.5" />
                  {savingMemory ? <T>Saving...</T> : <T>Save memory</T>}
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Engine & Cloud Pane */}
        {tab === "engine" ? (
          <ScrollArea key="engine" className="min-h-0 flex-1">
            <div className="od-view-enter space-y-3 p-4">
              <div className="rounded-xl border border-border/70 bg-card/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={cn("size-2 rounded-full", statusDotClass)} />
                    <span className="text-xs font-semibold text-foreground">
                      <T>Embedded Headless Engine</T>
                    </span>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-3xs font-medium",
                      studio.status === "connected"
                        ? "bg-success/15 text-success"
                        : studio.status === "connecting"
                          ? "bg-warning/15 text-warning"
                          : "bg-destructive/15 text-destructive",
                    )}
                  >
                    <CheckCircle2Icon className="size-3" />
                    {studio.status === "connected" ? (
                      <T>Connected</T>
                    ) : studio.status === "connecting" ? (
                      <T>Connecting</T>
                    ) : (
                      <T>Disconnected</T>
                    )}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Version</T>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {studio.version ? `v${studio.version}` : "headless"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Design Systems</T>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                      {studio.designSystems.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Templates</T>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                      {catalog.templates.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Skills</T>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                      {catalog.skills.length}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-2xs text-muted-foreground">
                  <span className="truncate font-mono">
                    {studio.daemonUrl ?? gt("Local headless daemon")}
                  </span>
                  <Button type="button" size="xs" variant="outline" onClick={onReconnectDaemon}>
                    <RefreshCwIcon className="size-3" />
                    <T>Reconnect</T>
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-border/70 bg-card/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CloudIcon className="size-4 text-muted-foreground" />
                    <span className="text-xs font-semibold text-foreground">
                      <T>Open Design Cloud</T>
                    </span>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-3xs font-medium",
                      catalog.cloudAccount?.authenticated
                        ? "bg-success/15 text-success"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {catalog.cloudAccount?.authenticated ? (
                      <T>Authenticated</T>
                    ) : (
                      <T>Not signed in</T>
                    )}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Plan</T>
                    </div>
                    <div className="mt-0.5 text-xs font-semibold text-foreground capitalize">
                      {catalog.cloudAccount?.plan ?? gt("Local / Custom")}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Credit Balance</T>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                      {catalog.cloudAccount?.balanceUsd
                        ? `$${catalog.cloudAccount.balanceUsd}`
                        : gt("N/A")}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/80 p-2.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>Cloud Models</T>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                      {catalog.cloudAccount?.modelCount ?? 0}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </ScrollArea>
        ) : null}
      </div>
    </div>
  );
}

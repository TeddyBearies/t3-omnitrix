import type {
  EnvironmentId,
  ProviderOptionChoice,
  ProviderOptionDescriptor,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, msg, useGT, useMessages } from "gt-react";
import {
  ActivityIcon,
  AudioLinesIcon,
  BookOpenIcon,
  BoxIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Code2Icon,
  CompassIcon,
  CopyIcon,
  CpuIcon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  LayersIcon,
  LayoutGridIcon,
  LayoutTemplateIcon,
  MessageSquareIcon,
  MonitorIcon,
  MusicIcon,
  PaletteIcon,
  PanelsTopLeftIcon,
  PlusIcon,
  PresentationIcon,
  RefreshCwIcon,
  ScanSearchIcon,
  SearchIcon,
  ShieldCheckIcon,
  VideoIcon,
  Wand2Icon,
  XIcon,
} from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from "react";

import { openUrlInPreview } from "~/browser/openFileInPreview";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { previewEnvironment } from "~/state/preview";
import { serverEnvironment } from "~/state/server";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { OpenDesignOutputReviewDialog } from "./OpenDesignOutputReviewDialog";
import { OpenDesignPreviewsPopover } from "./OpenDesignPreviewsPopover";
import {
  type StudioDesignSystemItem,
  type StudioPreviewItem,
  type StudioRepoTokens,
  type StudioState,
  formatPrimaryFontName,
  formatStudioPreviewSubtitle,
  readFavoriteDesignSystems,
  readOpenDesignAutoPreviewEnabled,
  readRecentDesignSystems,
  recordRecentDesignSystem,
  resolvePreviewableUrl,
  studioStateFromSnapshot,
  writeOpenDesignAutoPreviewEnabled,
} from "./OpenDesignStudioShared";
import {
  type CreateDesignSystemPayload,
  OpenDesignSystemBrowserDialog,
} from "./OpenDesignSystemBrowserDialog";
import {
  type OpenDesignCatalogData,
  OpenDesignToolboxDialog,
  type ToolboxTab,
} from "./OpenDesignToolboxDialog";
import { subscribeOpenDesignStudioSurface } from "./openDesignStudioBus";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

interface StarterItem {
  readonly label: string;
  readonly prompt: string;
}

const starters: Readonly<Record<string, readonly StarterItem[]>> = {
  auto: [
    {
      label: msg("Product landing page"),
      prompt:
        "Design a high-craft product landing page with a focused hero, clear value story, interactive showcase, and refined typography.",
    },
    {
      label: msg("Interactive prototype"),
      prompt:
        "Prototype an interactive dashboard workspace with clean navigation, realistic sample data, and responsive controls.",
    },
  ],
  prototype: [
    {
      label: msg("Product onboarding"),
      prompt:
        "Prototype a first-run experience for a budgeting app. Include account setup, one useful first action, and an empty state.",
    },
    {
      label: msg("Product detail page"),
      prompt:
        "Prototype a responsive product detail page with a media gallery, variant selection, and an accessible checkout action.",
    },
  ],
  "motion-design": [
    {
      label: msg("Animated product teaser"),
      prompt:
        "Create a 15-second product teaser with a strong opening, three timed scenes, and a restrained type treatment.",
    },
    {
      label: msg("Loading animation"),
      prompt:
        "Create a seamless two-second loading animation using three simple shapes. Include a reduced-motion alternative.",
    },
  ],
  deck: [
    {
      label: msg("Research presentation"),
      prompt:
        "Make a 10-minute research deck with a problem statement, objectives, three literature review slides, methodology, and a Gantt schedule. Use the supplied sources and flag any missing details.",
    },
    {
      label: msg("Project pitch"),
      prompt:
        "Make a concise pitch deck covering the audience, problem, proposed solution, evidence, and next decision.",
    },
  ],
  image: [
    {
      label: msg("Editorial poster"),
      prompt:
        "Design an editorial poster with a bold headline, a single central visual, and space for event details.",
    },
  ],
  document: [
    {
      label: msg("Project brief"),
      prompt: "Design a readable project brief with a summary, scope, milestones, and owners.",
    },
  ],
  hyperframes: [
    {
      label: msg("Animated chart"),
      prompt:
        "Build a HyperFrames animation that reveals a four-series chart over eight seconds with a clear legend and a readable final frame.",
    },
  ],
  "web-clone": [
    {
      label: msg("Rebuild an authorized site"),
      prompt:
        "Rebuild a site I have permission to reproduce. Ask for the source URL and which pages or interactions to include.",
    },
  ],
  video: [
    {
      label: msg("Product demo"),
      prompt:
        "Create a short product demo video with a recognizable opening shot, a single demonstration, and a closing action.",
    },
  ],
  audio: [
    {
      label: msg("Audio signature"),
      prompt: "Create a short audio signature with a distinct three-note motif and a clean ending.",
    },
  ],
  "live-artifact": [
    {
      label: msg("Refreshable dashboard"),
      prompt:
        "Create a live dashboard with a summary, filterable table, and clear last-refreshed time. Ask which data source to connect.",
    },
  ],
  webgl: [
    {
      label: msg("Interactive 3D scene"),
      prompt:
        "Build an interactive WebGL scene with orbit controls, a simple lighting setup, and a static fallback.",
    },
  ],
};

function SwatchStrip({ swatches }: { swatches: ReadonlyArray<string> }) {
  const uniqueSwatches = [...new Set(swatches)].slice(0, 4);
  if (uniqueSwatches.length === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center -space-x-1">
      {uniqueSwatches.map((color) => (
        <span
          key={color}
          className="size-2.5 rounded-full border border-background shadow-2xs"
          style={{ backgroundColor: color }}
        />
      ))}
    </span>
  );
}

function ProjectTypeIcon({ id }: { id: string | undefined }) {
  switch (id) {
    case "motion-design":
    case "hyperframes":
      return <FilmIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "deck":
      return <PresentationIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "image":
      return <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "document":
      return <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "web-clone":
      return <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "video":
      return <VideoIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "audio":
      return <MusicIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "live-artifact":
      return <ActivityIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "webgl":
      return <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    case "prototype":
      return <LayersIcon className="size-3.5 shrink-0 text-muted-foreground" />;
    default:
      return <LayoutTemplateIcon className="size-3.5 shrink-0 text-muted-foreground" />;
  }
}

function SessionModeIcon({ id }: { readonly id: string }) {
  if (id === "plan") return <CompassIcon className="size-3.5 shrink-0" />;
  if (id === "chat") return <MessageSquareIcon className="size-3.5 shrink-0" />;
  return <LayersIcon className="size-3.5 shrink-0" />;
}

function PreviewCardGlyph({ kind }: { readonly kind: StudioPreviewItem["kind"] }) {
  if (kind === "html") return <GlobeIcon className="size-3.5 text-info" />;
  if (kind === "image") return <ImageIcon className="size-3.5 text-success" />;
  if (kind === "video") return <VideoIcon className="size-3.5 text-foreground" />;
  if (kind === "audio") return <AudioLinesIcon className="size-3.5 text-foreground" />;
  if (kind === "pdf") return <FileTextIcon className="size-3.5 text-warning" />;
  return <FileCode2Icon className="size-3.5 text-muted-foreground" />;
}

function FilmstripPreviewCard({
  item,
  httpBaseUrl,
  onReview,
  onPin,
}: {
  readonly item: StudioPreviewItem;
  readonly httpBaseUrl: string | null;
  readonly onReview: () => void;
  readonly onPin: () => void;
}) {
  const gt = useGT();
  const [imageFailed, setImageFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const resolvedUrl = item.previewUrl ? resolvePreviewableUrl(item.previewUrl, httpBaseUrl) : null;
  const subtitle = formatStudioPreviewSubtitle(item);

  const handleCopy = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const target = resolvedUrl ?? item.absolutePath;
    if (!target) return;
    void navigator.clipboard?.writeText(target).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="od-card-lift group/preview-card relative flex w-40 shrink-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card/80 hover:border-border hover:bg-card hover:shadow-md">
      <button type="button" onClick={onReview} className="flex flex-1 flex-col text-left">
        <div className="relative flex h-20 w-full items-center justify-center overflow-hidden border-b border-border/50 bg-muted/35">
          {item.kind === "image" && resolvedUrl && !imageFailed ? (
            <img
              src={resolvedUrl}
              alt={item.title}
              loading="lazy"
              onError={() => setImageFailed(true)}
              className="max-h-full max-w-full object-contain p-2 transition-transform duration-200 ease-out group-hover/preview-card:scale-105 motion-reduce:transition-none"
            />
          ) : item.kind === "html" ? (
            <div className="flex h-full w-full flex-col bg-background/60 p-2">
              <div className="flex items-center gap-1 border-b border-border/50 pb-1.5">
                <span className="size-1.5 rounded-full bg-muted-foreground/35" />
                <span className="size-1.5 rounded-full bg-muted-foreground/35" />
                <span className="size-1.5 rounded-full bg-muted-foreground/35" />
                <span className="ml-1 truncate font-mono text-3xs text-muted-foreground/80">
                  {item.title}
                </span>
              </div>
              <div className="flex flex-1 flex-col justify-center gap-1.5 pt-2">
                <div className="h-1.5 w-3/4 rounded-full bg-success/25" />
                <div className="h-1.5 w-1/2 rounded-full bg-muted-foreground/20" />
                <div className="mt-0.5 flex gap-1">
                  <div className="h-3.5 flex-1 rounded-sm bg-muted/80" />
                  <div className="h-3.5 flex-1 rounded-sm bg-muted/60" />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 px-2 text-center">
              <PreviewCardGlyph kind={item.kind} />
              <span className="max-w-full truncate font-mono text-3xs text-muted-foreground">
                {item.kind.toUpperCase()}
              </span>
            </div>
          )}

          <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/65 opacity-0 backdrop-blur-xs transition-opacity duration-200 ease-out group-hover/preview-card:opacity-100 motion-reduce:transition-none">
            <span className="inline-flex scale-95 items-center gap-1 rounded-full border border-border/80 bg-popover/95 px-2.5 py-0.5 text-3xs font-medium text-foreground shadow-sm transition-transform duration-200 ease-out group-hover/preview-card:scale-100 motion-reduce:transition-none">
              <EyeIcon className="size-3" />
              <T>Review</T>
            </span>
          </span>
        </div>

        <div className="px-2.5 py-1.5">
          <div className="truncate text-2xs font-medium text-foreground">{item.title}</div>
          <div className="truncate text-3xs text-muted-foreground">{subtitle}</div>
        </div>
      </button>

      {item.previewUrl || item.absolutePath ? (
        <div className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/preview-card:opacity-100 motion-reduce:transition-none">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={copied ? gt("Copied!") : gt("Copy preview link")}
                  onClick={handleCopy}
                  className="inline-flex size-5 items-center justify-center rounded-md border border-border/70 bg-popover/90 text-muted-foreground shadow-2xs transition-colors hover:text-foreground"
                />
              }
            >
              {copied ? (
                <CheckIcon className="size-3 text-success" />
              ) : (
                <CopyIcon className="size-3" />
              )}
            </TooltipTrigger>
            <TooltipPopup side="top">
              {copied ? gt("Copied!") : gt("Copy preview link")}
            </TooltipPopup>
          </Tooltip>

          {item.previewUrl ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Pin in T3 right panel")}
                    onClick={(event) => {
                      event.stopPropagation();
                      onPin();
                    }}
                    className="inline-flex size-5 items-center justify-center rounded-md border border-border/70 bg-popover/90 text-muted-foreground shadow-2xs transition-colors hover:text-foreground"
                  />
                }
              >
                <PanelsTopLeftIcon className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="top">{gt("Pin in T3 right panel")}</TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function OpenDesignProjectTypePicker({
  descriptor,
  label,
  tooltip,
  searchLabel,
  onSelect,
}: {
  descriptor: SelectDescriptor;
  label: string;
  tooltip: string;
  searchLabel: string;
  onSelect: (value: ProviderOptionChoice["id"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = descriptor.options.find((option) => option.id === descriptor.currentValue);
  const needle = query.trim().toLowerCase();
  const filteredItems = descriptor.options.filter((option) =>
    [option.id, option.label, option.description ?? ""].some((value) =>
      value.toLowerCase().includes(needle),
    ),
  );
  const isCustomSelection = Boolean(selected && !selected.isDefault);

  return (
    <Combobox
      items={descriptor.options}
      filteredItems={filteredItems}
      filter={null}
      autoHighlight
      itemToStringLabel={(option) => option.label}
      isItemEqualToValue={(a, b) => a.id === b.id}
      value={selected ?? null}
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
      onValueChange={(option) => {
        if (option) onSelect(option.id);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <ComboboxTrigger
              render={
                <button
                  type="button"
                  aria-label={label}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-2xs font-medium transition-colors",
                    isCustomSelection
                      ? "border-border/80 bg-card/90 text-foreground hover:bg-card"
                      : "border-border/60 bg-card/55 text-muted-foreground hover:border-border hover:bg-card/85 hover:text-foreground",
                  )}
                />
              }
            />
          }
        >
          <ProjectTypeIcon id={selected?.id} />
          <span className="max-w-28 truncate">
            {selected?.isDefault ? label : (selected?.label ?? label)}
          </span>
          <ChevronDownIcon className="size-3 opacity-60" />
        </TooltipTrigger>
        <TooltipPopup side="top">{tooltip}</TooltipPopup>
      </Tooltip>
      <ComboboxPopup align="start" className="w-72 max-w-[calc(100vw-2rem)]">
        <ComboboxSearchInput
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          <T>No matches.</T>
        </ComboboxEmpty>
        <ComboboxList className="max-h-72">
          {(option: ProviderOptionChoice) => (
            <ComboboxItem key={option.id} value={option}>
              <div className="flex min-w-0 items-center gap-2">
                <ProjectTypeIcon id={option.id} />
                <span className="min-w-0">
                  <span className="block truncate">{option.label}</span>
                  {option.description ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </div>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

export function OpenDesignComposerControls({
  environmentId,
  threadRef,
  workspaceCwd,
  descriptors,
  showProjectType,
  promptEmpty,
  onSelect,
  onStarter,
  onOpenSettings,
}: {
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef | null;
  workspaceCwd: string | null;
  descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  showProjectType: boolean;
  promptEmpty: boolean;
  onSelect: (id: ProviderOptionDescriptor["id"], value: ProviderOptionChoice["id"]) => void;
  onStarter: (prompt: string) => void;
  onOpenSettings?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const openDesignStudio = useAtomCommand(serverEnvironment.openDesignStudio, {
    reportFailure: false,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });

  const filmstripRef = useRef<HTMLDivElement | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const [filmstripFilter, setFilmstripFilter] = useState<"all" | StudioPreviewItem["kind"]>("all");
  const [filmstripQuery, setFilmstripQuery] = useState("");
  const [previewsOpen, setPreviewsOpen] = useState(false);
  const [reviewItemId, setReviewItemId] = useState<string | null>(null);
  const [toolboxOpen, setToolboxOpen] = useState(false);
  const [toolboxTab, setToolboxTab] = useState<ToolboxTab>("brief");
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalog, setCatalog] = useState<OpenDesignCatalogData>({
    skills: [],
    templates: [],
    memory: null,
    cloudAccount: null,
  });
  const [repoTokens, setRepoTokens] = useState<StudioRepoTokens | null>(null);
  const [repoTokensLoading, setRepoTokensLoading] = useState(false);
  const [designSystemBrowserOpen, setDesignSystemBrowserOpen] = useState(false);
  const [designSystemBrowserMode, setDesignSystemBrowserMode] = useState<"browse" | "create">(
    "browse",
  );
  const [refreshing, setRefreshing] = useState(false);
  const [creatingDesignSystem, setCreatingDesignSystem] = useState(false);
  const [autoPreview, setAutoPreview] = useState<boolean>(() => readOpenDesignAutoPreviewEnabled());
  const [studio, setStudio] = useState<StudioState>({
    status: "connecting",
    version: null,
    daemonUrl: null,
    webUrl: null,
    error: null,
    previews: [],
    designSystems: [],
  });
  const requestSeqRef = useRef(0);

  const toggleAutoPreview = () => {
    setAutoPreview((current) => {
      const next = !current;
      writeOpenDesignAutoPreviewEnabled(next);
      return next;
    });
  };

  const loadStudio = async (action: "inspect" | "reconnect") => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setRefreshing(true);
    if (action === "reconnect") {
      setStudio((prev) => ({ ...prev, status: "connecting", error: null }));
    }
    const result = await openDesignStudio({
      environmentId,
      input: {
        action,
        cwd: workspaceCwd,
      },
    });
    if (requestSeqRef.current !== seq) return;
    setRefreshing(false);
    if (result._tag !== "Success") {
      setStudio((prev) => ({
        ...prev,
        status: "disconnected",
        error: gt("Could not reach Open Design daemon."),
      }));
      return;
    }
    const snapshot = result.value;
    setStudio(studioStateFromSnapshot(snapshot));
    if (action === "reconnect") {
      toastManager.add({
        type: snapshot.connected ? "success" : "error",
        title: snapshot.connected
          ? gt("Open Design daemon connected")
          : gt("Open Design daemon unavailable"),
        description: snapshot.connected
          ? snapshot.version
            ? gt("Headless daemon ready (v{version}).", { version: snapshot.version })
            : gt("Headless daemon ready.")
          : (snapshot.error ?? gt("Check Open Design in Settings.")),
      });
    }
  };

  const loadCatalog = async () => {
    setCatalogLoading(true);
    try {
      const result = await openDesignStudio({
        environmentId,
        input: {
          action: "catalog",
          cwd: workspaceCwd,
        },
      });
      if (result._tag !== "Success") return;
      const snapshot = result.value;
      setStudio(studioStateFromSnapshot(snapshot));
      setCatalog({
        skills: snapshot.skills ?? [],
        templates: snapshot.templates ?? [],
        memory: snapshot.memory ?? null,
        cloudAccount: snapshot.cloudAccount ?? null,
      });
    } finally {
      setCatalogLoading(false);
    }
  };

  const loadRepoTokens = async () => {
    if (!workspaceCwd) {
      setRepoTokens(null);
      return;
    }
    setRepoTokensLoading(true);
    try {
      const result = await openDesignStudio({
        environmentId,
        input: {
          action: "scanRepoTokens",
          cwd: workspaceCwd,
        },
      });
      if (result._tag !== "Success") return;
      setRepoTokens(result.value.repoTokens ?? null);
    } finally {
      setRepoTokensLoading(false);
    }
  };

  const openToolbox = (tab: ToolboxTab) => {
    setToolboxTab(tab);
    setToolboxOpen(true);
    void loadCatalog();
    if ((tab === "codebase" || tab === "brief") && workspaceCwd) {
      void loadRepoTokens();
    }
  };

  const openDesignSystems = (mode: "browse" | "create" = "browse") => {
    setDesignSystemBrowserMode(mode);
    setDesignSystemBrowserOpen(true);
    if (studio.designSystems.length === 0 || studio.status !== "connected") {
      void loadStudio("inspect");
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Listens to Model Picker right-column requests to launch the unified Studio Hub or Design System browser.
  useEffect(() => {
    return subscribeOpenDesignStudioSurface((surface) => {
      if (surface.kind === "hub") {
        setToolboxTab(surface.tab);
        setToolboxOpen(true);
        void openDesignStudio({
          environmentId,
          input: { action: "catalog", cwd: workspaceCwd },
        }).then((result) => {
          if (result._tag !== "Success") return;
          setStudio(studioStateFromSnapshot(result.value));
          setCatalog({
            skills: result.value.skills ?? [],
            templates: result.value.templates ?? [],
            memory: result.value.memory ?? null,
            cloudAccount: result.value.cloudAccount ?? null,
          });
        });
        if ((surface.tab === "codebase" || surface.tab === "brief") && workspaceCwd) {
          setRepoTokensLoading(true);
          void openDesignStudio({
            environmentId,
            input: { action: "scanRepoTokens", cwd: workspaceCwd },
          }).then((result) => {
            setRepoTokensLoading(false);
            if (result._tag === "Success") {
              setRepoTokens(result.value.repoTokens ?? null);
            }
          });
        }
      } else {
        setDesignSystemBrowserMode(surface.mode);
        setDesignSystemBrowserOpen(true);
      }
    });
  }, [environmentId, openDesignStudio, workspaceCwd]);

  const handleSaveCustomDesignSystem = async (
    payload: CreateDesignSystemPayload,
  ): Promise<string | null> => {
    setCreatingDesignSystem(true);
    try {
      const result = await openDesignStudio({
        environmentId,
        input: {
          action: "create",
          cwd: workspaceCwd,
          create: {
            title: payload.title,
            category: payload.category,
            summary: payload.summary,
            swatches: [...payload.swatches],
            fontDisplay: payload.fontDisplay,
            fontBody: payload.fontBody,
            fontMono: payload.fontMono,
            radius: payload.radius,
            sourceNotes: payload.sourceNotes,
            body: payload.body,
            files: payload.files.map((f) => ({
              name: f.name,
              mimeType: f.mimeType,
              textContent: f.textContent,
            })),
          },
        },
      });
      if (result._tag !== "Success" || !result.value.createdDesignSystemId) {
        toastManager.add({
          type: "error",
          title: gt("Could not create design system"),
          description:
            result._tag === "Success"
              ? (result.value.error ?? gt("Open Design daemon did not confirm creation."))
              : gt("Make sure the Open Design daemon is connected and try again."),
        });
        return null;
      }
      setStudio(studioStateFromSnapshot(result.value));
      toastManager.add({
        type: "success",
        title: gt("Created {name}", { name: payload.title }),
        description: gt("Saved to Open Design and attached to this thread."),
      });
      return result.value.createdDesignSystemId;
    } finally {
      setCreatingDesignSystem(false);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Syncs headless Open Design daemon status, previews, and design systems with the active environment and workspace.
  useEffect(() => {
    let cancelled = false;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    void openDesignStudio({
      environmentId,
      input: {
        action: "inspect",
        cwd: workspaceCwd,
      },
    }).then((result) => {
      if (cancelled || requestSeqRef.current !== seq) return;
      if (result._tag !== "Success") {
        setStudio((prev) => ({
          ...prev,
          status: "disconnected",
          error: gt("Could not reach Open Design daemon."),
        }));
        return;
      }
      setStudio(studioStateFromSnapshot(result.value));
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, gt, openDesignStudio, workspaceCwd]);

  const designSystemsById = new Map<string, StudioDesignSystemItem>(
    studio.designSystems.map((ds) => [ds.id, ds]),
  );

  const openUrlInRightPanel = async (url: string) => {
    const resolvedUrl = resolvePreviewableUrl(url, httpBaseUrl);
    if (threadRef) {
      const result = await openUrlInPreview({ threadRef, url: resolvedUrl, openPreview });
      if (result._tag === "Success") return;
    }
    const api = readLocalApi();
    if (api) {
      await api.shell.openExternal(resolvedUrl);
    }
  };

  const openPreviewItem = async (item: StudioPreviewItem) => {
    setPreviewsOpen(false);
    if (item.previewUrl) {
      await openUrlInRightPanel(item.previewUrl);
      return;
    }
    if (item.absolutePath && threadRef) {
      useRightPanelStore.getState().openFile(threadRef, item.absolutePath);
      return;
    }
    if (item.absolutePath) {
      await openInEditor({
        environmentId,
        input: { cwd: item.absolutePath, editor: "file-manager", reveal: true },
      });
    }
  };

  const handleToolbarContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const position = { x: event.clientX, y: event.clientY };
    const autoMark = autoPreview ? "✓ " : "   ";
    void (async () => {
      const clicked = await api.contextMenu
        .show(
          [
            { id: "brief", label: gt("Creative Brief Builder...") },
            { id: "codebase", label: gt("Sync Repo Design Tokens...") },
            { id: "hub", label: gt("Open Studio Hub (Templates, Skills & Memory)...") },
            { id: "create-ds", label: gt("Create design system...") },
            { id: "auto-preview", label: `${autoMark}${gt("Auto-preview new artifacts")}` },
            { id: "lint", label: gt("Run visual linter (/lint)") },
            { id: "critique", label: gt("Run UX critique (/critique)") },
            { id: "refresh", label: gt("Refresh previews and design systems") },
            { id: "reconnect", label: gt("Reconnect Open Design daemon") },
            ...(onOpenSettings ? [{ id: "settings", label: gt("Open Design settings") }] : []),
          ],
          position,
          "mouse",
        )
        .catch(() => null);
      if (!clicked) return;
      if (clicked === "reconnect") void loadStudio("reconnect");
      else if (clicked === "refresh") void loadStudio("inspect");
      else if (clicked === "auto-preview") toggleAutoPreview();
      else if (clicked === "lint") onStarter("/lint");
      else if (clicked === "critique") onStarter("/critique");
      else if (clicked === "brief") openToolbox("brief");
      else if (clicked === "codebase") openToolbox("codebase");
      else if (clicked === "hub") openToolbox("templates");
      else if (clicked === "create-ds") openDesignSystems("create");
      else if (clicked === "settings") onOpenSettings?.();
    })();
  };

  const projectType = descriptors.find(
    (option) => option.id === "projectType" && option.type === "select",
  );
  const sessionMode = descriptors.find(
    (option) => option.id === "sessionMode" && option.type === "select",
  );
  const designSystem = descriptors.find(
    (option) => option.id === "designSystem" && option.type === "select",
  );
  const projectStarters =
    promptEmpty && projectType?.type === "select"
      ? (starters[projectType.currentValue ?? "auto"] ?? starters.auto ?? [])
      : [];
  if (!projectType && !designSystem && !sessionMode) return null;

  const handleCreateSystemFromRepo = async (tokens: StudioRepoTokens) => {
    const swatches = tokens.colors.slice(0, 6).map((c) => c.value);
    const fontDisplay = tokens.fonts[0] ?? "Inter";
    const fontBody = tokens.fonts[1] ?? tokens.fonts[0] ?? "Inter";
    const fontMono =
      tokens.fonts.find((f) => /mono|code|jetbrains|fira/i.test(f)) ?? "JetBrains Mono";
    const rawRadius = tokens.radii[0]?.value ?? "";
    const radiusPx = rawRadius.endsWith("rem")
      ? Number.parseFloat(rawRadius) * 16
      : Number.parseFloat(rawRadius);
    const radius: CreateDesignSystemPayload["radius"] =
      Number.isFinite(radiusPx) && radiusPx <= 2
        ? "sharp"
        : Number.isFinite(radiusPx) && radiusPx <= 6
          ? "subtle"
          : Number.isFinite(radiusPx) && radiusPx >= 24
            ? "pill"
            : "rounded";
    const tokenLines = [
      `# ${tokens.workspaceName} Design System`,
      "",
      tokens.stack.length > 0 ? `UI Stack: ${tokens.stack.join(", ")}` : "",
      tokens.colors.length > 0
        ? `## Color Tokens\n${tokens.colors.map((c) => `- ${c.name}: ${c.value}`).join("\n")}`
        : "",
      tokens.fonts.length > 0 ? `## Typography\n- Fonts: ${tokens.fonts.join(", ")}` : "",
      tokens.radii.length > 0
        ? `## Corner Radii\n${tokens.radii.map((r) => `- ${r.name}: ${r.value}`).join("\n")}`
        : "",
      tokens.sourceFiles.length > 0 ? `## Source Files\n${tokens.sourceFiles.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const createdId = await handleSaveCustomDesignSystem({
      title: gt("{name} System", { name: tokens.workspaceName }),
      category: "Workspace",
      summary:
        tokens.stack.length > 0
          ? gt("Extracted from {name} ({stack}).", {
              name: tokens.workspaceName,
              stack: tokens.stack.slice(0, 3).join(", "),
            })
          : gt("Extracted from {name} CSS tokens.", { name: tokens.workspaceName }),
      swatches: swatches.length > 0 ? swatches : ["#18181b", "#fafafa", "#87ea5c"],
      fontDisplay,
      fontBody,
      fontMono,
      radius,
      sourceNotes: `Synced from ${tokens.sourceFiles.slice(0, 4).join(", ")}`,
      body: tokenLines,
      files: [],
    });
    if (createdId && designSystem?.type === "select") {
      recordRecentDesignSystem(createdId);
      onSelect(designSystem.id, createdId);
    }
  };

  const statusDotClass =
    studio.status === "connected"
      ? "bg-success od-status-live"
      : studio.status === "connecting"
        ? "animate-pulse bg-warning"
        : "bg-destructive";

  const selectedMode =
    sessionMode?.type === "select"
      ? (sessionMode.options.find((opt) => opt.id === sessionMode.currentValue) ??
        sessionMode.options[0])
      : undefined;
  const selectedModeLabel =
    selectedMode?.id === "design"
      ? gt("Design")
      : selectedMode?.id === "plan"
        ? gt("Plan")
        : selectedMode?.id === "chat"
          ? gt("Ask")
          : (selectedMode?.label ?? gt("Design"));

  const selectedDs =
    designSystem?.type === "select"
      ? designSystem.options.find((option) => option.id === designSystem.currentValue)
      : undefined;
  const selectedDsMeta = selectedDs
    ? designSystemsById.get(selectedDs.id)
    : designSystem?.type === "select" && designSystem.currentValue
      ? designSystemsById.get(designSystem.currentValue)
      : undefined;
  const selectedDsLabel =
    selectedDs && !selectedDs.isDefault ? selectedDs.label : (selectedDsMeta?.title ?? null);
  const selectedDsPrimaryFont = formatPrimaryFontName(selectedDsMeta?.fontDisplay);
  const accentSwatches = selectedDsMeta?.swatches.slice(0, 3) ?? [];
  const accentBarStyle =
    accentSwatches.length >= 2
      ? {
          backgroundImage: `linear-gradient(90deg, ${accentSwatches.join(", ")})`,
        }
      : accentSwatches.length === 1
        ? { backgroundColor: accentSwatches[0] }
        : undefined;

  const handleDesignSystemContextMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (designSystem?.type !== "select") return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const position = { x: event.clientX, y: event.clientY };
    const quickIds = [
      ...new Set([...readFavoriteDesignSystems(), ...readRecentDesignSystems()]),
    ].slice(0, 6);
    const quickOptions = quickIds.flatMap((id) => {
      const match = designSystem.options.find((opt) => opt.id === id);
      return match ? [match] : [];
    });
    const defaultOpt = designSystem.options.find((opt) => opt.isDefault || opt.id === "default");
    const items: Array<{ readonly id: string; readonly label: string }> = [
      { id: "__browse__", label: gt("Browse all design systems...") },
      { id: "__sync__", label: gt("Sync design tokens from active repo...") },
      ...(selectedDsMeta
        ? [
            {
              id: "__preview__",
              label: gt("Preview {name} specimen in T3", { name: selectedDsMeta.title }),
            },
          ]
        : []),
      ...(defaultOpt
        ? [
            {
              id: `pick:${defaultOpt.id}`,
              label: `${!selectedDs || selectedDs.isDefault ? "✓ " : "   "}${gt("Auto / Project Default")}`,
            },
          ]
        : []),
      ...quickOptions.map((opt) => ({
        id: `pick:${opt.id}`,
        label: `${selectedDs?.id === opt.id ? "✓ " : "   "}${opt.label}`,
      })),
      { id: "__create__", label: gt("Create design system...") },
    ];
    void (async () => {
      const clicked = await api.contextMenu.show(items, position, "mouse").catch(() => null);
      if (!clicked) return;
      if (clicked === "__browse__") {
        openDesignSystems("browse");
      } else if (clicked === "__sync__") {
        openToolbox("codebase");
      } else if (clicked === "__preview__" && selectedDsMeta) {
        void openUrlInRightPanel(selectedDsMeta.showcaseUrl);
      } else if (clicked === "__create__") {
        openDesignSystems("create");
      } else if (clicked.startsWith("pick:")) {
        const nextId = clicked.slice(5);
        const opt = designSystem.options.find((item) => item.id === nextId);
        if (opt) {
          if (!opt.isDefault) recordRecentDesignSystem(opt.id);
          onSelect(designSystem.id, opt.id);
        }
      }
    })();
  };

  return (
    <div onContextMenu={handleToolbarContextMenu} className="od-pill-enter mb-2 space-y-2">
      {/* Open Design-Native Floating Pill Bar */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        {/* Left: Mode Pill + Design System Pill + Format Pill */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {sessionMode?.type === "select" ? (
            <Menu>
              <MenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Open Design mode: {mode}", { mode: selectedModeLabel })}
                    className="od-pressable inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-card/80 px-2.5 text-2xs font-medium text-foreground hover:border-border hover:bg-card"
                  />
                }
              >
                <span className={cn("size-2 shrink-0 rounded-full", statusDotClass)} />
                <span>{selectedModeLabel}</span>
                <ChevronDownIcon className="size-3 opacity-60" />
              </MenuTrigger>
              <MenuPopup side="top" align="start" className="w-64">
                {sessionMode.options.slice(0, 3).map((opt) => {
                  const active = selectedMode?.id === opt.id;
                  const title =
                    opt.id === "design"
                      ? gt("Design")
                      : opt.id === "plan"
                        ? gt("Plan")
                        : opt.id === "chat"
                          ? gt("Ask")
                          : opt.label;
                  const description =
                    opt.id === "design"
                      ? gt("Create and iterate on live visual artifacts")
                      : opt.id === "plan"
                        ? gt("Outline structure and direction before building")
                        : opt.id === "chat"
                          ? gt("Explore ideas and critique without editing files")
                          : (opt.description ?? "");
                  return (
                    <MenuItem key={opt.id} onClick={() => onSelect(sessionMode.id, opt.id)}>
                      <div className="flex w-full items-start gap-2.5 py-0.5">
                        <span
                          className={cn(
                            "mt-0.5",
                            active ? "text-success" : "text-muted-foreground",
                          )}
                        >
                          <SessionModeIcon id={opt.id} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-foreground">{title}</span>
                            {active ? <CheckIcon className="size-3.5 text-success" /> : null}
                          </div>
                          {description ? (
                            <p className="mt-0.5 text-3xs leading-snug text-muted-foreground">
                              {description}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </MenuItem>
                  );
                })}
                {studio.status !== "connected" ? (
                  <>
                    <MenuSeparator />
                    <MenuItem onClick={() => void loadStudio("reconnect")}>
                      <RefreshCwIcon className="size-3.5 text-warning" />
                      <T>Reconnect Open Design engine</T>
                    </MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          ) : null}

          {designSystem?.type === "select" ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Design system")}
                    onClick={() => openDesignSystems("browse")}
                    onContextMenu={handleDesignSystemContextMenu}
                    className={cn(
                      "od-pressable inline-flex h-7 min-w-0 max-w-48 items-center gap-1.5 rounded-full border px-2.5 text-2xs font-medium",
                      selectedDsLabel
                        ? "border-border/80 bg-card/90 text-foreground hover:bg-card"
                        : "border-border/60 bg-card/55 text-muted-foreground hover:border-border hover:bg-card/85 hover:text-foreground",
                    )}
                  />
                }
              >
                {selectedDsMeta && selectedDsMeta.swatches.length > 0 ? (
                  <SwatchStrip swatches={selectedDsMeta.swatches} />
                ) : (
                  <PaletteIcon className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{selectedDsLabel ?? gt("Design system")}</span>
              </TooltipTrigger>
              <TooltipPopup side="top">
                {selectedDsLabel && selectedDsPrimaryFont
                  ? gt("{name} ({font}). Click to browse or right-click for quick picks.", {
                      name: selectedDsLabel,
                      font: selectedDsPrimaryFont,
                    })
                  : gt(
                      "Browse 152+ design systems or sync from repo (right-click for quick picks)",
                    )}
              </TooltipPopup>
            </Tooltip>
          ) : null}

          {showProjectType && projectType?.type === "select" ? (
            <div className="shrink-0">
              <OpenDesignProjectTypePicker
                descriptor={projectType}
                label={gt("Format")}
                tooltip={gt(
                  "Choose what you are designing (Prototype, Deck, Motion, Video, WebGL)",
                )}
                searchLabel={gt("Search formats")}
                onSelect={(value) => onSelect(projectType.id, value)}
              />
            </div>
          ) : null}
        </div>

        {/* Right: + Studio Menu + Canvas / Starters Pill */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Open Design Studio tools")}
                  className={cn(
                    "od-pressable inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-2xs font-medium",
                    toolboxOpen
                      ? "border-success/45 bg-success/12 text-success"
                      : "border-border/65 bg-card/65 text-muted-foreground hover:border-border hover:bg-card hover:text-foreground",
                  )}
                />
              }
            >
              <PlusIcon className="size-3.5 shrink-0" />
              <T>Studio</T>
            </MenuTrigger>
            <MenuPopup side="top" align="end" className="w-60">
              <MenuItem onClick={() => openToolbox("brief")}>
                <Wand2Icon className="size-3.5 text-success" />
                <T>Creative Brief Builder</T>
              </MenuItem>
              <MenuItem onClick={() => openToolbox("codebase")}>
                <Code2Icon className="size-3.5 text-success" />
                <T>Sync Repo Design Tokens</T>
              </MenuItem>
              <MenuItem onClick={() => openDesignSystems("browse")}>
                <PaletteIcon className="size-3.5 text-muted-foreground" />
                <T>Design Systems (152+)</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => openToolbox("templates")}>
                <LayoutGridIcon className="size-3.5 text-muted-foreground" />
                <T>Templates (114+)</T>
              </MenuItem>
              <MenuItem onClick={() => openToolbox("skills")}>
                <BookOpenIcon className="size-3.5 text-muted-foreground" />
                <T>Skills (171+)</T>
              </MenuItem>
              <MenuItem onClick={() => openToolbox("memory")}>
                <BrainIcon className="size-3.5 text-muted-foreground" />
                <T>Design Memory</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => onStarter("/lint")}>
                <ShieldCheckIcon className="size-3.5 text-muted-foreground" />
                <T>Visual Lint (/lint)</T>
              </MenuItem>
              <MenuItem onClick={() => onStarter("/critique")}>
                <ScanSearchIcon className="size-3.5 text-muted-foreground" />
                <T>UX Critique (/critique)</T>
              </MenuItem>
              <MenuItem onClick={() => openToolbox("engine")}>
                <CpuIcon className="size-3.5 text-muted-foreground" />
                <T>Engine & Cloud</T>
              </MenuItem>
            </MenuPopup>
          </Menu>

          {studio.previews.length > 0 ? (
            <button
              type="button"
              onClick={() => setTrayOpen((prev) => !prev)}
              className={cn(
                "od-pressable inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-2xs font-medium",
                trayOpen
                  ? "border-success/45 bg-success/12 text-success"
                  : "border-border/65 bg-card/65 text-muted-foreground hover:border-border hover:bg-card hover:text-foreground",
              )}
            >
              <PanelsTopLeftIcon className="size-3 shrink-0" />
              <span className="tabular-nums">
                {gt("Canvas · {count}", { count: studio.previews.length })}
              </span>
              <ChevronDownIcon
                className={cn(
                  "size-3 opacity-70 transition-transform duration-200 ease-out motion-reduce:transition-none",
                  trayOpen && "rotate-180",
                )}
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTrayOpen((prev) => !prev)}
              className={cn(
                "od-pressable inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-2xs font-medium",
                trayOpen
                  ? "border-success/45 bg-success/12 text-success"
                  : "border-border/65 bg-card/65 text-muted-foreground hover:border-border hover:bg-card hover:text-foreground",
              )}
            >
              <CompassIcon className="size-3 shrink-0" />
              <T>Starters</T>
              <ChevronDownIcon
                className={cn(
                  "size-3 opacity-70 transition-transform duration-200 ease-out motion-reduce:transition-none",
                  trayOpen && "rotate-180",
                )}
              />
            </button>
          )}
        </div>
      </div>

      {/* Floating Collapsible Visual Canvas / Starters Tray */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity,transform] duration-250 ease-out motion-reduce:transition-none",
          trayOpen
            ? "translate-y-0 grid-rows-[1fr] opacity-100"
            : "pointer-events-none -translate-y-1 grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="overflow-hidden rounded-2xl border border-border/65 bg-card/55 backdrop-blur-sm">
            {accentBarStyle ? (
              <div aria-hidden="true" className="h-0.5 w-full opacity-70" style={accentBarStyle} />
            ) : null}

            <div className="space-y-2.5 p-2.5">
              {studio.previews.length > 0 ? (
                (() => {
                  const presentKinds = (["html", "image", "video", "audio", "pdf"] as const).filter(
                    (kind) => studio.previews.some((item) => item.kind === kind),
                  );
                  const queryNeedle = filmstripQuery.trim().toLowerCase();
                  const visiblePreviews = studio.previews.filter((item) => {
                    if (filmstripFilter !== "all" && item.kind !== filmstripFilter) return false;
                    if (!queryNeedle) return true;
                    return (
                      item.title.toLowerCase().includes(queryNeedle) ||
                      item.filePath.toLowerCase().includes(queryNeedle)
                    );
                  });
                  const scrollFilmstrip = (delta: number) => {
                    filmstripRef.current?.scrollBy({ left: delta, behavior: "smooth" });
                  };
                  return (
                    <>
                      {/* Inline Kind Filter Bar + Instant Search + Scroll Arrows */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                          {presentKinds.length > 1 ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setFilmstripFilter("all")}
                                className={cn(
                                  "shrink-0 rounded-full px-2.5 py-0.5 text-3xs font-medium transition-colors",
                                  filmstripFilter === "all"
                                    ? "bg-success/15 text-success"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {gt("All ({count})", { count: studio.previews.length })}
                              </button>
                              {presentKinds.map((kind) => {
                                const count = studio.previews.filter(
                                  (item) => item.kind === kind,
                                ).length;
                                const label =
                                  kind === "html"
                                    ? gt("HTML ({count})", { count })
                                    : kind === "image"
                                      ? gt("Images ({count})", { count })
                                      : kind === "video"
                                        ? gt("Video ({count})", { count })
                                        : kind === "audio"
                                          ? gt("Audio ({count})", { count })
                                          : gt("PDF ({count})", { count });
                                return (
                                  <button
                                    key={kind}
                                    type="button"
                                    onClick={() => setFilmstripFilter(kind)}
                                    className={cn(
                                      "shrink-0 rounded-full px-2.5 py-0.5 text-3xs font-medium transition-colors",
                                      filmstripFilter === kind
                                        ? "bg-success/15 text-success"
                                        : "text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </>
                          ) : (
                            <span className="text-3xs font-medium text-muted-foreground">
                              <T>Studio canvas</T>
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {studio.previews.length >= 5 ? (
                            <div className="relative flex items-center">
                              <SearchIcon className="pointer-events-none absolute left-2 size-3 text-muted-foreground/60" />
                              <input
                                type="text"
                                value={filmstripQuery}
                                onChange={(event) => setFilmstripQuery(event.target.value)}
                                placeholder={gt("Filter canvas...")}
                                aria-label={gt("Filter canvas")}
                                className="h-6 w-32 rounded-full border border-border/60 bg-background/80 pr-5 pl-6 text-2xs text-foreground outline-none transition-[width,border-color,background-color] duration-200 ease-out placeholder:text-muted-foreground/60 focus:w-44 focus:border-ring motion-reduce:transition-none"
                              />
                              {filmstripQuery ? (
                                <button
                                  type="button"
                                  aria-label={gt("Clear filter")}
                                  onClick={() => setFilmstripQuery("")}
                                  className="absolute right-1.5 inline-flex size-4 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                                >
                                  <XIcon className="size-2.5" />
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                          {visiblePreviews.length > 3 ? (
                            <div className="flex shrink-0 items-center gap-0.5">
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                aria-label={gt("Scroll outputs left")}
                                onClick={() => scrollFilmstrip(-280)}
                              >
                                <ChevronLeftIcon className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                aria-label={gt("Scroll outputs right")}
                                onClick={() => scrollFilmstrip(280)}
                              >
                                <ChevronRightIcon className="size-3.5" />
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {/* Visual Output Filmstrip */}
                      {visiblePreviews.length === 0 ? (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-border/60 bg-muted/15 px-3 py-3 text-2xs text-muted-foreground">
                          <span>{gt("No outputs match your current filter.")}</span>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              setFilmstripFilter("all");
                              setFilmstripQuery("");
                            }}
                          >
                            <T>Clear filter</T>
                          </Button>
                        </div>
                      ) : (
                        <div
                          ref={filmstripRef}
                          className="flex items-stretch gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                        >
                          {visiblePreviews.slice(0, 24).map((item) => (
                            <FilmstripPreviewCard
                              key={item.id}
                              item={item}
                              httpBaseUrl={httpBaseUrl}
                              onReview={() => setReviewItemId(item.id)}
                              onPin={() => void openPreviewItem(item)}
                            />
                          ))}
                        </div>
                      )}

                      {/* Compact Studio Utility Footer */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/40 pt-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <OpenDesignPreviewsPopover
                            open={previewsOpen}
                            onOpenChange={(nextOpen) => {
                              setPreviewsOpen(nextOpen);
                              if (nextOpen) void loadStudio("inspect");
                            }}
                            studio={studio}
                            httpBaseUrl={httpBaseUrl}
                            compactTrigger
                            refreshing={refreshing}
                            autoPreview={autoPreview}
                            onToggleAutoPreview={toggleAutoPreview}
                            onRefresh={() => void loadStudio("inspect")}
                            onReconnect={() => void loadStudio("reconnect")}
                            onOpenPreviewItem={(item) => void openPreviewItem(item)}
                            onReviewItem={(item) => setReviewItemId(item.id)}
                            onRevealItem={(absolutePath) => {
                              void openInEditor({
                                environmentId,
                                input: { cwd: absolutePath, editor: "file-manager", reveal: true },
                              });
                            }}
                            onOpenStudioUrl={(url) => {
                              setPreviewsOpen(false);
                              void openUrlInRightPanel(url);
                            }}
                            onRunCommand={onStarter}
                          />
                          {visiblePreviews[0] ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                const first = visiblePreviews[0];
                                if (first) setReviewItemId(first.id);
                              }}
                            >
                              <MonitorIcon className="size-3" />
                              <T>Review</T>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => onStarter("/lint")}
                          >
                            <ShieldCheckIcon className="size-3" />
                            <T>Lint</T>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => onStarter("/critique")}
                          >
                            <ScanSearchIcon className="size-3" />
                            <T>Critique</T>
                          </Button>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={toggleAutoPreview}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs transition-colors",
                              autoPreview
                                ? "bg-success/12 font-medium text-success"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                          >
                            {autoPreview ? <CheckIcon className="size-3" /> : null}
                            <T>Auto-preview</T>
                          </button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={gt("Refresh studio")}
                            onClick={() => void loadStudio("inspect")}
                          >
                            <RefreshCwIcon className={cn("size-3", refreshing && "animate-spin")} />
                          </Button>
                        </div>
                      </div>
                    </>
                  );
                })()
              ) : (
                <div className="space-y-2.5">
                  {projectType?.type === "select" ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: "prototype", label: gt("Prototype") },
                          { id: "deck", label: gt("Slide deck") },
                          { id: "image", label: gt("Poster & visual") },
                          { id: "motion-design", label: gt("Motion") },
                          { id: "document", label: gt("Document") },
                          { id: "webgl", label: gt("3D WebGL") },
                        ] as const
                      )
                        .filter((fmt) => projectType.options.some((opt) => opt.id === fmt.id))
                        .map((fmt) => {
                          const active = projectType.currentValue === fmt.id;
                          return (
                            <button
                              key={fmt.id}
                              type="button"
                              onClick={() => onSelect(projectType.id, fmt.id)}
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-2xs font-medium transition-colors",
                                active
                                  ? "border-success/50 bg-success/12 text-success"
                                  : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground",
                              )}
                            >
                              <ProjectTypeIcon id={fmt.id} />
                              <span>{fmt.label}</span>
                            </button>
                          );
                        })}
                    </div>
                  ) : null}

                  {projectStarters.length > 0 ? (
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {projectStarters.map(({ label, prompt }) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => {
                            onStarter(prompt);
                            setTrayOpen(false);
                          }}
                          className="od-card-lift group/starter flex flex-col gap-0.5 rounded-xl border border-border/60 bg-background/55 px-3 py-2 text-left hover:border-success/40 hover:bg-background hover:shadow-sm"
                        >
                          <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <CompassIcon className="size-3 shrink-0 text-muted-foreground group-hover/starter:text-success" />
                            <span className="truncate">{m(label)}</span>
                          </span>
                          <span className="line-clamp-1 text-2xs text-muted-foreground">
                            {prompt}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => openToolbox("brief")}
                    >
                      <Wand2Icon className="size-3 text-success" />
                      <T>Creative Brief</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => openToolbox("codebase")}
                    >
                      <Code2Icon className="size-3 text-success" />
                      <T>Sync Repo Tokens</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => openToolbox("templates")}
                    >
                      <LayoutGridIcon className="size-3" />
                      <T>Templates</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => openToolbox("skills")}
                    >
                      <BookOpenIcon className="size-3" />
                      <T>Skills</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => openDesignSystems("browse")}
                    >
                      <PaletteIcon className="size-3" />
                      <T>Design Systems</T>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Shared Studio Dialogs */}
      <OpenDesignOutputReviewDialog
        open={reviewItemId !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setReviewItemId(null);
        }}
        items={studio.previews}
        initialItemId={reviewItemId}
        environmentId={environmentId}
        threadRef={threadRef}
        workspaceCwd={workspaceCwd}
        onOpenInRightPanel={(url) => {
          void openUrlInRightPanel(url);
        }}
        onRevealFile={(absolutePath) => {
          void openInEditor({
            environmentId,
            input: { cwd: absolutePath, editor: "file-manager", reveal: true },
          });
        }}
        onSendToComposer={onStarter}
      />

      <OpenDesignToolboxDialog
        open={toolboxOpen}
        onOpenChange={setToolboxOpen}
        initialTab={toolboxTab}
        environmentId={environmentId}
        workspaceCwd={workspaceCwd}
        studio={studio}
        catalog={catalog}
        repoTokens={repoTokens}
        repoTokensLoading={repoTokensLoading}
        loading={catalogLoading}
        onRefreshCatalog={() => void loadCatalog()}
        onScanRepoTokens={() => void loadRepoTokens()}
        onCreateSystemFromRepo={handleCreateSystemFromRepo}
        onReconnectDaemon={() => {
          void loadStudio("reconnect").then(() => loadCatalog());
        }}
        onCatalogUpdate={(patch) => setCatalog((prev) => ({ ...prev, ...patch }))}
        onUsePrompt={onStarter}
        onOpenDesignSystems={() => openDesignSystems("browse")}
      />

      {designSystem?.type === "select" ? (
        <OpenDesignSystemBrowserDialog
          open={designSystemBrowserOpen}
          initialMode={designSystemBrowserMode}
          onOpenChange={(nextOpen) => {
            setDesignSystemBrowserOpen(nextOpen);
            if (nextOpen && (studio.designSystems.length === 0 || studio.status !== "connected")) {
              void loadStudio("inspect");
            }
          }}
          options={designSystem.options}
          currentValue={designSystem.currentValue}
          designSystemsById={designSystemsById}
          loading={refreshing}
          saving={creatingDesignSystem}
          onRefresh={() => void loadStudio("inspect")}
          onSelect={(value) => onSelect(designSystem.id, value)}
          onOpenInRightPanel={(url) => {
            void openUrlInRightPanel(url);
          }}
          onSaveCustomSystem={handleSaveCustomDesignSystem}
          onCreateWithAgent={(promptText) => onStarter(promptText)}
        />
      ) : null}
    </div>
  );
}

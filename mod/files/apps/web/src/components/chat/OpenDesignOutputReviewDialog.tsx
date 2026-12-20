import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  AlertTriangleIcon,
  ArrowLeftRightIcon,
  AudioLinesIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Code2Icon,
  Columns2Icon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderOpenIcon,
  FolderOutputIcon,
  GlobeIcon,
  ImageIcon,
  ListTreeIcon,
  Loader2Icon,
  MapPinIcon,
  Maximize2Icon,
  MinusIcon,
  MonitorIcon,
  PaletteIcon,
  PanelsTopLeftIcon,
  PlusIcon,
  PresentationIcon,
  RefreshCwIcon,
  ScanSearchIcon,
  SendIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  TabletIcon,
  Trash2Icon,
  TypeIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, type MouseEvent as ReactMouseEvent, useRef, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { readLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { OpenDesignArtifactMedia } from "./OpenDesignArtifactMedia";
import {
  type StudioArtifactSpec,
  type StudioLintResult,
  type StudioPreviewItem,
  extractOpenDesignProjectId,
  formatBytesCompact,
  formatStudioPreviewSubtitle,
  resolvePreviewableUrl,
} from "./OpenDesignStudioShared";

type ViewportPreset = "fit" | "desktop" | "tablet" | "mobile";
type ExportFormat = "pdf" | "png" | "pptx" | "html";
type ImageBackdrop = "dark" | "light" | "checker";
type InspectorTab = "lint" | "specs";
type HandoffFramework = "react-tailwind" | "nextjs" | "vue-svelte" | "html-css";

interface ActionReceipt {
  readonly kind: "export" | "handoff";
  readonly title: string;
  readonly outputPath: string;
  readonly fileCount?: number;
}

const CHECKERBOARD_STYLE = {
  backgroundColor: "#26262b",
  backgroundImage:
    "linear-gradient(45deg, #32323a 25%, transparent 25%), linear-gradient(-45deg, #32323a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #32323a 75%), linear-gradient(-45deg, transparent 75%, #32323a 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
} as const;

const ZOOM_STEPS = [50, 75, 100, 150, 200] as const;

interface CanvasPin {
  readonly id: number;
  readonly xPercent: number;
  readonly yPercent: number;
  readonly note: string;
}

const VIEWPORT_WIDTHS: Readonly<Record<ViewportPreset, number | null>> = {
  fit: null,
  desktop: 1280,
  tablet: 768,
  mobile: 390,
};

function appendReviewNoteToComposer(threadRef: ScopedThreadRef, text: string): void {
  const store = useComposerDraftStore.getState();
  const current = store.getComposerDraft(threadRef)?.prompt.trim() ?? "";
  const next = current ? `${current}\n\n${text}` : text;
  store.setPrompt(threadRef, next);
}

function ArtifactKindIcon({ kind }: { readonly kind: StudioPreviewItem["kind"] }) {
  if (kind === "html") {
    return (
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-info/12 text-info">
        <GlobeIcon className="size-3.5" />
      </span>
    );
  }
  if (kind === "image") {
    return (
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-success/12 text-success">
        <ImageIcon className="size-3.5" />
      </span>
    );
  }
  if (kind === "pdf") {
    return (
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-warning/12 text-warning">
        <FileTextIcon className="size-3.5" />
      </span>
    );
  }
  if (kind === "video" || kind === "audio") {
    return (
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
        {kind === "video" ? (
          <VideoIcon className="size-3.5" />
        ) : (
          <AudioLinesIcon className="size-3.5" />
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <FileCode2Icon className="size-3.5" />
    </span>
  );
}

function OutputReviewBody({
  items,
  initialItemId,
  environmentId,
  threadRef,
  workspaceCwd,
  onOpenInRightPanel,
  onRevealFile,
  onSendToComposer,
  onClose,
}: {
  readonly items: ReadonlyArray<StudioPreviewItem>;
  readonly initialItemId: string | null;
  readonly environmentId: EnvironmentId | null | undefined;
  readonly threadRef: ScopedThreadRef | null | undefined;
  readonly workspaceCwd?: string | null | undefined;
  readonly onOpenInRightPanel: (url: string) => void;
  readonly onRevealFile?: ((absolutePath: string) => void) | undefined;
  readonly onSendToComposer?: ((promptText: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId ?? null);
  const runStudio = useAtomCommand(serverEnvironment.openDesignStudio, { reportFailure: false });
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const nextPinIdRef = useRef(1);

  const [selectedId, setSelectedId] = useState<string>(initialItemId ?? items[0]?.id ?? "");
  const [compareMode, setCompareMode] = useState(false);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportPreset>("fit");
  const [imageBackdrop, setImageBackdrop] = useState<ImageBackdrop>("dark");
  const [imageZoom, setImageZoom] = useState<number | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedTokenKey, setCopiedTokenKey] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab | null>(null);
  const [linting, setLinting] = useState(false);
  const [lintError, setLintError] = useState<string | null>(null);
  const [lintByItemId, setLintByItemId] = useState<Readonly<Record<string, StudioLintResult>>>({});
  const [inspectingSpec, setInspectingSpec] = useState(false);
  const [specError, setSpecError] = useState<string | null>(null);
  const [specByItemId, setSpecByItemId] = useState<Readonly<Record<string, StudioArtifactSpec>>>(
    {},
  );
  const [handoffFramework, setHandoffFramework] = useState<HandoffFramework>("react-tailwind");
  const [reviewNote, setReviewNote] = useState("");
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const [actionReceipt, setActionReceipt] = useState<ActionReceipt | null>(null);
  const [handingOff, setHandingOff] = useState(false);
  const [deckMode, setDeckMode] = useState(false);
  const [slideIndex, setSlideIndex] = useState(1);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [pins, setPins] = useState<ReadonlyArray<CanvasPin>>([]);
  const [activePinId, setActivePinId] = useState<number | null>(null);

  const activeItem = items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  const compareItem = compareMode
    ? (items.find((item) => item.id === compareId && item.id !== activeItem?.id) ??
      items.find((item) => item.id !== activeItem?.id) ??
      null)
    : null;
  const activeLint = activeItem ? (lintByItemId[activeItem.id] ?? null) : null;
  const activeSpec = activeItem ? (specByItemId[activeItem.id] ?? null) : null;
  const frameWidth = VIEWPORT_WIDTHS[viewport];
  const resolvedProjectId = activeItem
    ? (activeItem.projectId ??
      extractOpenDesignProjectId(activeItem.previewUrl, activeItem.absolutePath))
    : null;
  const canAnnotate = !compareMode && (activeItem?.kind === "html" || activeItem?.kind === "image");

  const dispatchToComposer = (promptText: string, toastTitle: string) => {
    if (onSendToComposer) {
      onSendToComposer(promptText);
    } else if (threadRef) {
      appendReviewNoteToComposer(threadRef, promptText);
    } else {
      void navigator.clipboard?.writeText(promptText);
    }
    toastManager.add({
      type: "success",
      title: toastTitle,
      description: gt("Added to your composer. Press Enter to send."),
    });
    onClose();
  };

  const handleCopyToken = (key: string, text: string, label: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedTokenKey(key);
      window.setTimeout(() => {
        setCopiedTokenKey((prev) => (prev === key ? null : prev));
      }, 1400);
      toastManager.add({
        type: "success",
        title: gt("Copied {label}", { label }),
      });
    });
  };

  const handleRunLint = async () => {
    if (!activeItem || !environmentId) return;
    setInspectorTab("lint");
    setLinting(true);
    setLintError(null);
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "lint",
          lintTarget: {
            previewUrl: activeItem.previewUrl,
            filePath: activeItem.absolutePath,
            title: activeItem.title,
          },
        },
      });
      if (result._tag !== "Success") {
        setLintError(gt("Could not reach the Open Design linter."));
        return;
      }
      if (result.value.error) {
        setLintError(result.value.error);
        return;
      }
      if (result.value.lintResult) {
        const parsedLint = result.value.lintResult;
        setLintByItemId((prev) => ({ ...prev, [activeItem.id]: parsedLint }));
      }
    } finally {
      setLinting(false);
    }
  };

  const handleInspectSpec = async (forceRefresh = false) => {
    if (!activeItem || !environmentId) return;
    setInspectorTab("specs");
    if (!forceRefresh && specByItemId[activeItem.id]) {
      setSpecError(null);
      return;
    }
    setInspectingSpec(true);
    setSpecError(null);
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "inspectSpec",
          specTarget: {
            previewUrl: activeItem.previewUrl,
            filePath: activeItem.absolutePath,
            title: activeItem.title,
          },
        },
      });
      if (result._tag !== "Success") {
        setSpecError(gt("Could not extract design specs from this artifact."));
        return;
      }
      if (result.value.error) {
        setSpecError(result.value.error);
        return;
      }
      if (result.value.artifactSpec) {
        const parsedSpec = result.value.artifactSpec;
        setSpecByItemId((prev) => ({ ...prev, [activeItem.id]: parsedSpec }));
      }
    } finally {
      setInspectingSpec(false);
    }
  };

  const handleDirectExport = async (format: ExportFormat) => {
    if (!activeItem) return;
    if (!environmentId || (!resolvedProjectId && !activeItem.absolutePath)) {
      const refPath = activeItem.absolutePath ?? activeItem.filePath;
      dispatchToComposer(
        `/export ${format} ${refPath}`,
        gt("Export {format} queued", { format: format.toUpperCase() }),
      );
      return;
    }

    setExportingFormat(format);
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "export",
          cwd: workspaceCwd ?? null,
          exportTarget: {
            projectId: resolvedProjectId,
            filePath: activeItem.filePath,
            absolutePath: activeItem.absolutePath,
            title: activeItem.title,
            format,
            deck: deckMode || format === "pptx",
          },
        },
      });
      if (result._tag !== "Success" || !result.value.exportResult?.ok) {
        const message =
          result._tag === "Success"
            ? (result.value.exportResult?.error ?? result.value.error)
            : null;
        toastManager.add({
          type: "error",
          title: gt("Direct {format} export failed", { format: format.toUpperCase() }),
          description: message ?? gt("Make sure the Open Design engine is connected."),
        });
        return;
      }
      const exported = result.value.exportResult;
      if (exported.outputPath) {
        setActionReceipt({
          kind: "export",
          title: gt("Exported {format} ({size})", {
            format: format.toUpperCase(),
            size: formatBytesCompact(exported.bytes),
          }),
          outputPath: exported.outputPath,
        });
      }
      toastManager.add({
        type: "success",
        title: gt("Exported {format} ({size})", {
          format: format.toUpperCase(),
          size: formatBytesCompact(exported.bytes),
        }),
        description: exported.outputPath ?? activeItem.title,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleHandoffToWorkspace = async () => {
    if (!activeItem?.absolutePath || !workspaceCwd || !environmentId) return;
    setHandingOff(true);
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "handoff",
          cwd: workspaceCwd,
          handoffTarget: {
            sourcePath: activeItem.absolutePath,
            targetCwd: workspaceCwd,
            subdir: "design-handoff",
          },
        },
      });
      if (result._tag !== "Success" || !result.value.handoffResult?.ok) {
        const message =
          result._tag === "Success"
            ? (result.value.handoffResult?.error ?? result.value.error)
            : null;
        toastManager.add({
          type: "error",
          title: gt("Code handoff failed"),
          description: message ?? gt("Could not copy artifact into your workspace."),
        });
        return;
      }
      const handoff = result.value.handoffResult;
      if (handoff.outputPath) {
        setActionReceipt({
          kind: "handoff",
          title: gt("Handed off {count} file(s) to design-handoff/", {
            count: handoff.copiedFiles.length,
          }),
          outputPath: handoff.outputPath,
          fileCount: handoff.copiedFiles.length,
        });
      }
      toastManager.add({
        type: "success",
        title: gt("Copied to design-handoff/ ({count} file(s))", {
          count: handoff.copiedFiles.length,
        }),
        description: handoff.outputPath ?? workspaceCwd,
      });
      return handoff.outputPath ?? null;
    } finally {
      setHandingOff(false);
    }
  };

  const handleFrameworkHandoff = async () => {
    if (!activeItem) return;
    let targetPath = activeItem.absolutePath ?? activeItem.filePath;
    if (activeItem.absolutePath && workspaceCwd && environmentId) {
      const handedOffPath = await handleHandoffToWorkspace();
      if (handedOffPath) targetPath = handedOffPath;
    }
    const frameworkLabel =
      handoffFramework === "react-tailwind"
        ? "React + Tailwind CSS"
        : handoffFramework === "nextjs"
          ? "Next.js (App Router + Tailwind)"
          : handoffFramework === "vue-svelte"
            ? "Vue / Svelte SFC"
            : "clean modular HTML & CSS";
    const tokenLines: string[] = [];
    if (activeSpec) {
      if (activeSpec.colors.length > 0) {
        tokenLines.push(
          `Colors: ${activeSpec.colors
            .slice(0, 8)
            .map((c) => (c.varName ? `${c.varName}=${c.value}` : c.value))
            .join(", ")}`,
        );
      }
      if (activeSpec.fonts.length > 0) {
        tokenLines.push(`Typography: ${activeSpec.fonts.slice(0, 4).join(", ")}`);
      }
      if (activeSpec.sections.length > 0) {
        tokenLines.push(`Sections: ${activeSpec.sections.slice(0, 6).join(" | ")}`);
      }
    }
    const parts = [
      `Convert the Open Design artifact "${activeItem.title}" (${targetPath}) into production ${frameworkLabel} components in this repository.`,
      "Match existing project conventions, preserve visual hierarchy, spacing, typography, and responsive behavior, and wire semantic design tokens cleanly.",
      ...(tokenLines.length > 0 ? [`Extracted design specs:\n${tokenLines.join("\n")}`] : []),
    ];
    dispatchToComposer(
      parts.join("\n\n"),
      gt("Prepared {framework} code handoff", { framework: frameworkLabel }),
    );
  };

  const handleStepSlide = (delta: -1 | 1) => {
    const next = Math.max(1, slideIndex + delta);
    setSlideIndex(next);
    const frameWindow = iframeRef.current?.contentWindow;
    if (!frameWindow) return;
    try {
      frameWindow.postMessage(
        {
          type: "od:slide-step",
          delta,
          slide: next,
          key: delta > 0 ? "ArrowRight" : "ArrowLeft",
        },
        "*",
      );
      frameWindow.focus();
    } catch {
      // ignore cross-origin frame errors
    }
  };

  const handleCanvasPinClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!annotateMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPercent = Math.max(
      0,
      Math.min(100, Math.round(((event.clientX - rect.left) / rect.width) * 100)),
    );
    const yPercent = Math.max(
      0,
      Math.min(100, Math.round(((event.clientY - rect.top) / rect.height) * 100)),
    );
    const id = nextPinIdRef.current;
    nextPinIdRef.current += 1;
    setPins((prev) => [...prev, { id, xPercent, yPercent, note: "" }]);
    setActivePinId(id);
  };

  const stepImageZoom = (direction: -1 | 1) => {
    const current = imageZoom ?? 100;
    const next =
      direction > 0
        ? (ZOOM_STEPS.find((step) => step > current) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1])
        : ([...ZOOM_STEPS].reverse().find((step) => step < current) ?? ZOOM_STEPS[0]);
    setImageZoom(next ?? 100);
  };

  const handleReviewKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA" ||
      target?.tagName === "SELECT" ||
      target?.isContentEditable
    ) {
      return;
    }
    if ((event.key === "[" || event.key === "]") && items.length > 1 && activeItem) {
      event.preventDefault();
      const idx = items.findIndex((item) => item.id === activeItem.id);
      const delta = event.key === "]" ? 1 : -1;
      const next = items[(idx + delta + items.length) % items.length];
      if (next) {
        setSelectedId(next.id);
        setLintError(null);
        setSpecError(null);
        setPins([]);
        setActivePinId(null);
      }
      return;
    }
    if (deckMode && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      handleStepSlide(event.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if (activeItem?.kind === "image" && !compareMode) {
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        stepImageZoom(1);
      } else if (event.key === "-") {
        event.preventDefault();
        stepImageZoom(-1);
      } else if (event.key === "0") {
        event.preventDefault();
        setImageZoom(null);
      }
    }
  };

  const handleSubmitReviewNote = () => {
    const trimmed = reviewNote.trim();
    const annotatedPins = pins.filter((pin) => pin.note.trim().length > 0);
    if ((!trimmed && annotatedPins.length === 0) || !activeItem) return;
    const refPath = activeItem.absolutePath ?? activeItem.filePath;
    const viewportNote =
      viewport !== "fit"
        ? ` (reviewed at ${viewport} ${VIEWPORT_WIDTHS[viewport]}px viewport)`
        : "";
    const parts: string[] = [];
    if (trimmed) {
      parts.push(trimmed);
    }
    if (annotatedPins.length > 0) {
      parts.push(
        "Pinned visual annotations:\n" +
          annotatedPins
            .map(
              (pin, idx) =>
                `- Pin #${idx + 1} (${pin.xPercent}% x, ${pin.yPercent}% y): ${pin.note.trim()}`,
            )
            .join("\n"),
      );
    }
    const promptText = `Update ${activeItem.title} (${refPath})${viewportNote}:\n${parts.join("\n\n")}`;
    setReviewNote("");
    setPins([]);
    setAnnotateMode(false);
    dispatchToComposer(promptText, gt("Review feedback added"));
  };

  const quickFeedbackChips = [
    {
      id: "spacing",
      label: gt("Tighten spacing"),
      note: gt("Tighten vertical rhythm and card padding so the layout feels crisper."),
    },
    {
      id: "contrast",
      label: gt("Improve contrast"),
      note: gt("Increase text/surface contrast and make the primary CTA stand out more clearly."),
    },
    {
      id: "typography",
      label: gt("Refine typography"),
      note: gt("Sharpen display vs. body typography scale, line-height, and visual hierarchy."),
    },
    {
      id: "mobile",
      label: gt("Fix mobile layout"),
      note: gt("Make the mobile 390px layout stack cleanly without overflow or cramped controls."),
    },
    {
      id: "bolder",
      label: gt("Make it bolder"),
      note: gt("Push the visual craft further with stronger focal hierarchy and cleaner framing."),
    },
  ] as const;

  const viewportOptions: ReadonlyArray<{
    readonly id: ViewportPreset;
    readonly label: string;
    readonly icon: typeof MonitorIcon;
  }> = [
    { id: "fit", label: gt("Fit"), icon: Maximize2Icon },
    { id: "desktop", label: gt("Desktop"), icon: MonitorIcon },
    { id: "tablet", label: gt("Tablet"), icon: TabletIcon },
    { id: "mobile", label: gt("Mobile"), icon: SmartphoneIcon },
  ];

  const handleCopyLink = () => {
    const target = activeItem?.previewUrl
      ? resolvePreviewableUrl(activeItem.previewUrl, httpBaseUrl)
      : activeItem?.absolutePath;
    if (!target) return;
    void navigator.clipboard?.writeText(target).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1500);
    });
  };

  const handleOpenExternal = (url: string) => {
    const resolvedUrl = resolvePreviewableUrl(url, httpBaseUrl);
    const api = readLocalApi();
    if (api) {
      void api.shell.openExternal(resolvedUrl);
    } else {
      window.open(resolvedUrl, "_blank", "noopener,noreferrer");
    }
  };

  if (!activeItem) {
    return (
      <div className="p-8 text-center text-xs text-muted-foreground">
        <T>No previewable Open Design output selected.</T>
      </div>
    );
  }

  const hasSubmittableFeedback =
    reviewNote.trim().length > 0 || pins.some((pin) => pin.note.trim().length > 0);
  const imageBackdropStyle =
    imageBackdrop === "checker"
      ? CHECKERBOARD_STYLE
      : imageBackdrop === "light"
        ? { backgroundColor: "#f4f4f5" }
        : { backgroundColor: "#09090b" };

  return (
    <div onKeyDown={handleReviewKeyDown} className="flex flex-col">
      <DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
          <div className="flex min-w-0 items-center gap-2">
            <ArtifactKindIcon kind={activeItem.kind} />
            <div className="min-w-0">
              <DialogTitle>
                <span className="truncate">{activeItem.title}</span>
              </DialogTitle>
              <DialogDescription>{formatStudioPreviewSubtitle(activeItem)}</DialogDescription>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {items.length >= 2 ? (
              <Button
                type="button"
                size="xs"
                variant={compareMode ? "secondary" : "outline"}
                onClick={() => {
                  setCompareMode((prev) => {
                    const next = !prev;
                    if (next) setAnnotateMode(false);
                    return next;
                  });
                }}
              >
                <Columns2Icon className="size-3.5" />
                <T>Compare</T>
              </Button>
            ) : null}

            {!compareMode && activeItem.kind === "html" ? (
              <div className="inline-flex items-center rounded-lg border border-border/70 bg-muted/40 p-0.5">
                {viewportOptions.map((preset) => {
                  const Icon = preset.icon;
                  const active = viewport === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setViewport(preset.id)}
                      className={cn(
                        "od-pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs",
                        active
                          ? "bg-background font-medium text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3" />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {!compareMode && activeItem.kind === "html" ? (
              <Button
                type="button"
                size="xs"
                variant={deckMode ? "secondary" : "outline"}
                onClick={() => {
                  setDeckMode((prev) => !prev);
                  setSlideIndex(1);
                }}
              >
                <PresentationIcon className="size-3.5" />
                <T>Deck</T>
              </Button>
            ) : null}

            {canAnnotate ? (
              <Button
                type="button"
                size="xs"
                variant={annotateMode ? "secondary" : "outline"}
                onClick={() => setAnnotateMode((prev) => !prev)}
              >
                <MapPinIcon className="size-3.5" />
                <span>{annotateMode ? <T>Pinning</T> : <T>Pin note</T>}</span>
                {pins.length > 0 ? (
                  <span className="rounded-xs bg-success/15 px-1 text-3xs font-medium tabular-nums text-success">
                    {pins.length}
                  </span>
                ) : null}
              </Button>
            ) : null}

            {activeItem.kind === "html" && environmentId ? (
              <Button
                type="button"
                size="xs"
                variant={inspectorTab === "specs" ? "secondary" : "outline"}
                onClick={() => {
                  if (inspectorTab === "specs") {
                    setInspectorTab(null);
                  } else {
                    void handleInspectSpec();
                  }
                }}
                disabled={inspectingSpec}
              >
                <Code2Icon
                  className={cn(
                    "size-3.5",
                    inspectorTab === "specs" && "text-success",
                    inspectingSpec && "animate-pulse",
                  )}
                />
                <span>{inspectingSpec ? <T>Reading…</T> : <T>Specs</T>}</span>
              </Button>
            ) : null}

            {activeItem.kind === "html" && environmentId ? (
              <Button
                type="button"
                size="xs"
                variant={inspectorTab === "lint" ? "secondary" : "outline"}
                onClick={() => void handleRunLint()}
                disabled={linting}
              >
                <ShieldCheckIcon className={cn("size-3.5", linting && "animate-pulse")} />
                <span>{linting ? <T>Linting…</T> : <T>Visual Lint</T>}</span>
                {activeLint ? (
                  <span
                    className={cn(
                      "rounded-xs px-1 text-3xs font-medium tabular-nums",
                      activeLint.findings.length === 0
                        ? "bg-success/15 text-success"
                        : "bg-warning/15 text-warning",
                    )}
                  >
                    {activeLint.findings.length}
                  </span>
                ) : null}
              </Button>
            ) : null}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Reload preview")}
                    onClick={() => setReloadNonce((n) => n + 1)}
                  />
                }
              >
                <RefreshCwIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="bottom">{gt("Reload preview")}</TooltipPopup>
            </Tooltip>

            {activeItem.previewUrl ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Pin in T3 right panel")}
                      onClick={() => {
                        if (activeItem.previewUrl) {
                          onOpenInRightPanel(activeItem.previewUrl);
                          onClose();
                        }
                      }}
                    />
                  }
                >
                  <PanelsTopLeftIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Pin in T3 right panel")}</TooltipPopup>
              </Tooltip>
            ) : null}

            {activeItem.absolutePath && threadRef ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Open source file")}
                      onClick={() => {
                        if (!activeItem.absolutePath) return;
                        useRightPanelStore.getState().openFile(threadRef, activeItem.absolutePath);
                        onClose();
                      }}
                    />
                  }
                >
                  <FileCode2Icon className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Open source file")}</TooltipPopup>
              </Tooltip>
            ) : null}

            {activeItem.absolutePath && onRevealFile ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Reveal in Finder")}
                      onClick={() => {
                        if (activeItem.absolutePath) onRevealFile(activeItem.absolutePath);
                      }}
                    />
                  }
                >
                  <FolderOpenIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Reveal in Finder")}</TooltipPopup>
              </Tooltip>
            ) : null}

            {activeItem.previewUrl || activeItem.absolutePath ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Copy preview link")}
                      onClick={handleCopyLink}
                    />
                  }
                >
                  {copiedLink ? (
                    <CheckIcon className="size-3.5 text-success" />
                  ) : (
                    <CopyIcon className="size-3.5" />
                  )}
                </TooltipTrigger>
                <TooltipPopup side="bottom">
                  {copiedLink ? gt("Copied!") : gt("Copy preview link")}
                </TooltipPopup>
              </Tooltip>
            ) : null}

            {activeItem.studioUrl ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Open in browser")}
                      onClick={() => {
                        if (activeItem.studioUrl) handleOpenExternal(activeItem.studioUrl);
                      }}
                    />
                  }
                >
                  <ExternalLinkIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{gt("Open in browser")}</TooltipPopup>
              </Tooltip>
            ) : null}
          </div>
        </div>
      </DialogHeader>

      <div className="flex h-136 max-h-[68vh] min-h-96 divide-x divide-border/60 overflow-hidden border-t border-border/60">
        {items.length > 1 ? (
          <div className="w-52 shrink-0 bg-muted/20">
            <div className="border-b border-border/60 px-3 py-2 text-2xs font-medium text-muted-foreground">
              <T>Outputs</T> ({items.length})
            </div>
            <ScrollArea className="h-[calc(100%-2.25rem)]">
              <div className="space-y-0.5 p-2">
                {items.map((item) => {
                  const selected = item.id === activeItem.id;
                  const itemLint = lintByItemId[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setLintError(null);
                        setSpecError(null);
                        setPins([]);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                        selected
                          ? "bg-secondary text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <ArtifactKindIcon kind={item.kind} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{item.title}</span>
                        <span className="block truncate text-3xs opacity-75">{item.filePath}</span>
                      </span>
                      {itemLint ? (
                        <span
                          className={cn(
                            "shrink-0 rounded-xs px-1 text-3xs font-medium tabular-nums",
                            itemLint.findings.length === 0
                              ? "bg-success/15 text-success"
                              : "bg-warning/15 text-warning",
                          )}
                        >
                          {itemLint.findings.length}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
          </div>
        ) : null}

        <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center overflow-auto bg-muted/35 p-3 scrollbar-gutter-both">
          {compareMode && compareItem ? (
            <div key="compare" className="od-view-enter flex h-full w-full flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/85 px-3 py-1.5">
                <div className="flex items-center gap-2 text-2xs">
                  <span className="rounded-xs bg-success/15 px-1.5 py-0.5 font-mono font-semibold text-success">
                    A
                  </span>
                  <span className="max-w-44 truncate font-medium text-foreground">
                    {activeItem.title}
                  </span>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    const prevA = activeItem.id;
                    const prevB = compareItem.id;
                    setSelectedId(prevB);
                    setCompareId(prevA);
                  }}
                >
                  <ArrowLeftRightIcon className="size-3" />
                  <T>Swap</T>
                </Button>
                <div className="flex items-center gap-2 text-2xs">
                  <span className="rounded-xs bg-secondary px-1.5 py-0.5 font-mono font-semibold text-foreground">
                    B
                  </span>
                  <select
                    aria-label={gt("Choose comparison output")}
                    value={compareItem.id}
                    onChange={(event) => setCompareId(event.target.value)}
                    className="h-6 max-w-48 rounded-md border border-border/70 bg-background px-2 text-2xs text-foreground outline-none focus:border-ring"
                  >
                    {items
                      .filter((item) => item.id !== activeItem.id)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    { slot: "A", item: activeItem },
                    { slot: "B", item: compareItem },
                  ] as const
                ).map(({ slot, item }) => (
                  <div
                    key={`${slot}:${item.id}:${reloadNonce}`}
                    className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border/70 bg-background shadow-sm"
                  >
                    <div className="flex items-center justify-between border-b border-border/60 bg-muted/30 px-2.5 py-1 text-2xs">
                      <span className="truncate font-medium text-foreground">
                        {slot}: {item.title}
                      </span>
                      <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                        {item.kind.toUpperCase()}
                      </span>
                    </div>
                    <div
                      className={cn(
                        "flex min-h-0 flex-1 items-center justify-center overflow-auto p-2 scrollbar-gutter-both",
                        item.kind !== "image" && "bg-background",
                      )}
                      style={item.kind === "image" ? imageBackdropStyle : undefined}
                    >
                      {item.kind === "image" && item.previewUrl ? (
                        <img
                          src={resolvePreviewableUrl(item.previewUrl, httpBaseUrl)}
                          alt={item.title}
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : item.previewUrl ? (
                        <iframe
                          src={resolvePreviewableUrl(item.previewUrl, httpBaseUrl)}
                          title={item.title}
                          sandbox="allow-scripts allow-forms allow-popups"
                          className="h-full w-full border-0 bg-background"
                        />
                      ) : (
                        <span className="text-2xs text-muted-foreground">
                          <T>No live preview URL</T>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {annotateMode ? (
                <div className="od-pop-in pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-success/40 bg-popover/95 px-3 py-1 text-2xs font-medium text-foreground shadow-md backdrop-blur-sm">
                  <T>Pin mode active: click anywhere on the preview to drop a numbered note</T>
                </div>
              ) : null}
              {activeItem.kind === "image" && activeItem.previewUrl ? (
                <>
                  <div
                    className="relative inline-flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-lg border border-border/70 p-4 shadow-sm transition-colors"
                    style={imageBackdropStyle}
                  >
                    <img
                      key={`${activeItem.id}:${reloadNonce}`}
                      src={resolvePreviewableUrl(activeItem.previewUrl, httpBaseUrl)}
                      alt={activeItem.title}
                      style={
                        imageZoom !== null
                          ? { transform: `scale(${imageZoom / 100})`, transformOrigin: "center" }
                          : undefined
                      }
                      className="max-h-full max-w-full object-contain transition-transform duration-150 motion-reduce:transition-none"
                    />
                    {annotateMode || pins.length > 0 ? (
                      <div
                        onClick={handleCanvasPinClick}
                        className={cn(
                          "absolute inset-0 rounded-lg",
                          annotateMode ? "cursor-crosshair bg-success/5" : "pointer-events-none",
                        )}
                      >
                        {pins.map((pin, idx) => {
                          const isActive = activePinId === pin.id;
                          return (
                            <button
                              key={pin.id}
                              type="button"
                              aria-label={gt("Focus pin {index}", { index: idx + 1 })}
                              onClick={(event) => {
                                event.stopPropagation();
                                setActivePinId(pin.id);
                              }}
                              style={{ left: `${pin.xPercent}%`, top: `${pin.yPercent}%` }}
                              className={cn(
                                "pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-background text-3xs font-semibold shadow-sm transition-transform",
                                isActive
                                  ? "scale-125 bg-warning text-warning-foreground ring-2 ring-warning/50"
                                  : "bg-success text-success-foreground hover:scale-110",
                              )}
                            >
                              {idx + 1}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  {/* Floating Backdrop & Zoom Bar for Images / Logos */}
                  <div className="od-pop-in absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border/80 bg-popover/95 px-2.5 py-1 shadow-lg backdrop-blur-md">
                    <div className="inline-flex items-center gap-0.5 rounded-full bg-muted/60 p-0.5">
                      {(
                        [
                          { id: "dark", label: gt("Dark") },
                          { id: "light", label: gt("Light") },
                          { id: "checker", label: gt("Grid") },
                        ] as const
                      ).map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          onClick={() => setImageBackdrop(bg.id)}
                          className={cn(
                            "rounded-full px-2 py-0.5 text-3xs font-medium transition-colors",
                            imageBackdrop === bg.id
                              ? "bg-background text-foreground shadow-2xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {bg.label}
                        </button>
                      ))}
                    </div>
                    <span aria-hidden="true" className="h-3.5 w-px bg-border/70" />
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Zoom out")}
                      onClick={() => stepImageZoom(-1)}
                    >
                      <MinusIcon className="size-3" />
                    </Button>
                    <button
                      type="button"
                      onClick={() => setImageZoom(null)}
                      className="min-w-10 rounded-md px-1.5 py-0.5 text-center font-mono text-3xs font-medium tabular-nums text-foreground hover:bg-muted"
                    >
                      {imageZoom === null ? gt("Fit") : `${imageZoom}%`}
                    </button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Zoom in")}
                      onClick={() => stepImageZoom(1)}
                    >
                      <PlusIcon className="size-3" />
                    </Button>
                  </div>
                </>
              ) : (activeItem.kind === "video" || activeItem.kind === "audio") &&
                activeItem.previewUrl ? (
                <OpenDesignArtifactMedia
                  key={`${activeItem.id}:${reloadNonce}`}
                  kind={activeItem.kind}
                  src={resolvePreviewableUrl(activeItem.previewUrl, httpBaseUrl)}
                  title={activeItem.title}
                  onOpenExternal={() =>
                    activeItem.previewUrl
                      ? handleOpenExternal(activeItem.previewUrl)
                      : onOpenInRightPanel("")
                  }
                  className="max-h-full w-full max-w-3xl rounded-lg border border-border/70 shadow-sm"
                />
              ) : activeItem.kind === "other" ? (
                <div className="flex max-w-sm flex-col items-center gap-2 rounded-lg border border-border/70 bg-background p-4 text-center shadow-sm">
                  <FileCode2Icon aria-hidden className="size-5 text-muted-foreground" />
                  <div className="text-xs font-medium text-foreground">{activeItem.title}</div>
                  <p className="text-2xs text-muted-foreground">
                    <T>This file type has no in-app preview.</T>
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {activeItem.previewUrl ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          if (activeItem.previewUrl) handleOpenExternal(activeItem.previewUrl);
                        }}
                      >
                        <ExternalLinkIcon className="size-3.5" />
                        <T>Open externally</T>
                      </Button>
                    ) : null}
                    {activeItem.absolutePath && threadRef ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          if (!activeItem.absolutePath) return;
                          useRightPanelStore
                            .getState()
                            .openFile(threadRef, activeItem.absolutePath);
                          onClose();
                        }}
                      >
                        <FileCode2Icon className="size-3.5" />
                        <T>Open source file</T>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : activeItem.previewUrl ? (
                <div
                  className={cn(
                    "od-view-enter flex h-full flex-col overflow-hidden rounded-lg border border-border/80 bg-background shadow-sm transition-[width] duration-300 ease-out motion-reduce:transition-none",
                    frameWidth === null ? "w-full" : "max-w-full",
                  )}
                  style={frameWidth !== null ? { width: `${frameWidth}px` } : undefined}
                >
                  {frameWidth !== null ? (
                    <div className="flex items-center justify-between border-b border-border/60 bg-muted/40 px-2.5 py-1 text-3xs text-muted-foreground">
                      <span className="font-mono">{frameWidth}px</span>
                      <span className="truncate">{activeItem.title}</span>
                    </div>
                  ) : null}
                  <div className="relative flex min-h-0 flex-1">
                    <iframe
                      ref={iframeRef}
                      key={`${activeItem.id}:${reloadNonce}`}
                      src={resolvePreviewableUrl(activeItem.previewUrl, httpBaseUrl)}
                      title={activeItem.title}
                      sandbox="allow-scripts allow-forms allow-popups"
                      className="h-full w-full flex-1 border-0 bg-background"
                    />
                    {annotateMode || pins.length > 0 ? (
                      <div
                        onClick={handleCanvasPinClick}
                        className={cn(
                          "absolute inset-0",
                          annotateMode ? "cursor-crosshair bg-success/5" : "pointer-events-none",
                        )}
                      >
                        {pins.map((pin, idx) => {
                          const isActive = activePinId === pin.id;
                          return (
                            <button
                              key={pin.id}
                              type="button"
                              aria-label={gt("Focus pin {index}", { index: idx + 1 })}
                              onClick={(event) => {
                                event.stopPropagation();
                                setActivePinId(pin.id);
                              }}
                              style={{ left: `${pin.xPercent}%`, top: `${pin.yPercent}%` }}
                              className={cn(
                                "pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-background text-3xs font-semibold shadow-sm transition-transform",
                                isActive
                                  ? "scale-125 bg-warning text-warning-foreground ring-2 ring-warning/50"
                                  : "bg-success text-success-foreground hover:scale-110",
                              )}
                            >
                              {idx + 1}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  {deckMode ? (
                    <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border/80 bg-popover/95 px-2.5 py-1 shadow-lg backdrop-blur-md">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => handleStepSlide(-1)}
                      >
                        <ChevronLeftIcon className="size-3.5" />
                        <T>Prev</T>
                      </Button>
                      <span className="px-1.5 font-mono text-2xs font-medium tabular-nums text-foreground">
                        {gt("Slide {index}", { index: slideIndex })}
                      </span>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => handleStepSlide(1)}
                      >
                        <T>Next</T>
                        <ChevronRightIcon className="size-3.5" />
                      </Button>
                      <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border/70" />
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={exportingFormat !== null}
                        onClick={() => void handleDirectExport("pptx")}
                      >
                        {exportingFormat === "pptx" ? (
                          <Loader2Icon className="size-3 animate-spin" />
                        ) : (
                          <DownloadIcon className="size-3" />
                        )}
                        <T>Export PPTX</T>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-2 text-center text-xs text-muted-foreground">
                  <p>
                    <T>This local artifact does not have a live preview URL yet.</T>
                  </p>
                  {activeItem.absolutePath && threadRef ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        if (!activeItem.absolutePath) return;
                        useRightPanelStore.getState().openFile(threadRef, activeItem.absolutePath);
                        onClose();
                      }}
                    >
                      <FileCode2Icon className="size-3.5" />
                      <T>Open source file</T>
                    </Button>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>

        {inspectorTab !== null ? (
          <div className="od-drawer-enter flex w-80 shrink-0 flex-col bg-background">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-2.5 py-2">
              <div className="inline-flex items-center rounded-full border border-border/60 bg-muted/40 p-0.5">
                <button
                  type="button"
                  onClick={() => void handleInspectSpec()}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs font-medium transition-colors",
                    inspectorTab === "specs"
                      ? "bg-success/15 text-success"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Code2Icon className="size-3" />
                  <T>Specs</T>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunLint()}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs font-medium transition-colors",
                    inspectorTab === "lint"
                      ? "bg-success/15 text-success"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ShieldCheckIcon className="size-3" />
                  <T>Lint</T>
                  {activeLint ? (
                    <span className="tabular-nums">({activeLint.findings.length})</span>
                  ) : null}
                </button>
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label={gt("Refresh inspector")}
                  onClick={() => {
                    if (inspectorTab === "specs") void handleInspectSpec(true);
                    else void handleRunLint();
                  }}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <RefreshCwIcon
                    className={cn("size-3", (linting || inspectingSpec) && "animate-spin")}
                  />
                </button>
                <button
                  type="button"
                  aria-label={gt("Close inspector panel")}
                  onClick={() => setInspectorTab(null)}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            </div>

            <ScrollArea className="flex-1">
              {inspectorTab === "specs" ? (
                <div key="specs" className="od-view-enter space-y-4 p-3">
                  {inspectingSpec ? (
                    <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                      <Loader2Icon className="size-3.5 animate-spin text-success" />
                      <span>
                        <T>Extracting color tokens, typography, and layout specs…</T>
                      </span>
                    </div>
                  ) : specError ? (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-2xs text-destructive">
                      {specError}
                    </div>
                  ) : activeSpec ? (
                    <>
                      {/* Framework-Aware Code Handoff */}
                      <div className="space-y-2 rounded-xl border border-success/35 bg-success/5 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-2xs font-semibold text-foreground">
                            <T>Framework Code Handoff</T>
                          </span>
                          <span className="font-mono text-3xs text-success">
                            <T>Studio</T>
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {(
                            [
                              { id: "react-tailwind", label: gt("React + Tailwind") },
                              { id: "nextjs", label: gt("Next.js") },
                              { id: "vue-svelte", label: gt("Vue / Svelte") },
                              { id: "html-css", label: gt("HTML & CSS") },
                            ] as const
                          ).map((fw) => (
                            <button
                              key={fw.id}
                              type="button"
                              onClick={() => setHandoffFramework(fw.id)}
                              className={cn(
                                "rounded-md border px-2 py-1 text-left text-3xs font-medium transition-colors",
                                handoffFramework === fw.id
                                  ? "border-success/50 bg-success/15 text-success"
                                  : "border-border/60 bg-background/70 text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {fw.label}
                            </button>
                          ))}
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={handingOff}
                          onClick={() => void handleFrameworkHandoff()}
                        >
                          {handingOff ? (
                            <Loader2Icon className="size-3 animate-spin" />
                          ) : (
                            <SendIcon className="size-3 text-success" />
                          )}
                          <T>Handoff & Generate Code</T>
                        </Button>
                      </div>

                      {/* 1-Click Token Exports */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            handleCopyToken(
                              "tailwind",
                              activeSpec.tailwindThemeCss,
                              gt("Tailwind @theme"),
                            )
                          }
                        >
                          {copiedTokenKey === "tailwind" ? (
                            <CheckIcon className="size-3 text-success" />
                          ) : (
                            <CopyIcon className="size-3" />
                          )}
                          <T>Copy @theme</T>
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            handleCopyToken("css", activeSpec.cssTokens, gt("CSS :root tokens"))
                          }
                        >
                          {copiedTokenKey === "css" ? (
                            <CheckIcon className="size-3 text-success" />
                          ) : (
                            <CopyIcon className="size-3" />
                          )}
                          <T>Copy CSS :root</T>
                        </Button>
                      </div>

                      {/* Color Palette */}
                      {activeSpec.colors.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
                            <PaletteIcon className="size-3 text-success" />
                            <T>Color Palette</T>
                            <span className="font-mono">({activeSpec.colors.length})</span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            {activeSpec.colors.slice(0, 16).map((color) => {
                              const tokenKey = `color:${color.value}`;
                              const copyValue = color.varName
                                ? `var(${color.varName})`
                                : color.value;
                              return (
                                <button
                                  key={tokenKey}
                                  type="button"
                                  onClick={() => handleCopyToken(tokenKey, copyValue, copyValue)}
                                  className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/50 px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-card"
                                >
                                  <span
                                    className="size-4 shrink-0 rounded-md border border-border/70 shadow-2xs"
                                    style={{ backgroundColor: color.value }}
                                  />
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate font-mono text-3xs font-medium text-foreground">
                                      {color.value}
                                    </span>
                                    <span className="block truncate font-mono text-4xs text-muted-foreground">
                                      {color.varName ?? gt("{count} uses", { count: color.count })}
                                    </span>
                                  </span>
                                  {copiedTokenKey === tokenKey ? (
                                    <CheckIcon className="size-3 shrink-0 text-success" />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {/* Typography */}
                      {activeSpec.fonts.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
                            <TypeIcon className="size-3 text-success" />
                            <T>Typography</T>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {activeSpec.fonts.map((font) => (
                              <button
                                key={font}
                                type="button"
                                onClick={() => handleCopyToken(`font:${font}`, font, font)}
                                className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/60 px-2.5 py-0.5 text-3xs font-medium text-foreground transition-colors hover:border-border hover:bg-card"
                              >
                                <span>{font}</span>
                                {copiedTokenKey === `font:${font}` ? (
                                  <CheckIcon className="size-2.5 text-success" />
                                ) : null}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* Section Outline */}
                      {activeSpec.sections.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
                            <ListTreeIcon className="size-3 text-muted-foreground" />
                            <T>Section Outline</T>
                          </div>
                          <div className="space-y-1">
                            {activeSpec.sections.slice(0, 10).map((section, idx) => (
                              <div
                                key={section}
                                className="flex items-center gap-1.5 rounded-md border border-border/50 bg-muted/20 px-2 py-1 text-3xs text-foreground"
                              >
                                <span className="font-mono text-4xs text-muted-foreground tabular-nums">
                                  {idx + 1}.
                                </span>
                                <span className="truncate">{section}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* CSS Custom Properties */}
                      {activeSpec.cssVariables.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-3xs font-semibold tracking-wide text-muted-foreground uppercase">
                            <Code2Icon className="size-3 text-muted-foreground" />
                            <T>CSS Variables</T>
                            <span className="font-mono">({activeSpec.cssVariables.length})</span>
                          </div>
                          <div className="space-y-1">
                            {activeSpec.cssVariables.slice(0, 18).map((v) => (
                              <button
                                key={v.name}
                                type="button"
                                onClick={() =>
                                  handleCopyToken(`var:${v.name}`, `${v.name}: ${v.value};`, v.name)
                                }
                                className="flex w-full items-center justify-between gap-2 rounded-md border border-border/50 bg-card/40 px-2 py-1 text-left font-mono text-3xs transition-colors hover:border-border hover:bg-card"
                              >
                                <span className="truncate text-foreground">{v.name}</span>
                                <span className="max-w-28 shrink-0 truncate text-muted-foreground">
                                  {v.value}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Click Specs to inspect colors, typography, CSS variables, and handoff
                        tokens.
                      </T>
                    </p>
                  )}
                </div>
              ) : (
                <div key="lint" className="od-view-enter space-y-2.5 p-3">
                  {linting ? (
                    <p className="text-xs text-muted-foreground">
                      <T>Scanning HTML for anti-slop, contrast, typography, and layout issues…</T>
                    </p>
                  ) : lintError ? (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-2xs text-destructive">
                      {lintError}
                    </div>
                  ) : activeLint ? (
                    activeLint.findings.length === 0 ? (
                      <div className="flex items-start gap-2 rounded-lg border border-success/40 bg-success/10 p-3 text-xs text-success">
                        <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" />
                        <div>
                          <div className="font-medium">
                            <T>Clean visual pass</T>
                          </div>
                          <div className="mt-0.5 text-2xs opacity-90">
                            <T>
                              No anti-slop or structural hygiene issues detected by Open Design.
                            </T>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-2xs font-medium text-warning">
                            {gt("{count} issue(s) found", { count: activeLint.findings.length })}
                          </span>
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onClick={() => {
                              const refPath = activeItem.absolutePath ?? activeItem.filePath;
                              const body =
                                activeLint.agentMessage ||
                                activeLint.findings
                                  .map(
                                    (f) =>
                                      `- [${f.severity}] ${f.message}${f.fix ? ` Fix: ${f.fix}` : ""}`,
                                  )
                                  .join("\n");
                              dispatchToComposer(
                                `Fix these Open Design visual lint findings in ${activeItem.title} (${refPath}):\n\n${body}`,
                                gt("Lint fixes added to composer"),
                              );
                            }}
                          >
                            <SendIcon className="size-3" />
                            <T>Send fixes</T>
                          </Button>
                        </div>
                        <div className="space-y-2">
                          {activeLint.findings.map((finding) => (
                            <div
                              key={`${finding.id}:${finding.message}`}
                              className="space-y-1 rounded-lg border border-border/70 bg-card/60 p-2.5"
                            >
                              <div className="flex items-center gap-1.5">
                                <AlertTriangleIcon className="size-3 shrink-0 text-warning" />
                                <span className="rounded-xs bg-warning/15 px-1 py-0.5 font-mono text-3xs font-medium text-warning">
                                  {finding.severity}
                                </span>
                                <span className="truncate font-mono text-3xs text-muted-foreground">
                                  {finding.id}
                                </span>
                              </div>
                              <p className="text-2xs text-foreground">{finding.message}</p>
                              {finding.fix ? (
                                <p className="text-3xs text-muted-foreground">{finding.fix}</p>
                              ) : null}
                              {finding.snippet ? (
                                <code className="block truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
                                  {finding.snippet}
                                </code>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </>
                    )
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      <T>Click Visual Lint to scan this artifact with Open Design's engine.</T>
                    </p>
                  )}
                </div>
              )}
            </ScrollArea>
          </div>
        ) : null}
      </div>

      <div className="space-y-2 border-t border-border/60 bg-background px-4 py-3">
        {actionReceipt ? (
          <div className="od-pop-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/35 bg-success/10 px-3 py-2 text-2xs">
            <div className="flex min-w-0 items-center gap-2">
              <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />
              <div className="min-w-0">
                <span className="font-medium text-foreground">{actionReceipt.title}</span>
                <span className="ml-2 truncate font-mono text-3xs text-muted-foreground">
                  {actionReceipt.outputPath}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onRevealFile ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => onRevealFile(actionReceipt.outputPath)}
                >
                  <FolderOpenIcon className="size-3" />
                  <T>Reveal</T>
                </Button>
              ) : null}
              {threadRef ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    useRightPanelStore.getState().openFile(threadRef, actionReceipt.outputPath);
                    onClose();
                  }}
                >
                  <FileCode2Icon className="size-3" />
                  <T>Open</T>
                </Button>
              ) : null}
              {actionReceipt.kind === "handoff" ? (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => {
                    dispatchToComposer(
                      `Integrate the handed-off design artifact at ${actionReceipt.outputPath} cleanly into this codebase, matching existing components and styles.`,
                      gt("Handoff integration prompt ready"),
                    );
                  }}
                >
                  <SendIcon className="size-3" />
                  <T>Integrate in code</T>
                </Button>
              ) : null}
              <button
                type="button"
                aria-label={gt("Dismiss notice")}
                onClick={() => setActionReceipt(null)}
                className="inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          </div>
        ) : null}

        {pins.length > 0 ? (
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/25 p-2">
            <div className="flex items-center justify-between gap-2 text-3xs font-medium text-muted-foreground">
              <span>
                {gt("Pinned annotations ({count}). Click canvas to drop another pin.", {
                  count: pins.length,
                })}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPins([]);
                  setActivePinId(null);
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                <T>Clear pins</T>
              </button>
            </div>
            <div className="max-h-24 space-y-1 overflow-y-auto">
              {pins.map((pin, idx) => {
                const isActive = activePinId === pin.id;
                return (
                  <div
                    key={pin.id}
                    onMouseEnter={() => setActivePinId(pin.id)}
                    onMouseLeave={() => setActivePinId((prev) => (prev === pin.id ? null : prev))}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors",
                      isActive && "bg-success/10",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-3xs font-semibold",
                        isActive
                          ? "bg-warning text-warning-foreground"
                          : "bg-success text-success-foreground",
                      )}
                    >
                      {idx + 1}
                    </span>
                    <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                      {pin.xPercent}%,{pin.yPercent}%
                    </span>
                    <input
                      type="text"
                      autoFocus={isActive || idx === pins.length - 1}
                      value={pin.note}
                      onFocus={() => setActivePinId(pin.id)}
                      onChange={(event) => {
                        const nextNote = event.target.value;
                        setPins((prev) =>
                          prev.map((item) =>
                            item.id === pin.id ? { ...item, note: nextNote } : item,
                          ),
                        );
                      }}
                      placeholder={gt("Describe what to change at this spot...")}
                      className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-2xs text-foreground outline-none focus:ring-2 focus:ring-ring/50 focus:ring-inset"
                    />
                    <button
                      type="button"
                      aria-label={gt("Remove pin")}
                      onClick={() => {
                        setPins((prev) => prev.filter((item) => item.id !== pin.id));
                        setActivePinId((prev) => (prev === pin.id ? null : prev));
                      }}
                      className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {quickFeedbackChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() =>
                  setReviewNote((prev) => (prev.trim() ? `${prev.trim()} ${chip.note}` : chip.note))
                }
                className="rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                + {chip.label}
              </button>
            ))}
          </div>

          <div className="relative flex flex-wrap items-center gap-1">
            {activeItem.absolutePath && workspaceCwd && environmentId ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={handingOff}
                onClick={() => void handleHandoffToWorkspace()}
              >
                {handingOff ? (
                  <Loader2Icon className="size-3 animate-spin" />
                ) : (
                  <FolderOutputIcon className="size-3" />
                )}
                <T>Handoff</T>
              </Button>
            ) : null}

            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                const refPath = activeItem.absolutePath ?? activeItem.filePath;
                dispatchToComposer(
                  `/critique ${refPath}`,
                  gt("Visual critique queued in composer"),
                );
              }}
            >
              <ScanSearchIcon className="size-3" />
              <T>Critique</T>
            </Button>

            <Menu>
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={exportingFormat !== null}
                  />
                }
              >
                {exportingFormat ? (
                  <Loader2Icon className="size-3 animate-spin" />
                ) : (
                  <DownloadIcon className="size-3" />
                )}
                <span>
                  {exportingFormat
                    ? gt("Exporting {format}...", { format: exportingFormat.toUpperCase() })
                    : gt("Export")}
                </span>
              </MenuTrigger>
              <MenuPopup side="top" align="end" className="min-w-44">
                {(["pdf", "png", "pptx", "html"] as const).map((fmt) => (
                  <MenuItem key={fmt} onClick={() => void handleDirectExport(fmt)}>
                    <DownloadIcon className="size-3.5 text-muted-foreground" />
                    <span>{gt("Export {format} directly", { format: fmt.toUpperCase() })}</span>
                  </MenuItem>
                ))}
                <MenuSeparator />
                <MenuItem
                  onClick={() => {
                    const refPath = activeItem.absolutePath ?? activeItem.filePath;
                    dispatchToComposer(
                      `/export pdf ${refPath}`,
                      gt("Agent export queued in composer"),
                    );
                  }}
                >
                  <SendIcon className="size-3.5 text-muted-foreground" />
                  <T>Export via agent (/export)</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={reviewNote}
            onChange={(event) => setReviewNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                handleSubmitReviewNote();
              }
            }}
            placeholder={gt("Request changes on {name} (e.g. 'make hero darker, widen cards')…", {
              name: activeItem.title,
            })}
            className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring/50 focus:ring-inset"
          />
          <Button
            type="button"
            size="xs"
            disabled={!hasSubmittableFeedback}
            onClick={handleSubmitReviewNote}
          >
            <SendIcon className="size-3.5" />
            <T>Send feedback</T>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function OpenDesignOutputReviewDialog({
  open,
  onOpenChange,
  items,
  initialItemId,
  environmentId,
  threadRef,
  workspaceCwd,
  onOpenInRightPanel,
  onRevealFile,
  onSendToComposer,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly items: ReadonlyArray<StudioPreviewItem>;
  readonly initialItemId: string | null;
  readonly environmentId: EnvironmentId | null | undefined;
  readonly threadRef: ScopedThreadRef | null | undefined;
  readonly workspaceCwd?: string | null | undefined;
  readonly onOpenInRightPanel: (url: string) => void;
  readonly onRevealFile?: ((absolutePath: string) => void) | undefined;
  readonly onSendToComposer?: ((promptText: string) => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="w-full max-w-6xl overflow-hidden">
        {open ? (
          <OutputReviewBody
            key={initialItemId ?? "default"}
            items={items}
            initialItemId={initialItemId}
            environmentId={environmentId}
            threadRef={threadRef}
            workspaceCwd={workspaceCwd}
            onOpenInRightPanel={onOpenInRightPanel}
            onRevealFile={onRevealFile}
            onSendToComposer={onSendToComposer}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

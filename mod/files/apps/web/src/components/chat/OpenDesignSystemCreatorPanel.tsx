import { T, useGT } from "gt-react";
import {
  ArrowLeftRightIcon,
  CheckIcon,
  FileCode2Icon,
  FileTextIcon,
  ImageIcon,
  PaletteIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
  TypeIcon,
  UploadIcon,
  Wand2Icon,
} from "lucide-react";
import { type DragEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { type AnalyzedUploadedFile, analyzeUploadedDesignFile } from "./OpenDesignFileAnalyzer";
import { normalizeHexColor, parseHexLuminance, readableTextOn } from "./OpenDesignStudioShared";

export type DesignSystemRadiusFeel = "sharp" | "subtle" | "rounded" | "pill";

export interface DesignSystemRemixDraft {
  readonly title: string;
  readonly category: string;
  readonly summary: string;
  readonly bg: string;
  readonly surface: string;
  readonly fg: string;
  readonly accent: string;
  readonly fontDisplay: string;
  readonly fontBody: string;
  readonly fontMono: string;
  readonly radius: DesignSystemRadiusFeel;
  readonly notes: string;
  readonly sources: ReadonlyArray<string>;
  readonly files: ReadonlyArray<AnalyzedUploadedFile>;
}

export const INITIAL_REMIX_DRAFT: DesignSystemRemixDraft = {
  title: "",
  category: "Custom",
  summary: "",
  bg: "#0b1020",
  surface: "#131b2f",
  fg: "#f8fafc",
  accent: "#3b82f6",
  fontDisplay: '"Space Grotesk", Inter, system-ui, sans-serif',
  fontBody: "Inter, system-ui, sans-serif",
  fontMono: '"JetBrains Mono", ui-monospace, "SF Mono", monospace',
  radius: "rounded",
  notes: "",
  sources: [],
  files: [],
};

const DISPLAY_FONT_PRESETS: ReadonlyArray<{ readonly family: string; readonly stack: string }> = [
  { family: "Inter", stack: "Inter, system-ui, sans-serif" },
  { family: "Geist", stack: '"Geist", Inter, system-ui, sans-serif' },
  {
    family: "SF Pro Display",
    stack: '"SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  { family: "Space Grotesk", stack: '"Space Grotesk", Inter, sans-serif' },
  { family: "Playfair Display", stack: '"Playfair Display", Georgia, serif' },
  { family: "Instrument Serif", stack: '"Instrument Serif", Georgia, serif' },
  { family: "Newsreader", stack: '"Newsreader", Georgia, serif' },
  { family: "Fraunces", stack: '"Fraunces", Georgia, serif' },
  { family: "Plus Jakarta Sans", stack: '"Plus Jakarta Sans", Inter, sans-serif' },
  { family: "DM Sans", stack: '"DM Sans", Inter, sans-serif' },
  { family: "Syne", stack: '"Syne", Inter, sans-serif' },
  { family: "Helvetica Neue", stack: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
];

const MONO_FONT_PRESETS: ReadonlyArray<{ readonly family: string; readonly stack: string }> = [
  { family: "JetBrains Mono", stack: '"JetBrains Mono", ui-monospace, monospace' },
  { family: "Geist Mono", stack: '"Geist Mono", ui-monospace, monospace' },
  { family: "SF Mono", stack: '"SF Mono", ui-monospace, Menlo, monospace' },
  { family: "IBM Plex Mono", stack: '"IBM Plex Mono", ui-monospace, monospace' },
  { family: "Fira Code", stack: '"Fira Code", ui-monospace, monospace' },
  { family: "Space Mono", stack: '"Space Mono", ui-monospace, monospace' },
];

const CATEGORY_PRESETS = [
  "Custom",
  "Brand",
  "Product & SaaS",
  "Editorial",
  "Modern & Minimal",
  "Developer Tools",
  "Creative",
] as const;

const RADIUS_STYLES: Readonly<Record<DesignSystemRadiusFeel, string>> = {
  sharp: "2px",
  subtle: "6px",
  rounded: "12px",
  pill: "20px",
};

const SPECIMEN_HEADLINE_SAMPLE = "Design systems, remixed.";
const SPECIMEN_BODY_SAMPLE =
  "Combine palettes, typography, and brand files into a reusable token kit for every turn.";
const SPECIMEN_CODE_SAMPLE = "--accent: ";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function OpenDesignSystemCreatorPanel({
  draft,
  saving,
  onChangeDraft,
  onResetDraft,
  onSaveDesignSystem,
  onSendToAgent,
}: {
  readonly draft: DesignSystemRemixDraft;
  readonly saving: boolean;
  readonly onChangeDraft: (
    updater: (prev: DesignSystemRemixDraft) => DesignSystemRemixDraft,
  ) => void;
  readonly onResetDraft: () => void;
  readonly onSaveDesignSystem: () => void;
  readonly onSendToAgent: () => void;
}) {
  const gt = useGT();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [analyzingFiles, setAnalyzingFiles] = useState(false);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setAnalyzingFiles(true);
    try {
      const analyzed = await Promise.all(
        Array.from(fileList)
          .slice(0, 8)
          .map((file) => analyzeUploadedDesignFile(file)),
      );
      onChangeDraft((prev) => {
        const existingIds = new Set(prev.files.map((item) => item.id));
        const added = analyzed.filter((item) => !existingIds.has(item.id));
        const nextFiles = [...prev.files, ...added].slice(0, 8);
        const firstWithColors = added.find((item) => item.extractedColors.length >= 2);
        const firstWithFont = added.find(
          (item) => item.extractedFontDisplay || item.extractedFontMono,
        );
        const autoTitle =
          prev.title.trim() ||
          added[0]?.name
            .replace(/\.[^.]+$/, "")
            .replace(/[-_]+/g, " ")
            .replace(/\b[a-z]/g, (ch) => ch.toUpperCase()) ||
          "";
        const newSources = [...prev.sources, ...added.map((item) => `File: ${item.name}`)];
        return {
          ...prev,
          title: autoTitle,
          ...(firstWithColors
            ? {
                bg: firstWithColors.extractedColors[0] ?? prev.bg,
                surface: firstWithColors.extractedColors[1] ?? prev.surface,
                fg: firstWithColors.extractedColors[2] ?? prev.fg,
                accent:
                  firstWithColors.extractedColors[3] ??
                  firstWithColors.extractedColors[2] ??
                  prev.accent,
              }
            : {}),
          ...(firstWithFont?.extractedFontDisplay
            ? { fontDisplay: firstWithFont.extractedFontDisplay }
            : {}),
          ...(firstWithFont?.extractedFontBody
            ? { fontBody: firstWithFont.extractedFontBody }
            : {}),
          ...(firstWithFont?.extractedFontMono
            ? { fontMono: firstWithFont.extractedFontMono }
            : {}),
          sources: [...new Set(newSources)].slice(0, 8),
          files: nextFiles,
        };
      });
    } finally {
      setAnalyzingFiles(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    void handleFiles(event.dataTransfer.files);
  };

  const radiusCss = RADIUS_STYLES[draft.radius];
  const accentFg = readableTextOn(draft.accent);
  const surfaceFg = readableTextOn(draft.surface);
  const canSave = draft.title.trim().length > 0 && !saving;

  return (
    <div className="flex h-132 max-h-[72vh] min-h-96 divide-x divide-border/60 overflow-hidden border-t border-border/60">
      {/* Left Editor & Upload Column */}
      <div className="min-w-0 flex-1 bg-background">
        <ScrollArea className="h-full">
          <div className="space-y-4 p-4">
            {/* Identity row */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2 space-y-1">
                <label
                  htmlFor="od-ds-title"
                  className="block text-2xs font-medium text-muted-foreground"
                >
                  <T>Design system name</T>
                </label>
                <input
                  id="od-ds-title"
                  type="text"
                  value={draft.title}
                  onChange={(event) =>
                    onChangeDraft((prev) => ({ ...prev, title: event.target.value }))
                  }
                  placeholder={gt("e.g. Vantem Studio, Midnight Editorial...")}
                  className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring/50 focus:ring-inset"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="od-ds-category"
                  className="block text-2xs font-medium text-muted-foreground"
                >
                  <T>Category</T>
                </label>
                <select
                  id="od-ds-category"
                  value={draft.category}
                  onChange={(event) =>
                    onChangeDraft((prev) => ({ ...prev, category: event.target.value }))
                  }
                  className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring/50 focus:ring-inset"
                >
                  {CATEGORY_PRESETS.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Picked Remix Sources */}
            {draft.sources.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/60 bg-muted/25 px-2.5 py-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  <T>Remixed from:</T>
                </span>
                {draft.sources.map((src) => (
                  <span
                    key={src}
                    className="rounded-md bg-secondary px-1.5 py-0.5 text-2xs text-foreground"
                  >
                    {src}
                  </span>
                ))}
                <button
                  type="button"
                  onClick={onResetDraft}
                  className="ml-auto inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                >
                  <RotateCcwIcon className="size-3" />
                  <T>Reset</T>
                </button>
              </div>
            ) : null}

            {/* Upload Any File Dropzone */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-2xs font-medium text-muted-foreground">
                  <T>Upload reference files (images, CSS, JSON, Markdown, TXT, SVG, any file)</T>
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    void handleFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
              </div>

              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-4 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  dragOver
                    ? "border-primary bg-primary/10"
                    : "border-border/80 bg-muted/20 hover:border-border hover:bg-muted/35",
                )}
              >
                <UploadIcon className="size-4 text-muted-foreground" />
                <div className="text-xs font-medium text-foreground">
                  {analyzingFiles ? (
                    <T>Extracting colors, fonts, and brand notes...</T>
                  ) : (
                    <T>Drop any file here or click to upload</T>
                  )}
                </div>
                <div className="text-2xs text-muted-foreground">
                  <T>
                    Screenshots &amp; logos extract color palettes automatically. CSS, JSON, TXT
                    &amp; MD extract tokens &amp; guidelines.
                  </T>
                </div>
              </div>

              {draft.files.length > 0 ? (
                <div className="space-y-1.5">
                  {draft.files.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/50 px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {file.previewDataUrl ? (
                          <img
                            src={file.previewDataUrl}
                            alt={file.name}
                            className="size-7 shrink-0 rounded-md border border-border/60 object-cover"
                          />
                        ) : file.mimeType.startsWith("image/") ? (
                          <ImageIcon className="size-4 shrink-0 text-success" />
                        ) : file.name.endsWith(".css") || file.name.endsWith(".json") ? (
                          <FileCode2Icon className="size-4 shrink-0 text-info" />
                        ) : (
                          <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-foreground">
                            {file.name}
                          </div>
                          <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                            <span>{formatBytes(file.sizeBytes)}</span>
                            {file.extractedColors.length > 0 ? (
                              <span className="inline-flex items-center gap-0.5">
                                {file.extractedColors.slice(0, 4).map((hex) => (
                                  <span
                                    key={hex}
                                    className="size-2.5 rounded-full border border-foreground/20"
                                    style={{ backgroundColor: hex }}
                                  />
                                ))}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {file.extractedColors.length >= 2 ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() =>
                              onChangeDraft((prev) => ({
                                ...prev,
                                bg: file.extractedColors[0] ?? prev.bg,
                                surface: file.extractedColors[1] ?? prev.surface,
                                fg: file.extractedColors[2] ?? prev.fg,
                                accent:
                                  file.extractedColors[3] ?? file.extractedColors[2] ?? prev.accent,
                              }))
                            }
                          >
                            <T>Apply colors</T>
                          </Button>
                        ) : null}
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                aria-label={gt("Remove {name}", { name: file.name })}
                                onClick={() =>
                                  onChangeDraft((prev) => ({
                                    ...prev,
                                    files: prev.files.filter((item) => item.id !== file.id),
                                  }))
                                }
                                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                              />
                            }
                          >
                            <Trash2Icon className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipPopup side="top">{gt("Remove file")}</TooltipPopup>
                        </Tooltip>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Freeform Brief / Text / Pasted Spec */}
            <div className="space-y-1">
              <label
                htmlFor="od-ds-notes"
                className="block text-2xs font-medium text-muted-foreground"
              >
                <T>Brand brief, style notes, or pasted CSS / Markdown</T>
              </label>
              <textarea
                id="od-ds-notes"
                rows={3}
                value={draft.notes}
                onChange={(event) =>
                  onChangeDraft((prev) => ({ ...prev, notes: event.target.value }))
                }
                placeholder={gt(
                  "Describe the aesthetic, paste brand guidelines, copy tone, spacing rules, or CSS tokens...",
                )}
                className="w-full resize-none rounded-lg border border-input bg-background p-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring/50 focus:ring-inset"
              />
            </div>

            {/* Interactive Color Customizer */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                  <PaletteIcon className="size-3" />
                  <T>Color Palette</T>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDraft((prev) => ({
                      ...prev,
                      bg: prev.fg,
                      fg: prev.bg,
                      surface: (parseHexLuminance(prev.fg) ?? 0.2) > 0.5 ? "#f4f4f5" : "#18181b",
                    }))
                  }
                  className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeftRightIcon className="size-3" />
                  <T>Invert light/dark</T>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    { key: "bg", label: gt("Background"), value: draft.bg },
                    { key: "surface", label: gt("Surface"), value: draft.surface },
                    { key: "fg", label: gt("Text / Ink"), value: draft.fg },
                    { key: "accent", label: gt("Accent"), value: draft.accent },
                  ] as const
                ).map((slot) => (
                  <div
                    key={slot.key}
                    className="flex flex-col gap-1 rounded-lg border border-border/70 bg-card/50 p-2"
                  >
                    <span className="text-3xs text-muted-foreground">{slot.label}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label={slot.label}
                        value={normalizeHexColor(slot.value) ?? "#000000"}
                        onChange={(event) =>
                          onChangeDraft((prev) => ({ ...prev, [slot.key]: event.target.value }))
                        }
                        className="size-6 shrink-0 cursor-pointer rounded-md border border-border/70 bg-transparent p-0"
                      />
                      <input
                        type="text"
                        aria-label={`${slot.label} hex`}
                        value={slot.value}
                        onChange={(event) =>
                          onChangeDraft((prev) => ({ ...prev, [slot.key]: event.target.value }))
                        }
                        onBlur={(event) => {
                          const normalized = normalizeHexColor(event.target.value);
                          if (normalized && normalized !== event.target.value) {
                            onChangeDraft((prev) => ({ ...prev, [slot.key]: normalized }));
                          }
                        }}
                        className="min-w-0 flex-1 bg-transparent font-mono text-2xs text-foreground uppercase outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Interactive Typography Customizer */}
            <div className="space-y-2">
              <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                <TypeIcon className="size-3" />
                <T>Typography</T>
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="space-y-1">
                  <label
                    htmlFor="od-ds-font-display"
                    className="block text-3xs text-muted-foreground"
                  >
                    <T>Display font</T>
                  </label>
                  <select
                    id="od-ds-font-display"
                    value={
                      DISPLAY_FONT_PRESETS.some((p) => p.stack === draft.fontDisplay)
                        ? draft.fontDisplay
                        : "__custom__"
                    }
                    onChange={(event) => {
                      if (event.target.value !== "__custom__") {
                        onChangeDraft((prev) => ({ ...prev, fontDisplay: event.target.value }));
                      }
                    }}
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none"
                  >
                    {!DISPLAY_FONT_PRESETS.some((p) => p.stack === draft.fontDisplay) ? (
                      <option value="__custom__">
                        {draft.fontDisplay.split(",")[0]?.replace(/["']/g, "") || gt("Custom")}
                      </option>
                    ) : null}
                    {DISPLAY_FONT_PRESETS.map((preset) => (
                      <option key={preset.family} value={preset.stack}>
                        {preset.family}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="od-ds-font-body" className="block text-3xs text-muted-foreground">
                    <T>Body font</T>
                  </label>
                  <select
                    id="od-ds-font-body"
                    value={
                      DISPLAY_FONT_PRESETS.some((p) => p.stack === draft.fontBody)
                        ? draft.fontBody
                        : "__custom__"
                    }
                    onChange={(event) => {
                      if (event.target.value !== "__custom__") {
                        onChangeDraft((prev) => ({ ...prev, fontBody: event.target.value }));
                      }
                    }}
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none"
                  >
                    {!DISPLAY_FONT_PRESETS.some((p) => p.stack === draft.fontBody) ? (
                      <option value="__custom__">
                        {draft.fontBody.split(",")[0]?.replace(/["']/g, "") || gt("Custom")}
                      </option>
                    ) : null}
                    {DISPLAY_FONT_PRESETS.map((preset) => (
                      <option key={preset.family} value={preset.stack}>
                        {preset.family}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="od-ds-font-mono" className="block text-3xs text-muted-foreground">
                    <T>Mono font</T>
                  </label>
                  <select
                    id="od-ds-font-mono"
                    value={
                      MONO_FONT_PRESETS.some((p) => p.stack === draft.fontMono)
                        ? draft.fontMono
                        : "__custom__"
                    }
                    onChange={(event) => {
                      if (event.target.value !== "__custom__") {
                        onChangeDraft((prev) => ({ ...prev, fontMono: event.target.value }));
                      }
                    }}
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none"
                  >
                    {!MONO_FONT_PRESETS.some((p) => p.stack === draft.fontMono) ? (
                      <option value="__custom__">
                        {draft.fontMono.split(",")[0]?.replace(/["']/g, "") || gt("Custom")}
                      </option>
                    ) : null}
                    {MONO_FONT_PRESETS.map((preset) => (
                      <option key={preset.family} value={preset.stack}>
                        {preset.family}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Corner Radius Selector */}
            <div className="space-y-1.5">
              <span className="block text-2xs font-medium text-muted-foreground">
                <T>Corner radius &amp; shape feel</T>
              </span>
              <div className="inline-flex rounded-lg border border-border/70 bg-muted/40 p-0.5 text-2xs">
                {(["sharp", "subtle", "rounded", "pill"] as const).map((radius) => (
                  <button
                    key={radius}
                    type="button"
                    onClick={() => onChangeDraft((prev) => ({ ...prev, radius }))}
                    className={cn(
                      "rounded-md px-3 py-1 font-medium capitalize transition-colors",
                      draft.radius === radius
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {radius}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>

      {/* Right Live Real-Time Specimen Preview & Save Column */}
      <div className="flex w-84 shrink-0 flex-col bg-muted/10 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-foreground">
            <T>Live Preview</T>
          </span>
          <span className="text-2xs text-muted-foreground">{draft.category}</span>
        </div>

        {/* Live Painted Interactive Specimen */}
        <div
          className="flex flex-1 flex-col justify-between overflow-hidden border border-foreground/15 p-4 transition-all"
          style={{
            backgroundColor: draft.bg,
            color: draft.fg,
            borderRadius: radiusCss,
            fontFamily: draft.fontBody,
          }}
        >
          <div className="space-y-2.5">
            <span
              className="inline-flex items-center px-2 py-0.5 text-3xs font-medium"
              style={{
                backgroundColor: draft.surface,
                color: surfaceFg,
                borderRadius: radiusCss,
                border: "1px solid rgba(128,128,128,0.22)",
              }}
            >
              {draft.title.trim() || gt("Untitled System")}
            </span>

            <div
              className="text-xl leading-tight font-semibold tracking-tight"
              style={{ fontFamily: draft.fontDisplay, color: draft.fg }}
            >
              {SPECIMEN_HEADLINE_SAMPLE}
            </div>

            <p className="text-xs leading-relaxed opacity-80" style={{ color: draft.fg }}>
              {draft.notes.trim().slice(0, 110) || SPECIMEN_BODY_SAMPLE}
            </p>
          </div>

          <div className="mt-4 space-y-2.5">
            <div
              className="space-y-2 p-2.5"
              style={{
                backgroundColor: draft.surface,
                color: surfaceFg,
                borderRadius: radiusCss,
                border: "1px solid rgba(128,128,128,0.2)",
              }}
            >
              <div className="truncate text-2xs opacity-80" style={{ fontFamily: draft.fontMono }}>
                {SPECIMEN_CODE_SAMPLE}
                {draft.accent};
              </div>
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1 px-3 py-1 text-2xs font-medium"
                  style={{
                    backgroundColor: draft.accent,
                    color: accentFg,
                    borderRadius: radiusCss,
                  }}
                >
                  <CheckIcon className="size-3" />
                  <T>Primary CTA</T>
                </span>
                <span
                  className="inline-flex items-center px-2.5 py-1 text-2xs opacity-80"
                  style={{
                    borderRadius: radiusCss,
                    border: "1px solid rgba(128,128,128,0.3)",
                  }}
                >
                  <T>Secondary</T>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-1.5">
          <Button type="button" size="sm" disabled={!canSave} onClick={onSaveDesignSystem}>
            <SaveIcon className="size-3.5" />
            {saving ? <T>Saving design system...</T> : <T>Save &amp; apply design system</T>}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!draft.title.trim() || saving}
            onClick={onSendToAgent}
          >
            <Wand2Icon className="size-3.5" />
            <T>Expand with Open Design AI</T>
          </Button>
        </div>
      </div>
    </div>
  );
}

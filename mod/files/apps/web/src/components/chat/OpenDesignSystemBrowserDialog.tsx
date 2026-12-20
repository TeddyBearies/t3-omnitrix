import type { ProviderOptionChoice } from "@t3tools/contracts";
import { T, Var, useGT } from "gt-react";
import {
  CheckIcon,
  ClockIcon,
  CopyIcon,
  EyeIcon,
  MoonIcon,
  PaletteIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
  SunIcon,
  TypeIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  type StudioDesignSystemItem,
  normalizeHexColor,
  parseHexLuminance,
  readFavoriteDesignSystems,
  readRecentDesignSystems,
  readableTextOn,
  recordRecentDesignSystem,
  saveFavoriteDesignSystems,
} from "./OpenDesignStudioShared";
import {
  type DesignSystemRemixDraft,
  INITIAL_REMIX_DRAFT,
  OpenDesignSystemCreatorPanel,
} from "./OpenDesignSystemCreatorPanel";

const SPECIMEN_GLYPH = "Aa";

const GENERIC_FONT_TOKENS = new Set([
  "system-ui",
  "-apple-system",
  "blinkmacsystemfont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
]);

const GOOGLE_FONT_ALIASES: Readonly<Record<string, string>> = {
  inter: "Inter",
  "inter var": "Inter",
  notioninter: "Inter",
  geist: "Geist",
  "geist sans": "Geist",
  "geist mono": "Geist Mono",
  geistmono: "Geist Mono",
  "space grotesk": "Space Grotesk",
  "space mono": "Space Mono",
  "playfair display": "Playfair Display",
  "instrument serif": "Instrument Serif",
  "instrument sans": "Instrument Sans",
  newsreader: "Newsreader",
  "source serif pro": "Source Serif 4",
  "source serif 4": "Source Serif 4",
  "source sans pro": "Source Sans 3",
  "source sans 3": "Source Sans 3",
  "source code pro": "Source Code Pro",
  sourcecodepro: "Source Code Pro",
  "jetbrains mono": "JetBrains Mono",
  "ibm plex mono": "IBM Plex Mono",
  "ibm plex sans": "IBM Plex Sans",
  "ibm plex serif": "IBM Plex Serif",
  "dm sans": "DM Sans",
  "dm mono": "DM Mono",
  "dm serif display": "DM Serif Display",
  "plus jakarta sans": "Plus Jakarta Sans",
  sora: "Sora",
  outfit: "Outfit",
  syne: "Syne",
  fraunces: "Fraunces",
  lora: "Lora",
  merriweather: "Merriweather",
  "bricolage grotesque": "Bricolage Grotesque",
  manrope: "Manrope",
  roboto: "Roboto",
  "roboto mono": "Roboto Mono",
  "work sans": "Work Sans",
  "fira code": "Fira Code",
  montserrat: "Montserrat",
  oswald: "Oswald",
  "cormorant garamond": "Cormorant Garamond",
  "libre baskerville": "Libre Baskerville",
  "crimson pro": "Crimson Pro",
  poppins: "Poppins",
  rubik: "Rubik",
  archivo: "Archivo",
  "bebas neue": "Bebas Neue",
  lato: "Lato",
  "open sans": "Open Sans",
};

const loadedGoogleFonts = new Set<string>();

function loadGoogleFontsForStacks(stacks: ReadonlyArray<string | null>): void {
  if (typeof document === "undefined") return;
  const toLoad: Array<string> = [];
  for (const stack of stacks) {
    if (!stack) continue;
    for (const part of stack.split(",")) {
      const cleaned = part.replace(/["']/g, "").trim().toLowerCase();
      const canonical = GOOGLE_FONT_ALIASES[cleaned];
      if (canonical && !loadedGoogleFonts.has(canonical)) {
        loadedGoogleFonts.add(canonical);
        toLoad.push(canonical);
      }
    }
  }
  if (toLoad.length === 0) return;
  const query = toLoad
    .map((family) => `family=${encodeURIComponent(family).replaceAll("%20", "+")}:wght@400;600;700`)
    .join("&");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?${query}&display=swap`;
  document.head.append(link);
}

function extractPrimaryFontName(fontStack: string | null): string | null {
  if (!fontStack) return null;
  const parts = fontStack
    .split(",")
    .map((part) => part.replace(/["']/g, "").trim())
    .filter(Boolean);
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (GENERIC_FONT_TOKENS.has(lower)) continue;
    // Skip opaque internal variable font identifiers like "sohne-var" when a readable name follows
    if (lower.endsWith("-var") && parts.length > 1) continue;
    return part;
  }
  return parts[0] ?? null;
}

function resolveRenderFontStack(fontStack: string | null): string | undefined {
  if (!fontStack) return undefined;
  // Append mapped Google Font aliases early in the stack so web fonts render cleanly when proprietary fonts aren't installed locally
  const additions: Array<string> = [];
  for (const part of fontStack.split(",")) {
    const cleaned = part.replace(/["']/g, "").trim().toLowerCase();
    const canonical = GOOGLE_FONT_ALIASES[cleaned];
    if (canonical && !fontStack.toLowerCase().includes(canonical.toLowerCase())) {
      additions.push(`"${canonical}"`);
    }
  }
  return additions.length > 0 ? `${additions.join(", ")}, ${fontStack}` : fontStack;
}

function resolveCardPalette(swatches: ReadonlyArray<string>): {
  readonly bg: string;
  readonly surface: string;
  readonly ink: string;
  readonly accent: string;
  readonly tone: "light" | "dark";
} {
  const valid = swatches.filter((color) => parseHexLuminance(color) !== null);
  const bg = valid[0] ?? "#18181b";
  const surface = valid[1] ?? bg;
  const accent = valid[3] ?? valid[2] ?? "#3b82f6";
  const candidateInk = valid[2] ?? readableTextOn(bg);
  const bgLum = parseHexLuminance(bg) ?? 0.1;
  const inkLum = parseHexLuminance(candidateInk) ?? 0.9;
  const ink = Math.abs(bgLum - inkLum) < 0.22 ? readableTextOn(bg) : candidateInk;
  return {
    bg,
    surface,
    ink,
    accent,
    tone: bgLum > 0.5 ? "light" : "dark",
  };
}

function cleanBoilerplateSummary(summary: string | null): string | null {
  if (!summary) return null;
  if (/^Bundled OpenDesign package for .+ derived from curated/i.test(summary)) {
    return null;
  }
  return summary;
}

function previewSpecUrlFromShowcase(showcaseUrl: string): string {
  return showcaseUrl.replace(/\/showcase(?=$|[?#])/i, "/preview");
}

function MiniThemeSpecimen({
  swatches,
  fontDisplay,
  fontLabel,
}: {
  swatches: ReadonlyArray<string>;
  fontDisplay: string | null;
  fontLabel: string | null;
}) {
  const palette = resolveCardPalette(swatches);
  const surfaceFg = readableTextOn(palette.surface);
  const accentFg = readableTextOn(palette.accent);
  const displayFamily = resolveRenderFontStack(fontDisplay);

  return (
    <div
      className="relative flex h-24 w-full flex-col justify-between overflow-hidden rounded-lg border border-foreground/12 p-2.5 select-none"
      style={{ backgroundColor: palette.bg }}
    >
      {/* Top typography + font name, keeping right corner clear for badges */}
      <div className="flex items-baseline justify-between gap-2 pr-12">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            aria-hidden="true"
            className="shrink-0 text-xl leading-none font-semibold tracking-tight"
            style={{ color: palette.ink, fontFamily: displayFamily }}
          >
            {SPECIMEN_GLYPH}
          </span>
          {fontLabel ? (
            <span
              className="truncate text-2xs opacity-70"
              style={{ color: palette.ink, fontFamily: displayFamily }}
            >
              {fontLabel}
            </span>
          ) : (
            <span
              className="h-1.5 w-10 rounded-full opacity-35"
              style={{ backgroundColor: palette.ink }}
            />
          )}
        </div>
      </div>

      {/* Mini UI surface card + accent CTA button */}
      <div
        className="flex items-center justify-between gap-2 rounded-md border border-foreground/10 px-2 py-1.5"
        style={{ backgroundColor: palette.surface }}
      >
        <div className="flex flex-col gap-1">
          <span
            className="h-1.5 w-16 rounded-full opacity-75"
            style={{ backgroundColor: surfaceFg }}
          />
          <span
            className="h-1 w-10 rounded-full opacity-35"
            style={{ backgroundColor: surfaceFg }}
          />
        </div>
        <span
          className="inline-flex h-4 items-center rounded-full px-2"
          style={{ backgroundColor: palette.accent, color: accentFg }}
        >
          <span className="h-1 w-4 rounded-full opacity-90" style={{ backgroundColor: accentFg }} />
        </span>
      </div>
    </div>
  );
}

interface MergedDesignSystemEntry {
  readonly option: ProviderOptionChoice;
  readonly title: string;
  readonly category: string;
  readonly summary: string | null;
  readonly swatches: ReadonlyArray<string>;
  readonly fontDisplay: string | null;
  readonly fontBody: string | null;
  readonly fontMono: string | null;
  readonly fontDisplayName: string | null;
  readonly fontBodyName: string | null;
  readonly fontMonoName: string | null;
  readonly showcaseUrl: string | null;
  readonly tone: "light" | "dark";
}

export interface CreateDesignSystemPayload {
  readonly title: string;
  readonly category: string;
  readonly summary: string;
  readonly swatches: ReadonlyArray<string>;
  readonly fontDisplay: string;
  readonly fontBody: string;
  readonly fontMono: string;
  readonly radius: "sharp" | "subtle" | "rounded" | "pill";
  readonly sourceNotes: string;
  readonly body: string;
  readonly files: ReadonlyArray<{
    readonly name: string;
    readonly mimeType: string;
    readonly textContent: string | null;
  }>;
}

function DesignSystemBrowserBody({
  options,
  currentValue,
  designSystemsById,
  initialMode,
  loading,
  saving,
  onRefresh,
  onSelect,
  onOpenInRightPanel,
  onSaveCustomSystem,
  onCreateWithAgent,
  onClose,
}: {
  readonly options: ReadonlyArray<ProviderOptionChoice>;
  readonly currentValue: string | undefined;
  readonly designSystemsById: ReadonlyMap<string, StudioDesignSystemItem>;
  readonly initialMode: "browse" | "create";
  readonly loading: boolean;
  readonly saving: boolean;
  readonly onRefresh: () => void;
  readonly onSelect: (id: ProviderOptionChoice["id"]) => void;
  readonly onOpenInRightPanel: (url: string) => void;
  readonly onSaveCustomSystem: (payload: CreateDesignSystemPayload) => Promise<string | null>;
  readonly onCreateWithAgent: (prompt: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [viewMode, setViewMode] = useState<"browse" | "create">(initialMode);
  const [remixDraft, setRemixDraft] = useState<DesignSystemRemixDraft>(INITIAL_REMIX_DRAFT);
  const [query, setQuery] = useState("");
  const [activeNav, setActiveNav] = useState<string>("__all__");
  const [toneFilter, setToneFilter] = useState<"all" | "light" | "dark">("all");
  const [favorites, setFavorites] = useState<ReadonlyArray<string>>(() =>
    readFavoriteDesignSystems(),
  );
  const [recents, setRecents] = useState<ReadonlyArray<string>>(() => readRecentDesignSystems());
  const [previewMode, setPreviewMode] = useState<"kit" | "spec">("kit");
  const [loadedPreviewUrl, setLoadedPreviewUrl] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const defaultOption = options.find((opt) => opt.isDefault || opt.id === "default");
  const optionById = new Map<string, ProviderOptionChoice>(
    options.filter((opt) => !opt.isDefault && opt.id !== "default").map((opt) => [opt.id, opt]),
  );
  // Include freshly created custom design systems from the live daemon even before provider snapshot refreshes
  for (const [id, meta] of designSystemsById) {
    if (!optionById.has(id)) {
      optionById.set(id, {
        id: id as ProviderOptionChoice["id"],
        label: meta.title as ProviderOptionChoice["label"],
      });
    }
  }
  const entries: ReadonlyArray<MergedDesignSystemEntry> = [...optionById.values()].map((option) => {
    const meta = designSystemsById.get(option.id);
    const swatches = meta?.swatches ?? [];
    const palette = resolveCardPalette(swatches);
    const fontDisplay = meta?.fontDisplay ?? null;
    const fontBody = meta?.fontBody ?? null;
    const fontMono = meta?.fontMono ?? null;
    return {
      option,
      title: meta?.title ?? option.label,
      category: meta?.category ?? "General",
      summary: cleanBoilerplateSummary(meta?.summary ?? option.description ?? null),
      swatches,
      fontDisplay,
      fontBody,
      fontMono,
      fontDisplayName: extractPrimaryFontName(fontDisplay),
      fontBodyName: extractPrimaryFontName(fontBody),
      fontMonoName: extractPrimaryFontName(fontMono),
      showcaseUrl: meta?.showcaseUrl ?? null,
      tone: palette.tone,
    };
  });

  const initialInspectedId =
    currentValue && currentValue !== "default" && entries.some((e) => e.option.id === currentValue)
      ? currentValue
      : (entries[0]?.option.id ?? null);
  const [inspectedId, setInspectedId] = useState<string | null>(initialInspectedId);

  const favoriteSet = new Set(favorites);
  const recentRank = new Map(recents.map((id, index) => [id, index]));

  const categoryCounts = new Map<string, number>();
  for (const entry of entries) {
    categoryCounts.set(entry.category, (categoryCounts.get(entry.category) ?? 0) + 1);
  }
  const sortedCategories = [...categoryCounts.entries()].toSorted(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  const needle = query.trim().toLowerCase();
  const filteredEntries = entries
    .filter((entry) => {
      if (activeNav === "__favorites__" && !favoriteSet.has(entry.option.id)) return false;
      if (activeNav === "__recent__" && !recentRank.has(entry.option.id)) return false;
      if (
        activeNav !== "__all__" &&
        activeNav !== "__favorites__" &&
        activeNav !== "__recent__" &&
        entry.category !== activeNav
      ) {
        return false;
      }
      if (toneFilter !== "all" && entry.tone !== toneFilter) return false;
      if (!needle) return true;
      return [
        entry.title,
        entry.option.id,
        entry.category,
        entry.summary ?? "",
        entry.fontDisplay ?? "",
        entry.fontBody ?? "",
        entry.fontMono ?? "",
      ].some((value) => value.toLowerCase().includes(needle));
    })
    .toSorted((a, b) => {
      if (activeNav === "__recent__") {
        return (recentRank.get(a.option.id) ?? 99) - (recentRank.get(b.option.id) ?? 99);
      }
      return (
        Number(favoriteSet.has(b.option.id)) - Number(favoriteSet.has(a.option.id)) ||
        a.title.localeCompare(b.title)
      );
    });

  const inspected =
    filteredEntries.find((entry) => entry.option.id === inspectedId) ??
    entries.find((entry) => entry.option.id === inspectedId) ??
    filteredEntries[0] ??
    null;

  const activeEntry =
    currentValue && currentValue !== "default"
      ? (entries.find((entry) => entry.option.id === currentValue) ?? null)
      : null;

  const toggleFavorite = (id: string) => {
    setFavorites((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [id, ...current];
      saveFavoriteDesignSystems(next);
      return next;
    });
  };

  const applySelection = (id: ProviderOptionChoice["id"]) => {
    if (id !== "default") {
      setRecents(recordRecentDesignSystem(id));
    }
    onSelect(id);
    onClose();
  };

  const copyToken = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedToken(key);
      window.setTimeout(() => {
        setCopiedToken((prev) => (prev === key ? null : prev));
      }, 1500);
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Appends deduplicated Google Fonts stylesheet links to document.head for the inspected, visible, and remixed design systems.
  useEffect(() => {
    const visibleStacks: Array<string | null> = [
      remixDraft.fontDisplay,
      remixDraft.fontBody,
      remixDraft.fontMono,
    ];
    if (inspected) {
      visibleStacks.push(inspected.fontDisplay, inspected.fontBody, inspected.fontMono);
    }
    for (const entry of filteredEntries.slice(0, 16)) {
      visibleStacks.push(entry.fontDisplay);
    }
    loadGoogleFontsForStacks(visibleStacks);
  }, [
    filteredEntries,
    inspected,
    remixDraft.fontBody,
    remixDraft.fontDisplay,
    remixDraft.fontMono,
  ]);

  const pickPaletteFromEntry = (entry: MergedDesignSystemEntry) => {
    const palette = resolveCardPalette(entry.swatches);
    setRemixDraft((prev) => ({
      ...prev,
      title: prev.title.trim() || gt("{name} Remix", { name: entry.title }),
      bg: palette.bg,
      surface: palette.surface,
      fg: palette.ink,
      accent: palette.accent,
      sources: [...new Set([...prev.sources, `Palette: ${entry.title}`])].slice(0, 8),
    }));
    toastManager.add({
      type: "success",
      title: gt("Picked {name} palette", { name: entry.title }),
      description: gt("Switch to Remix & Create to customize and save."),
    });
  };

  const pickFontsFromEntry = (entry: MergedDesignSystemEntry) => {
    setRemixDraft((prev) => ({
      ...prev,
      title: prev.title.trim() || gt("{name} Remix", { name: entry.title }),
      ...(entry.fontDisplay ? { fontDisplay: entry.fontDisplay } : {}),
      ...(entry.fontBody ? { fontBody: entry.fontBody } : {}),
      ...(entry.fontMono ? { fontMono: entry.fontMono } : {}),
      sources: [...new Set([...prev.sources, `Fonts: ${entry.title}`])].slice(0, 8),
    }));
    toastManager.add({
      type: "success",
      title: gt("Picked {name} typography", { name: entry.title }),
      description: gt("Switch to Remix & Create to customize and save."),
    });
  };

  const pickAccentFromEntry = (entry: MergedDesignSystemEntry, hex: string) => {
    setRemixDraft((prev) => ({
      ...prev,
      title: prev.title.trim() || gt("{name} Remix", { name: entry.title }),
      accent: hex,
      sources: [...new Set([...prev.sources, `Accent: ${entry.title}`])].slice(0, 8),
    }));
    toastManager.add({
      type: "success",
      title: gt("Set accent to {hex}", { hex: hex.toUpperCase() }),
      description: gt("Picked from {name} into your Remix draft.", { name: entry.title }),
    });
  };

  const handleSaveRemix = async () => {
    const title = remixDraft.title.trim();
    if (!title) return;
    const summary =
      remixDraft.summary.trim() ||
      remixDraft.notes.trim().split("\n")[0]?.slice(0, 180) ||
      `Custom design system (${remixDraft.sources.join(", ") || "authored in T3 Code"}).`;
    const createdId = await onSaveCustomSystem({
      title,
      category: remixDraft.category,
      summary,
      swatches: [
        normalizeHexColor(remixDraft.bg) ?? "#0f1117",
        normalizeHexColor(remixDraft.surface) ?? "#181b24",
        normalizeHexColor(remixDraft.fg) ?? "#f4f6fb",
        normalizeHexColor(remixDraft.accent) ?? "#3b82f6",
      ],
      fontDisplay: remixDraft.fontDisplay,
      fontBody: remixDraft.fontBody,
      fontMono: remixDraft.fontMono,
      radius: remixDraft.radius,
      sourceNotes: remixDraft.sources.join(" · "),
      body: remixDraft.notes.trim(),
      files: remixDraft.files.map((file) => ({
        name: file.name,
        mimeType: file.mimeType,
        textContent: file.textContent,
      })),
    });
    if (createdId) {
      setRecents(recordRecentDesignSystem(createdId));
      onSelect(createdId as ProviderOptionChoice["id"]);
      onClose();
    }
  };

  const handleSendRemixToAgent = () => {
    const title = remixDraft.title.trim() || "Custom Design System";
    const fileNotes = remixDraft.files
      .map((file) =>
        file.textContent
          ? `### Reference file: ${file.name}\n${file.textContent.slice(0, 1500)}`
          : `- Reference file: ${file.name} (${file.mimeType})`,
      )
      .join("\n\n");
    const prompt = [
      `/create-design-system ${title}`,
      `Category: ${remixDraft.category}`,
      `Palette: bg=${remixDraft.bg}, surface=${remixDraft.surface}, text=${remixDraft.fg}, accent=${remixDraft.accent}`,
      `Typography: display=${remixDraft.fontDisplay}; body=${remixDraft.fontBody}; mono=${remixDraft.fontMono}`,
      `Corner radius: ${remixDraft.radius}`,
      ...(remixDraft.sources.length > 0 ? [`Remixed from: ${remixDraft.sources.join(", ")}`] : []),
      ...(remixDraft.notes.trim() ? ["", remixDraft.notes.trim()] : []),
      ...(fileNotes ? ["", fileNotes] : []),
    ].join("\n");
    onClose();
    onCreateWithAgent(prompt);
  };

  const showCardCategory =
    activeNav === "__all__" ||
    activeNav === "__favorites__" ||
    activeNav === "__recent__" ||
    needle.length > 0;

  const inspectorPreviewUrl = inspected?.showcaseUrl
    ? previewMode === "kit"
      ? inspected.showcaseUrl
      : previewSpecUrlFromShowcase(inspected.showcaseUrl)
    : null;

  const catalogHydrated = designSystemsById.size > 0;

  return (
    <>
      <DialogHeader>
        <div className="flex flex-col gap-2.5 pr-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <PaletteIcon className="size-4 shrink-0 text-muted-foreground" />
              <DialogTitle>
                <T>Design Systems</T>
              </DialogTitle>
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
                {entries.length}
              </span>
              {activeEntry ? (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-secondary/70 px-2 py-0.5 text-2xs text-foreground">
                  <span>{activeEntry.title}</span>
                  {defaultOption ? (
                    <button
                      type="button"
                      aria-label={gt("Reset to project default")}
                      onClick={() => applySelection(defaultOption.id)}
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5">
              <div className="inline-flex items-center rounded-lg border border-border/70 bg-muted/40 p-0.5 text-2xs">
                <button
                  type="button"
                  onClick={() => setViewMode("browse")}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                    viewMode === "browse"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <T>Browse</T>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("create")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                    viewMode === "create"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <SlidersHorizontalIcon className="size-3" />
                  <T>Remix &amp; Create</T>
                  {remixDraft.sources.length > 0 ? (
                    <span className="rounded-full bg-primary px-1.5 text-3xs font-semibold text-primary-foreground tabular-nums">
                      {remixDraft.sources.length}
                    </span>
                  ) : null}
                </button>
              </div>
              {viewMode === "browse" ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt("Refresh catalog")}
                        onClick={onRefresh}
                      />
                    }
                  >
                    <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
                  </TooltipTrigger>
                  <TooltipPopup side="top">{gt("Refresh live catalog")}</TooltipPopup>
                </Tooltip>
              ) : null}
            </div>
          </div>

          <DialogDescription>
            {viewMode === "browse" ? (
              <T>
                Browse visual palettes, inspect live component kits, or pick colors &amp; fonts into
                a custom remix.
              </T>
            ) : (
              <T>
                Mix tokens from any design system, upload images/CSS/text files, and save a new
                reusable design system.
              </T>
            )}
          </DialogDescription>

          {viewMode === "browse" ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-8 min-w-52 flex-1 items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 focus-within:ring-2 focus-within:ring-ring/50 focus-within:ring-inset">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={gt("Search brands, categories, or styles...")}
                  aria-label={gt("Search design systems")}
                  className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label={gt("Clear search")}
                    onClick={() => setQuery("")}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                ) : null}
              </div>

              {catalogHydrated ? (
                <div className="inline-flex shrink-0 items-center rounded-lg border border-border/70 bg-muted/40 p-0.5 text-2xs">
                  <button
                    type="button"
                    onClick={() => setToneFilter("all")}
                    className={cn(
                      "rounded-md px-2 py-1 font-medium transition-colors",
                      toneFilter === "all"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <T>All</T>
                  </button>
                  <button
                    type="button"
                    onClick={() => setToneFilter("light")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors",
                      toneFilter === "light"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <SunIcon className="size-3" />
                    <T>Light</T>
                  </button>
                  <button
                    type="button"
                    onClick={() => setToneFilter("dark")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors",
                      toneFilter === "dark"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <MoonIcon className="size-3" />
                    <T>Dark</T>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogHeader>

      {viewMode === "create" ? (
        <div key="create" className="od-view-enter">
          <OpenDesignSystemCreatorPanel
            draft={remixDraft}
            saving={saving}
            onChangeDraft={setRemixDraft}
            onResetDraft={() => setRemixDraft(INITIAL_REMIX_DRAFT)}
            onSaveDesignSystem={() => void handleSaveRemix()}
            onSendToAgent={handleSendRemixToAgent}
          />
        </div>
      ) : (
        <div
          key="browse"
          className="od-view-enter flex h-132 max-h-[72vh] min-h-96 divide-x divide-border/60 overflow-hidden border-t border-border/60"
        >
          {/* Left Category Rail */}
          <div className="w-44 shrink-0 bg-muted/15">
            <ScrollArea className="h-full">
              <div className="space-y-0.5 p-2">
                {defaultOption ? (
                  <button
                    type="button"
                    onClick={() => applySelection(defaultOption.id)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                      !activeEntry
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      <RotateCcwIcon className="size-3 shrink-0" />
                      <span className="truncate">
                        <T>Auto / Default</T>
                      </span>
                    </span>
                    {!activeEntry ? <CheckIcon className="size-3 shrink-0" /> : null}
                  </button>
                ) : null}

                <div className="my-1.5 border-t border-border/60" />

                <button
                  type="button"
                  onClick={() => setActiveNav("__all__")}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    activeNav === "__all__"
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <span className="truncate">
                    <T>All systems</T>
                  </span>
                  <span className="text-2xs opacity-70 tabular-nums">{entries.length}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveNav("__favorites__")}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    activeNav === "__favorites__"
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <StarIcon className="size-3 shrink-0" />
                    <span className="truncate">
                      <T>Favorites</T>
                    </span>
                  </span>
                  <span className="text-2xs opacity-70 tabular-nums">{favorites.length}</span>
                </button>

                {recents.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveNav("__recent__")}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                      activeNav === "__recent__"
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      <ClockIcon className="size-3 shrink-0" />
                      <span className="truncate">
                        <T>Recent</T>
                      </span>
                    </span>
                    <span className="text-2xs opacity-70 tabular-nums">{recents.length}</span>
                  </button>
                ) : null}

                {sortedCategories.length > 1 ? (
                  <>
                    <div className="my-1.5 border-t border-border/60" />
                    {sortedCategories.map(([category, count]) => (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setActiveNav(category)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                          activeNav === category
                            ? "bg-secondary font-medium text-foreground"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <span className="truncate">{category}</span>
                        <span className="shrink-0 text-2xs opacity-70 tabular-nums">{count}</span>
                      </button>
                    ))}
                  </>
                ) : null}
              </div>
            </ScrollArea>
          </div>

          {/* Center Visual Theme Card Grid */}
          <div className="min-w-0 flex-1 bg-background">
            <ScrollArea className="h-full">
              {!catalogHydrated ? (
                <div className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <span>
                    {loading ? (
                      <T>Loading live palettes and categories from Open Design...</T>
                    ) : (
                      <T>Live palettes are not loaded yet. Refresh to sync with Open Design.</T>
                    )}
                  </span>
                  <Button type="button" size="xs" variant="outline" onClick={onRefresh}>
                    <RefreshCwIcon className={cn("size-3", loading && "animate-spin")} />
                    <T>Refresh</T>
                  </Button>
                </div>
              ) : null}

              {filteredEntries.length === 0 ? (
                <div className="flex h-72 flex-col items-center justify-center gap-2 px-6 text-center">
                  <PaletteIcon className="size-6 text-muted-foreground/60" />
                  <p className="text-xs text-muted-foreground">
                    {activeNav === "__favorites__" ? (
                      <T>Star any design system to pin it to your Favorites.</T>
                    ) : (
                      <T>No design systems match your current filter.</T>
                    )}
                  </p>
                  {(query || activeNav !== "__all__" || toneFilter !== "all") && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setQuery("");
                        setActiveNav("__all__");
                        setToneFilter("all");
                      }}
                    >
                      <T>Reset filters</T>
                    </Button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 p-3">
                  {filteredEntries.map((entry) => {
                    const isInspected = inspected?.option.id === entry.option.id;
                    const isSelected = currentValue === entry.option.id;
                    const isStarred = favoriteSet.has(entry.option.id);
                    const uniqueSwatches = [...new Set(entry.swatches)].slice(0, 4);

                    return (
                      <div
                        key={entry.option.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setInspectedId(entry.option.id)}
                        onDoubleClick={() => applySelection(entry.option.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            applySelection(entry.option.id);
                            return;
                          }
                          if (event.key === " ") {
                            event.preventDefault();
                            setInspectedId(entry.option.id);
                            return;
                          }
                          const delta =
                            event.key === "ArrowRight"
                              ? 1
                              : event.key === "ArrowLeft"
                                ? -1
                                : event.key === "ArrowDown"
                                  ? 2
                                  : event.key === "ArrowUp"
                                    ? -2
                                    : 0;
                          if (delta !== 0) {
                            const currentIndex = filteredEntries.findIndex(
                              (item) => item.option.id === entry.option.id,
                            );
                            const nextEntry = filteredEntries[currentIndex + delta];
                            if (nextEntry) {
                              event.preventDefault();
                              setInspectedId(nextEntry.option.id);
                            }
                          }
                        }}
                        className={cn(
                          "od-card-lift group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                          isInspected
                            ? "border-success/65 bg-success/8 shadow-xs"
                            : isSelected
                              ? "border-foreground/30 bg-secondary/25"
                              : "border-border/60 bg-card/40 hover:border-border hover:bg-muted/35 hover:shadow-sm",
                        )}
                      >
                        <div className="relative">
                          <MiniThemeSpecimen
                            swatches={entry.swatches}
                            fontDisplay={entry.fontDisplay}
                            fontLabel={entry.fontDisplayName}
                          />
                          <div className="absolute top-2 right-2 flex items-center gap-1">
                            {isSelected ? (
                              <span className="od-pop-in inline-flex size-5 items-center justify-center rounded-full bg-success text-success-foreground shadow-xs">
                                <CheckIcon className="size-3" />
                              </span>
                            ) : null}
                            <button
                              type="button"
                              aria-label={
                                isStarred
                                  ? gt("Remove {name} from favorites", { name: entry.title })
                                  : gt("Add {name} to favorites", { name: entry.title })
                              }
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleFavorite(entry.option.id);
                              }}
                              className={cn(
                                "inline-flex size-5 items-center justify-center rounded-full border border-border/60 bg-background/85 backdrop-blur-xs transition-opacity",
                                isStarred
                                  ? "text-warning opacity-100"
                                  : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground",
                              )}
                            >
                              <StarIcon className={cn("size-3", isStarred && "fill-current")} />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 px-1.5 pt-2 pb-1">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-foreground">
                              {entry.title}
                            </div>
                            {showCardCategory && catalogHydrated ? (
                              <div className="truncate text-2xs text-muted-foreground">
                                {entry.category}
                              </div>
                            ) : null}
                          </div>
                          {uniqueSwatches.length > 0 ? (
                            <div className="flex shrink-0 items-center gap-0.5">
                              {uniqueSwatches.map((hex) => (
                                <span
                                  key={hex}
                                  className="size-3 rounded-full border border-foreground/20"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>

          {/* Right Live Specimen Inspector */}
          <div className="flex w-84 shrink-0 flex-col bg-muted/10 p-3">
            {inspected ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="truncate text-sm font-semibold text-foreground">
                        {inspected.title}
                      </h3>
                      <button
                        type="button"
                        aria-label={gt("Toggle favorite")}
                        onClick={() => toggleFavorite(inspected.option.id)}
                        className={cn(
                          "inline-flex size-5 items-center justify-center rounded-md transition-colors hover:bg-muted",
                          favoriteSet.has(inspected.option.id)
                            ? "text-warning"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <StarIcon
                          className={cn(
                            "size-3.5",
                            favoriteSet.has(inspected.option.id) && "fill-current",
                          )}
                        />
                      </button>
                    </div>
                    <p className="truncate text-2xs text-muted-foreground">{inspected.category}</p>
                  </div>

                  {inspected.showcaseUrl ? (
                    <div className="inline-flex shrink-0 rounded-md border border-border/70 bg-muted/40 p-0.5 text-2xs">
                      <button
                        type="button"
                        onClick={() => setPreviewMode("kit")}
                        className={cn(
                          "rounded-xs px-2 py-0.5 font-medium transition-colors",
                          previewMode === "kit"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <T>Kit</T>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode("spec")}
                        className={cn(
                          "rounded-xs px-2 py-0.5 font-medium transition-colors",
                          previewMode === "spec"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <T>Spec</T>
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Live Specimen Frame — fills vertical space cleanly */}
                <div className="relative mt-2.5 min-h-56 w-full flex-1 overflow-hidden rounded-lg border border-border/70 bg-background">
                  {inspectorPreviewUrl ? (
                    <>
                      {loadedPreviewUrl !== inspectorPreviewUrl ? (
                        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-muted/40 text-2xs text-muted-foreground">
                          <T>Loading specimen...</T>
                        </div>
                      ) : null}
                      <iframe
                        key={inspectorPreviewUrl}
                        src={inspectorPreviewUrl}
                        title={gt("{name} live design system preview", { name: inspected.title })}
                        sandbox="allow-same-origin"
                        onLoad={() => setLoadedPreviewUrl(inspectorPreviewUrl)}
                        className="h-[200%] w-[200%] origin-top-left scale-50 border-0 bg-background"
                      />
                    </>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-3 p-4">
                      <MiniThemeSpecimen
                        swatches={inspected.swatches}
                        fontDisplay={inspected.fontDisplay}
                        fontLabel={inspected.fontDisplayName}
                      />
                      <Button type="button" size="xs" variant="outline" onClick={onRefresh}>
                        <RefreshCwIcon className={cn("size-3", loading && "animate-spin")} />
                        <T>Load live specimen</T>
                      </Button>
                    </div>
                  )}
                </div>

                {/* Typography Tokens */}
                {inspected.fontDisplayName || inspected.fontMonoName ? (
                  <div className="mt-2.5">
                    <div className="mb-1 flex items-center justify-between gap-2 text-2xs font-medium text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <TypeIcon className="size-3" />
                        <T>Typography</T>
                      </span>
                      <button
                        type="button"
                        onClick={() => pickFontsFromEntry(inspected)}
                        className="inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 text-3xs font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <PlusIcon className="size-2.5" />
                        <T>Pick fonts</T>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {inspected.fontDisplayName && inspected.fontDisplay ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                onClick={() =>
                                  copyToken(
                                    `font-display:${inspected.option.id}`,
                                    inspected.fontDisplay!,
                                  )
                                }
                                className="flex items-center justify-between gap-1.5 rounded-md border border-border/70 bg-card/60 px-2 py-1 text-left transition-colors hover:bg-muted/60"
                              />
                            }
                          >
                            <span className="min-w-0">
                              <span className="block text-3xs text-muted-foreground">
                                <T>Display</T>
                              </span>
                              <span
                                className="block truncate text-xs font-medium text-foreground"
                                style={{
                                  fontFamily: resolveRenderFontStack(inspected.fontDisplay),
                                }}
                              >
                                {inspected.fontDisplayName}
                              </span>
                            </span>
                            {copiedToken === `font-display:${inspected.option.id}` ? (
                              <CheckIcon className="size-3 shrink-0 text-success" />
                            ) : (
                              <CopyIcon className="size-3 shrink-0 text-muted-foreground/70" />
                            )}
                          </TooltipTrigger>
                          <TooltipPopup side="top" variant="code" className="max-w-xs">
                            {copiedToken === `font-display:${inspected.option.id}`
                              ? gt("Copied!")
                              : inspected.fontDisplay}
                          </TooltipPopup>
                        </Tooltip>
                      ) : null}

                      {inspected.fontBodyName &&
                      inspected.fontBody &&
                      inspected.fontBodyName !== inspected.fontDisplayName ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                onClick={() =>
                                  copyToken(`font-body:${inspected.option.id}`, inspected.fontBody!)
                                }
                                className="flex items-center justify-between gap-1.5 rounded-md border border-border/70 bg-card/60 px-2 py-1 text-left transition-colors hover:bg-muted/60"
                              />
                            }
                          >
                            <span className="min-w-0">
                              <span className="block text-3xs text-muted-foreground">
                                <T>Body</T>
                              </span>
                              <span
                                className="block truncate text-xs text-foreground"
                                style={{ fontFamily: resolveRenderFontStack(inspected.fontBody) }}
                              >
                                {inspected.fontBodyName}
                              </span>
                            </span>
                            {copiedToken === `font-body:${inspected.option.id}` ? (
                              <CheckIcon className="size-3 shrink-0 text-success" />
                            ) : (
                              <CopyIcon className="size-3 shrink-0 text-muted-foreground/70" />
                            )}
                          </TooltipTrigger>
                          <TooltipPopup side="top" variant="code" className="max-w-xs">
                            {copiedToken === `font-body:${inspected.option.id}`
                              ? gt("Copied!")
                              : inspected.fontBody}
                          </TooltipPopup>
                        </Tooltip>
                      ) : inspected.fontMonoName && inspected.fontMono ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                onClick={() =>
                                  copyToken(`font-mono:${inspected.option.id}`, inspected.fontMono!)
                                }
                                className="flex items-center justify-between gap-1.5 rounded-md border border-border/70 bg-card/60 px-2 py-1 text-left transition-colors hover:bg-muted/60"
                              />
                            }
                          >
                            <span className="min-w-0">
                              <span className="block text-3xs text-muted-foreground">
                                <T>Mono</T>
                              </span>
                              <span
                                className="block truncate text-xs text-foreground"
                                style={{ fontFamily: resolveRenderFontStack(inspected.fontMono) }}
                              >
                                {inspected.fontMonoName}
                              </span>
                            </span>
                            {copiedToken === `font-mono:${inspected.option.id}` ? (
                              <CheckIcon className="size-3 shrink-0 text-success" />
                            ) : (
                              <CopyIcon className="size-3 shrink-0 text-muted-foreground/70" />
                            )}
                          </TooltipTrigger>
                          <TooltipPopup side="top" variant="code" className="max-w-xs">
                            {copiedToken === `font-mono:${inspected.option.id}`
                              ? gt("Copied!")
                              : inspected.fontMono}
                          </TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {/* Copyable Palette Swatches */}
                {inspected.swatches.length > 0 ? (
                  <div className="mt-2.5">
                    <div className="mb-1 flex items-center justify-between gap-2 text-2xs font-medium text-muted-foreground">
                      <span>
                        <T>Palette tokens</T>
                      </span>
                      <button
                        type="button"
                        onClick={() => pickPaletteFromEntry(inspected)}
                        className="inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 text-3xs font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <PlusIcon className="size-2.5" />
                        <T>Pick palette</T>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[...new Set(inspected.swatches)].slice(0, 4).map((hex) => {
                        const tokenKey = `hex:${hex}`;
                        const copied = copiedToken === tokenKey;
                        return (
                          <div
                            key={hex}
                            className="flex items-center justify-between gap-1 rounded-md border border-border/70 bg-card/60 px-1.5 py-1 transition-colors hover:bg-muted/60"
                          >
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <button
                                    type="button"
                                    onClick={() => copyToken(tokenKey, hex)}
                                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-2xs"
                                  />
                                }
                              >
                                <span
                                  className="size-3 shrink-0 rounded-full border border-foreground/20"
                                  style={{ backgroundColor: hex }}
                                />
                                <span className="truncate uppercase">{hex}</span>
                                {copied ? (
                                  <CheckIcon className="size-3 shrink-0 text-success" />
                                ) : null}
                              </TooltipTrigger>
                              <TooltipPopup side="top">
                                {copied ? gt("Copied!") : gt("Copy {hex}", { hex })}
                              </TooltipPopup>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <button
                                    type="button"
                                    aria-label={gt("Use {hex} as remix accent", { hex })}
                                    onClick={() => pickAccentFromEntry(inspected, hex)}
                                    className="inline-flex size-4 shrink-0 items-center justify-center rounded-xs text-muted-foreground/70 hover:bg-muted hover:text-foreground"
                                  />
                                }
                              >
                                <PlusIcon className="size-2.5" />
                              </TooltipTrigger>
                              <TooltipPopup side="top">
                                {gt("Pick as Remix accent color")}
                              </TooltipPopup>
                            </Tooltip>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {inspected.summary ? (
                  <p className="mt-2 line-clamp-2 text-2xs text-muted-foreground">
                    {inspected.summary}
                  </p>
                ) : null}

                <div className="mt-3 flex flex-col gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => applySelection(inspected.option.id)}
                  >
                    <CheckIcon className="size-3.5" />
                    {currentValue === inspected.option.id ? (
                      <T>Currently active</T>
                    ) : (
                      <T>
                        Use <Var>{inspected.title}</Var>
                      </T>
                    )}
                  </Button>
                  {inspectorPreviewUrl ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onOpenInRightPanel(inspectorPreviewUrl);
                        onClose();
                      }}
                    >
                      <EyeIcon className="size-3.5" />
                      <T>Open full specimen in T3</T>
                    </Button>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-center text-xs text-muted-foreground">
                <T>Select a design system to inspect its palette and live component kit.</T>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function OpenDesignSystemBrowserDialog({
  open,
  onOpenChange,
  options,
  currentValue,
  designSystemsById,
  initialMode = "browse",
  loading,
  saving,
  onRefresh,
  onSelect,
  onOpenInRightPanel,
  onSaveCustomSystem,
  onCreateWithAgent,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly options: ReadonlyArray<ProviderOptionChoice>;
  readonly currentValue: string | undefined;
  readonly designSystemsById: ReadonlyMap<string, StudioDesignSystemItem>;
  readonly initialMode?: "browse" | "create";
  readonly loading: boolean;
  readonly saving: boolean;
  readonly onRefresh: () => void;
  readonly onSelect: (id: ProviderOptionChoice["id"]) => void;
  readonly onOpenInRightPanel: (url: string) => void;
  readonly onSaveCustomSystem: (payload: CreateDesignSystemPayload) => Promise<string | null>;
  readonly onCreateWithAgent: (prompt: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="w-full max-w-5xl overflow-hidden">
        {open ? (
          <DesignSystemBrowserBody
            key={initialMode}
            options={options}
            currentValue={currentValue}
            designSystemsById={designSystemsById}
            initialMode={initialMode}
            loading={loading}
            saving={saving}
            onRefresh={onRefresh}
            onSelect={onSelect}
            onOpenInRightPanel={onOpenInRightPanel}
            onSaveCustomSystem={onSaveCustomSystem}
            onCreateWithAgent={onCreateWithAgent}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

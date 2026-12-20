import { T, useGT } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CheckIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  FileCode2Icon,
  ImageIcon,
  Loader2Icon,
  PaletteIcon,
  PlayIcon,
  RotateCcwIcon,
  SendIcon,
  TypeIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  downloadSvgAsPng,
  downloadTextFile,
  type ExtractedSvgAsset,
  inspectHtmlRenderSource,
} from "./htmlRenderExport";
import { htmlPreviewBackdropStyle } from "./htmlRenderActions";

function sanitizeFileSlug(label: string, fallback: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || fallback;
}

function SvgAssetCard({ asset }: { readonly asset: ExtractedSvgAsset }) {
  const gt = useGT();
  const [copiedSvg, setCopiedSvg] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(asset.markup)}`;
  const slug = sanitizeFileSlug(asset.label, asset.id);

  const handleCopySvg = async () => {
    try {
      await navigator.clipboard.writeText(asset.markup);
      setCopiedSvg(true);
      window.setTimeout(() => setCopiedSvg(false), 1500);
      toastManager.add({ type: "success", title: gt("Copied SVG markup") });
    } catch {
      toastManager.add({ type: "error", title: gt("Could not copy SVG") });
    }
  };

  const handleDownloadSvg = () => {
    downloadTextFile(asset.markup, `${slug}.svg`, "image/svg+xml;charset=utf-8");
    toastManager.add({ type: "success", title: gt("Downloaded {file}", { file: `${slug}.svg` }) });
  };

  const handleDownloadPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      await downloadSvgAsPng(asset.markup, `${slug}@2x.png`, 2);
      toastManager.add({
        type: "success",
        title: gt("Downloaded {file}", { file: `${slug}@2x.png` }),
      });
    } catch {
      toastManager.add({ type: "error", title: gt("Could not export PNG from this SVG") });
    } finally {
      setExportingPng(false);
    }
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border/70 bg-card">
      <div
        style={htmlPreviewBackdropStyle("checker")}
        className="flex h-24 items-center justify-center p-3"
      >
        <img src={svgDataUrl} alt={asset.label} className="max-h-full max-w-full object-contain" />
      </div>
      <div className="flex flex-col gap-1.5 border-t border-border/60 p-2">
        <div className="flex items-center justify-between gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{asset.label}</span>
          {asset.viewBox ? (
            <span className="shrink-0 font-mono text-2xs text-muted-foreground">
              {asset.viewBox}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="flex-1"
            onClick={() => void handleCopySvg()}
          >
            {copiedSvg ? (
              <CheckIcon className="size-3 text-success" />
            ) : (
              <CopyIcon className="size-3" />
            )}
            <T>Copy</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="flex-1"
            onClick={handleDownloadSvg}
          >
            <DownloadIcon className="size-3" />
            SVG
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="flex-1"
            disabled={exportingPng}
            onClick={() => void handleDownloadPng()}
          >
            {exportingPng ? (
              <Loader2Icon className="size-3 animate-spin" />
            ) : (
              <ImageIcon className="size-3" />
            )}
            PNG
          </Button>
        </div>
      </div>
    </div>
  );
}

export function HtmlRenderInspectPanel({
  source,
  loading,
  error,
  onRetry,
}: {
  readonly source: string | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  if (loading && source === null) {
    return (
      <div className="flex h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        <T>Inspecting preview assets and styles…</T>
      </div>
    );
  }

  if (error && source === null) {
    return (
      <div className="flex h-48 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
        <p>{error}</p>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  const report = inspectHtmlRenderSource(source ?? "");
  const sizeKb = (report.byteSize / 1024).toFixed(1);

  const copyColor = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex);
      setCopiedHex(hex);
      window.setTimeout(() => setCopiedHex(null), 1200);
      toastManager.add({ type: "success", title: gt("Copied {hex}", { hex }) });
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="max-h-[540px] space-y-4 overflow-y-auto bg-background p-4 text-xs">
      {/* Summary metrics */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1 text-muted-foreground">
          <FileCode2Icon className="size-3.5" />
          {gt("{kb} KB · {lines} lines", { kb: sizeKb, lines: report.lineCount })}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1 text-muted-foreground">
          <ImageIcon className="size-3.5" />
          {gt("{count} SVG assets", { count: report.svgs.length })}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1 text-muted-foreground">
          <PaletteIcon className="size-3.5" />
          {gt("{count} colors", { count: report.colors.length })}
        </span>
      </div>

      {/* Inline SVG assets */}
      {report.svgs.length > 0 ? (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-medium text-foreground">
              <T>Extracted SVG Assets</T>
            </h4>
            {report.svgs.length > 1 ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  for (const asset of report.svgs) {
                    const slug = sanitizeFileSlug(asset.label, asset.id);
                    downloadTextFile(asset.markup, `${slug}.svg`, "image/svg+xml;charset=utf-8");
                  }
                  toastManager.add({
                    type: "success",
                    title: gt("Downloaded {count} SVG files", { count: report.svgs.length }),
                  });
                }}
              >
                <DownloadIcon className="size-3" />
                <T>Download all SVGs</T>
              </Button>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
            {report.svgs.map((asset) => (
              <SvgAssetCard key={asset.id} asset={asset} />
            ))}
          </div>
        </section>
      ) : null}

      {/* Extracted Color Swatches */}
      {report.colors.length > 0 ? (
        <section className="space-y-2">
          <h4 className="font-medium text-foreground">
            <T>Color Palette</T>
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {report.colors.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => void copyColor(hex)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1 font-mono text-2xs text-foreground transition-colors hover:bg-accent"
              >
                <span
                  className="size-3 shrink-0 rounded-sm border border-foreground/20"
                  style={{ backgroundColor: hex }}
                />
                <span>{copiedHex === hex ? gt("Copied") : hex}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Detected Typography */}
      {report.fonts.length > 0 ? (
        <section className="space-y-2">
          <h4 className="flex items-center gap-1.5 font-medium text-foreground">
            <TypeIcon className="size-3.5 text-muted-foreground" />
            <T>Typography</T>
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {report.fonts.map((font) => (
              <span
                key={font}
                className="rounded-md border border-border/70 bg-card px-2 py-1 text-foreground"
              >
                {font}
              </span>
            ))}
          </div>
        </section>
      ) : null}

      {/* Quick Audit */}
      <section className="space-y-1.5">
        <h4 className="font-medium text-foreground">
          <T>Quality & Portability Checks</T>
        </h4>
        <ul className="space-y-1">
          {report.audit.map((item) => (
            <li
              key={item.id}
              className="flex items-start gap-2 rounded-md border border-border/60 bg-card/70 px-2.5 py-1.5"
            >
              {item.status === "ok" ? (
                <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success" />
              ) : (
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
              )}
              <span className="text-foreground">{item.message}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function HtmlRenderCodePanel({
  draftHtml,
  isEdited,
  loading,
  error,
  fileName,
  onChangeDraft,
  onApplyLive,
  onResetOriginal,
  onSendEditsToComposer,
  onRetry,
  defaultAutoApply = false,
  tall,
}: {
  readonly draftHtml: string | null;
  readonly isEdited: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly fileName: string;
  readonly onChangeDraft: (next: string) => void;
  readonly onApplyLive: (options?: { readonly silent?: boolean }) => void;
  readonly onResetOriginal: () => void;
  readonly onSendEditsToComposer?: (() => void) | undefined;
  readonly onRetry: () => void;
  readonly defaultAutoApply?: boolean;
  readonly tall?: boolean;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const [autoApply, setAutoApply] = useState(defaultAutoApply);
  const triggerSilentApply = useEffectEvent(() => {
    onApplyLive({ silent: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces live preview updates while typing when Auto-apply is enabled
  useEffect(() => {
    if (!autoApply || !isEdited || draftHtml === null) return;
    const timer = window.setTimeout(() => {
      triggerSilentApply();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [autoApply, draftHtml, isEdited]);

  if (loading && draftHtml === null) {
    return (
      <div className="flex h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        <T>Loading HTML source…</T>
      </div>
    );
  }

  if (error && draftHtml === null) {
    return (
      <div className="flex h-48 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
        <p>{error}</p>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  const code = draftHtml ?? "";
  const lines = code ? code.split("\n").length : 0;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
      toastManager.add({ type: "success", title: gt("HTML copied") });
    } catch {
      toastManager.add({ type: "error", title: gt("Could not copy HTML") });
    }
  };

  const handleDownload = () => {
    downloadTextFile(
      code,
      fileName.endsWith(".html") ? fileName : `${fileName}.html`,
      "text/html;charset=utf-8",
    );
    toastManager.add({ type: "success", title: gt("Downloaded {fileName}", { fileName }) });
  };

  return (
    <div className="flex flex-col bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card/70 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Code2Icon className="size-3.5" />
          <span className="font-mono">{fileName}</span>
          <span>·</span>
          <span>{gt("{lines} lines", { lines })}</span>
          {isEdited ? (
            <span className="rounded bg-info/15 px-1.5 py-0.5 text-2xs font-medium text-info">
              <T>Edited</T>
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant={autoApply ? "secondary" : "ghost"}
            aria-pressed={autoApply}
            onClick={() => setAutoApply((prev) => !prev)}
          >
            <ZapIcon className="size-3" />
            <T>Auto-apply</T>
          </Button>
          <Button type="button" size="xs" variant="secondary" onClick={() => onApplyLive()}>
            <PlayIcon className="size-3" />
            <T>Apply</T>
          </Button>
          {isEdited && onSendEditsToComposer ? (
            <Button type="button" size="xs" variant="outline" onClick={onSendEditsToComposer}>
              <SendIcon className="size-3" />
              <T>Send edits</T>
            </Button>
          ) : null}
          {isEdited ? (
            <Button type="button" size="xs" variant="ghost" onClick={onResetOriginal}>
              <RotateCcwIcon className="size-3" />
              <T>Reset</T>
            </Button>
          ) : null}
          <Button type="button" size="xs" variant="ghost" onClick={() => void handleCopy()}>
            {copied ? (
              <CheckIcon className="size-3 text-success" />
            ) : (
              <CopyIcon className="size-3" />
            )}
            {copied ? <T>Copied</T> : <T>Copy</T>}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={handleDownload}>
            <DownloadIcon className="size-3" />
            <T>Save</T>
          </Button>
        </div>
      </div>
      <textarea
        aria-label={gt("HTML preview source code")}
        spellCheck={false}
        value={code}
        onChange={(event) => onChangeDraft(event.currentTarget.value)}
        className={
          tall
            ? "h-[min(64vh,560px)] w-full resize-none bg-background p-3 font-mono text-xs leading-relaxed text-foreground outline-none"
            : "h-80 w-full resize-y bg-background p-3 font-mono text-xs leading-relaxed text-foreground outline-none"
        }
      />
    </div>
  );
}

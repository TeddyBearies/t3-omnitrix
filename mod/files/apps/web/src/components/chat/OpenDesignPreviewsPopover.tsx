import { T, useGT } from "gt-react";
import {
  AudioLinesIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  ImageIcon,
  MonitorIcon,
  PanelsTopLeftIcon,
  RefreshCwIcon,
  ScanSearchIcon,
  ShieldCheckIcon,
  VideoIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  type StudioPreviewItem,
  type StudioState,
  formatStudioPreviewSubtitle,
  resolvePreviewableUrl,
} from "./OpenDesignStudioShared";

type PreviewFilter = "all" | StudioPreviewItem["kind"];

const PREVIEW_FILTERS: ReadonlyArray<Exclude<PreviewFilter, "all">> = [
  "html",
  "image",
  "video",
  "audio",
  "pdf",
];

function PreviewItemThumbnail({
  item,
  httpBaseUrl,
}: {
  item: StudioPreviewItem;
  httpBaseUrl?: string | null | undefined;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  if (item.kind === "image" && item.previewUrl && !imageFailed) {
    return (
      <img
        src={resolvePreviewableUrl(item.previewUrl, httpBaseUrl)}
        alt={item.title}
        loading="lazy"
        onError={() => setImageFailed(true)}
        className="size-8 shrink-0 rounded-md border border-border/70 bg-muted/40 object-contain p-0.5"
      />
    );
  }
  if (item.kind === "html") {
    return (
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-info/12 text-info">
        <GlobeIcon className="size-4" />
      </span>
    );
  }
  if (item.kind === "image") {
    return (
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-success/12 text-success">
        <ImageIcon className="size-4" />
      </span>
    );
  }
  if (item.kind === "video" || item.kind === "audio") {
    return (
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
        {item.kind === "video" ? (
          <VideoIcon className="size-4" />
        ) : (
          <AudioLinesIcon className="size-4" />
        )}
      </span>
    );
  }
  if (item.kind === "pdf") {
    return (
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-warning/12 text-warning">
        <FileTextIcon className="size-4" />
      </span>
    );
  }
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <FileCode2Icon className="size-4" />
    </span>
  );
}

export function OpenDesignPreviewsPopover({
  open,
  onOpenChange,
  studio,
  httpBaseUrl,
  compactTrigger = false,
  refreshing,
  autoPreview,
  onToggleAutoPreview,
  onRefresh,
  onReconnect,
  onOpenPreviewItem,
  onReviewItem,
  onRevealItem,
  onOpenStudioUrl,
  onRunCommand,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly studio: StudioState;
  readonly httpBaseUrl?: string | null | undefined;
  readonly compactTrigger?: boolean | undefined;
  readonly refreshing: boolean;
  readonly autoPreview: boolean;
  readonly onToggleAutoPreview: () => void;
  readonly onRefresh: () => void;
  readonly onReconnect: () => void;
  readonly onOpenPreviewItem: (item: StudioPreviewItem) => void;
  readonly onReviewItem: (item: StudioPreviewItem) => void;
  readonly onRevealItem: (absolutePath: string) => void;
  readonly onOpenStudioUrl: (url: string) => void;
  readonly onRunCommand: (command: string) => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState<PreviewFilter>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const kindCounts: Readonly<Record<Exclude<PreviewFilter, "all">, number>> = {
    html: studio.previews.filter((item) => item.kind === "html").length,
    image: studio.previews.filter((item) => item.kind === "image").length,
    video: studio.previews.filter((item) => item.kind === "video").length,
    audio: studio.previews.filter((item) => item.kind === "audio").length,
    pdf: studio.previews.filter((item) => item.kind === "pdf").length,
    other: studio.previews.filter((item) => item.kind === "other").length,
  };
  const presentKinds = PREVIEW_FILTERS.filter((kind) => kindCounts[kind] > 0);
  const filteredPreviews =
    filter === "all" ? studio.previews : studio.previews.filter((item) => item.kind === filter);

  const copyItemUrl = (item: StudioPreviewItem) => {
    const target = item.previewUrl
      ? resolvePreviewableUrl(item.previewUrl, httpBaseUrl)
      : item.absolutePath;
    if (!target) return;
    void navigator.clipboard?.writeText(target).then(() => {
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === item.id ? null : prev));
      }, 1500);
    });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) setFilter("all");
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant={
                    compactTrigger ? "ghost" : studio.previews.length > 0 ? "secondary" : "outline"
                  }
                  aria-label={gt("Browse live Open Design previews in T3")}
                />
              }
            />
          }
        >
          <PanelsTopLeftIcon className="size-3.5 shrink-0" />
          {compactTrigger ? (
            <T>All outputs</T>
          ) : (
            <>
              <T>Previews</T>
              {studio.previews.length > 0 ? (
                <span className="rounded-xs bg-background/70 px-1 text-3xs font-medium text-muted-foreground tabular-nums">
                  {studio.previews.length}
                </span>
              ) : null}
            </>
          )}
        </TooltipTrigger>
        <TooltipPopup side="top">
          {gt("Open live Open Design previews and Studio tools directly in T3")}
        </TooltipPopup>
      </Tooltip>

      <PopoverPopup align="start" side="top" className="w-96 max-w-[calc(100vw-2rem)]">
        <div className="flex items-center justify-between border-b border-border/60 pb-2">
          <div className="flex items-center gap-1.5">
            <PanelsTopLeftIcon className="size-3.5 text-muted-foreground" />
            <span className="text-xs font-semibold">
              <T>Live Previews</T>
            </span>
            {studio.version ? (
              <span className="rounded-xs bg-muted px-1 py-0.5 text-3xs text-muted-foreground">
                v{studio.version}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            {studio.previews[0] ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => {
                        const first = studio.previews[0];
                        if (first) {
                          onOpenChange(false);
                          onReviewItem(first);
                        }
                      }}
                      className="od-pressable inline-flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-2xs font-medium text-foreground hover:bg-secondary/80"
                    />
                  }
                >
                  <MonitorIcon className="size-3" />
                  <span>
                    <T>Review</T>
                  </span>
                </TooltipTrigger>
                <TooltipPopup side="top">
                  {gt("Open Output Review Studio (viewports, live visual lint & feedback)")}
                </TooltipPopup>
              </Tooltip>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={onToggleAutoPreview}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs transition-colors",
                      autoPreview
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    )}
                  />
                }
              >
                {autoPreview ? <CheckIcon className="size-3" /> : null}
                <span>
                  <T>Auto</T>
                </span>
              </TooltipTrigger>
              <TooltipPopup side="top">
                {gt("Automatically open newly generated artifacts in T3's right panel")}
              </TooltipPopup>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Refresh previews")}
                    onClick={onRefresh}
                    className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  />
                }
              >
                <RefreshCwIcon className={cn("size-3", refreshing && "animate-spin")} />
              </TooltipTrigger>
              <TooltipPopup side="top">{gt("Refresh previews")}</TooltipPopup>
            </Tooltip>
          </div>
        </div>

        {studio.status === "disconnected" && studio.error ? (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-2xs text-destructive">
            <span className="min-w-0 truncate">{studio.error}</span>
            <button type="button" onClick={onReconnect} className="shrink-0 font-medium underline">
              <T>Reconnect</T>
            </button>
          </div>
        ) : null}

        {presentKinds.length > 1 ? (
          <div className="flex items-center gap-1 border-b border-border/60 py-1.5">
            {(["all", ...presentKinds] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setFilter(kind)}
                className={cn(
                  "od-pressable rounded-md px-2 py-0.5 text-2xs",
                  filter === kind
                    ? "bg-success/15 font-medium text-success"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {kind === "all"
                  ? gt("All ({count})", { count: studio.previews.length })
                  : kind === "html"
                    ? gt("HTML ({count})", { count: kindCounts.html })
                    : kind === "image"
                      ? gt("Images ({count})", { count: kindCounts.image })
                      : kind === "video"
                        ? gt("Video ({count})", { count: kindCounts.video })
                        : kind === "audio"
                          ? gt("Audio ({count})", { count: kindCounts.audio })
                          : gt("PDF ({count})", { count: kindCounts.pdf })}
              </button>
            ))}
          </div>
        ) : null}

        <ScrollArea className="max-h-72">
          {filteredPreviews.length === 0 ? (
            <div className="space-y-2 px-3 py-5 text-center">
              <p className="text-xs text-muted-foreground">
                <T>
                  No previewable artifacts found in this workspace yet. Generate a page, deck, or
                  visual to preview it here.
                </T>
              </p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  onRunCommand("/studio");
                }}
              >
                <PanelsTopLeftIcon className="size-3.5" />
                <T>Inspect via /studio</T>
              </Button>
            </div>
          ) : (
            <div className="space-y-0.5 py-1.5 pr-1">
              {filteredPreviews.map((item) => {
                const copied = copiedId === item.id;
                return (
                  <div
                    key={item.id}
                    className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenPreviewItem(item)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <PreviewItemThumbnail item={item} httpBaseUrl={httpBaseUrl} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-foreground">
                          {item.title}
                        </span>
                        <span className="block truncate text-2xs text-muted-foreground">
                          {formatStudioPreviewSubtitle(item)}
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-75 transition-opacity group-hover:opacity-100">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              aria-label={gt("Open Output Review Studio")}
                              onClick={() => {
                                onOpenChange(false);
                                onReviewItem(item);
                              }}
                              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                            />
                          }
                        >
                          <MonitorIcon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipPopup side="top">
                          {gt("Review (viewports, lint & feedback)")}
                        </TooltipPopup>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              aria-label={gt("Pin in T3 right panel")}
                              onClick={() => onOpenPreviewItem(item)}
                              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                            />
                          }
                        >
                          <EyeIcon className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipPopup side="top">{gt("Pin in T3 right panel")}</TooltipPopup>
                      </Tooltip>
                      {item.previewUrl || item.absolutePath ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                aria-label={gt("Copy preview link")}
                                onClick={() => copyItemUrl(item)}
                                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                              />
                            }
                          >
                            {copied ? (
                              <CheckIcon className="size-3.5 text-success" />
                            ) : (
                              <CopyIcon className="size-3.5" />
                            )}
                          </TooltipTrigger>
                          <TooltipPopup side="top">
                            {copied ? gt("Copied!") : gt("Copy preview link")}
                          </TooltipPopup>
                        </Tooltip>
                      ) : null}
                      {item.absolutePath ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                aria-label={gt("Reveal in Finder")}
                                onClick={() => {
                                  if (item.absolutePath) onRevealItem(item.absolutePath);
                                }}
                                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                              />
                            }
                          >
                            <FolderOpenIcon className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipPopup side="top">{gt("Reveal in Finder")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                      {item.studioUrl ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                aria-label={gt("Open in Studio")}
                                onClick={() => {
                                  if (item.studioUrl) onOpenStudioUrl(item.studioUrl);
                                }}
                                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                              />
                            }
                          >
                            <ExternalLinkIcon className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipPopup side="top">{gt("Open in Studio")}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>

        {/* Quick Studio Actions Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onRunCommand("/lint");
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <ShieldCheckIcon className="size-3" />
                <T>Lint</T>
              </TooltipTrigger>
              <TooltipPopup side="top">
                {gt("Run Open Design anti-slop visual & HTML linter (/lint)")}
              </TooltipPopup>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onRunCommand("/critique");
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <ScanSearchIcon className="size-3" />
                <T>Critique</T>
              </TooltipTrigger>
              <TooltipPopup side="top">
                {gt("Run visual hierarchy, spacing & UX critique (/critique)")}
              </TooltipPopup>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onRunCommand("/export ");
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <DownloadIcon className="size-3" />
                <T>Export</T>
              </TooltipTrigger>
              <TooltipPopup side="top">
                {gt("Export artifacts to HTML, PDF, PNG, or PPTX (/export)")}
              </TooltipPopup>
            </Tooltip>
          </div>
          <button
            type="button"
            onClick={onReconnect}
            className="text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {studio.status === "connected" ? <T>Reconnect</T> : <T>Start daemon</T>}
          </button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

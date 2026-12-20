import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T, msg, useGT } from "gt-react";
import {
  AudioLinesIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderOpenIcon,
  FolderOutputIcon,
  GlobeIcon,
  ImageIcon,
  Loader2Icon,
  PanelsTopLeftIcon,
  ScanSearchIcon,
  VideoIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { m } from "~/i18n/messages";

import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { OpenDesignOutputReviewDialog } from "./OpenDesignOutputReviewDialog";
import { OpenDesignArtifactMedia } from "./OpenDesignArtifactMedia";
import {
  type StudioPreviewItem,
  classifyStudioArtifactKind,
  extractOpenDesignProjectId,
  formatBytesCompact,
  readOpenDesignAutoPreviewEnabled,
  resolvePreviewableUrl,
} from "./OpenDesignStudioShared";

export interface OpenDesignArtifactCardData {
  readonly title: string;
  readonly kind: "html" | "image" | "video" | "audio" | "pdf" | "other";
  readonly previewUrl: string;
  readonly studioUrl: string | null;
  readonly filePath: string | null;
  readonly copyMarkdown: string;
}

interface HastLikeNode {
  readonly type?: string;
  readonly tagName?: string;
  readonly value?: string;
  readonly properties?: Record<string, unknown>;
  readonly children?: ReadonlyArray<HastLikeNode>;
}

const autoPreviewedUrls = new Set<string>();

function extractPlainText(node: HastLikeNode): string {
  if (node.type === "text") return typeof node.value === "string" ? node.value : "";
  if (!Array.isArray(node.children)) return "";
  return node.children.map(extractPlainText).join("");
}

function decodePathSafely(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function deriveTitle(previewUrl: string, filePath: string | null): string {
  if (filePath) {
    const base = filePath.split(/[\\/]/).filter(Boolean).at(-1);
    if (base) return base;
  }
  try {
    const parsed = new URL(previewUrl, "http://127.0.0.1");
    const fileParam = parsed.searchParams.get("file");
    if (fileParam) {
      const base = decodePathSafely(fileParam).split(/[\\/]/).filter(Boolean).at(-1);
      if (base) return base;
    }
    const rawMatch = /\/raw\/(.+)$/i.exec(parsed.pathname);
    if (rawMatch?.[1]) {
      const base = decodePathSafely(rawMatch[1]).split(/[\\/]/).filter(Boolean).at(-1);
      if (base) return base;
    }
  } catch {
    // ignore invalid URL
  }
  return m(msg("Open Design artifact"));
}

// Saved replies may have a URL issued by a daemon process that has since restarted.
function managedArtifactPreviewUrl(url: string, absolutePath: string | null): string {
  if (!absolutePath?.includes("/Open Design/namespaces/")) return url;
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (!parsed || !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) return url;
  const project = /^\/api\/projects\/([a-zA-Z0-9._-]+)\/(?:preview|raw)\//u.exec(
    parsed.pathname,
  )?.[1];
  if (!project || project === "." || project === "..") return url;
  const marker = `/data/projects/${project}/`;
  const start = absolutePath.indexOf(marker);
  if (start < 0) return url;
  const filename = absolutePath.slice(start + marker.length);
  const segments = filename.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return url;
  const path = segments
    .map((segment) => encodeURIComponent(segment).replaceAll("(", "%28").replaceAll(")", "%29"))
    .join("/");
  return `/api/open-design-artifact/${project}/${path}`;
}

export function parseOpenDesignArtifactParagraph(
  node: HastLikeNode | undefined,
): OpenDesignArtifactCardData | null {
  if (!node || !Array.isArray(node.children) || node.children.length < 3) return null;

  let previewUrl: string | null = null;
  let studioUrl: string | null = null;
  let fileHref: string | null = null;

  for (const child of node.children) {
    if (child.type === "text") {
      const cleaned = (child.value ?? "").replace(/[\s·•|]+/g, "");
      if (cleaned.length > 0) return null;
      continue;
    }
    if (child.type !== "element" || child.tagName !== "a") {
      return null;
    }
    const label = extractPlainText(child).trim();
    const href = typeof child.properties?.["href"] === "string" ? child.properties["href"] : "";
    if (!href) return null;
    if (label === "Preview in T3") {
      previewUrl = href;
    } else if (label === "Open in Studio") {
      studioUrl = href;
    } else if (label === "Open file") {
      fileHref = href;
    } else {
      return null;
    }
  }

  if (!previewUrl || (!studioUrl && !fileHref)) return null;

  const filePath = fileHref ? decodePathSafely(fileHref.replace(/^file:\/\//i, "")) : null;
  previewUrl = managedArtifactPreviewUrl(previewUrl, filePath);
  const title = deriveTitle(previewUrl, filePath);
  const copyParts = [
    `[Preview in T3](${previewUrl})`,
    ...(studioUrl ? [`[Open in Studio](${studioUrl})`] : []),
    ...(fileHref ? [`[Open file](${fileHref})`] : []),
  ];

  return {
    title,
    kind: classifyStudioArtifactKind(title),
    previewUrl,
    studioUrl,
    filePath,
    copyMarkdown: copyParts.join(" · "),
  };
}

function ArtifactKindBadge({ kind }: { kind: OpenDesignArtifactCardData["kind"] }) {
  if (kind === "html") {
    return (
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-info/12 text-info">
        <GlobeIcon className="size-3.5" />
      </span>
    );
  }
  if (kind === "image") {
    return (
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-success/12 text-success">
        <ImageIcon className="size-3.5" />
      </span>
    );
  }
  if (kind === "video" || kind === "audio") {
    return (
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
        {kind === "video" ? (
          <VideoIcon className="size-3.5" />
        ) : (
          <AudioLinesIcon className="size-3.5" />
        )}
      </span>
    );
  }
  if (kind === "pdf") {
    return (
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-warning/12 text-warning">
        <FileTextIcon className="size-3.5" />
      </span>
    );
  }
  return (
    <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <FileCode2Icon className="size-3.5" />
    </span>
  );
}

export function OpenDesignArtifactCard({
  artifact,
  environmentId,
  threadRef,
  workspaceCwd,
  isStreaming,
  onOpenPreviewUrl,
  onRevealFile,
}: {
  artifact: OpenDesignArtifactCardData;
  environmentId?: EnvironmentId | null | undefined;
  threadRef: ScopedThreadRef | null | undefined;
  workspaceCwd?: string | null | undefined;
  isStreaming: boolean;
  onOpenPreviewUrl: (url: string) => Promise<unknown>;
  onRevealFile?: (filePath: string) => Promise<unknown>;
}) {
  const gt = useGT();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId ?? null);
  const runStudio = useAtomCommand(serverEnvironment.openDesignStudio, { reportFailure: false });
  const wasStreamingRef = useRef(isStreaming);
  const [copied, setCopied] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [inlinePreviewOpen, setInlinePreviewOpen] = useState(false);
  const [quickBusy, setQuickBusy] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Imperatively opens newly finished Open Design artifacts in the right-panel browser once when auto-preview is enabled.
  useEffect(() => {
    if (isStreaming) {
      wasStreamingRef.current = true;
      return;
    }
    if (!wasStreamingRef.current || !readOpenDesignAutoPreviewEnabled()) return;
    wasStreamingRef.current = false;
    if (autoPreviewedUrls.has(artifact.previewUrl)) return;
    autoPreviewedUrls.add(artifact.previewUrl);
    void onOpenPreviewUrl(resolvePreviewableUrl(artifact.previewUrl, httpBaseUrl));
  }, [artifact.previewUrl, httpBaseUrl, isStreaming, onOpenPreviewUrl]);

  const kindLabel =
    artifact.kind === "html"
      ? gt("Interactive HTML preview")
      : artifact.kind === "image"
        ? gt("Generated image artifact")
        : artifact.kind === "video"
          ? gt("Motion design video artifact")
          : artifact.kind === "audio"
            ? gt("Generated audio artifact")
            : artifact.kind === "pdf"
              ? gt("PDF document artifact")
              : gt("Open Design artifact");

  const openUrl = async (url: string) => {
    const resolvedUrl = resolvePreviewableUrl(url, httpBaseUrl);
    const result = await onOpenPreviewUrl(resolvedUrl).catch(() => null);
    if (
      result &&
      typeof result === "object" &&
      "_tag" in result &&
      (result as { readonly _tag?: string })._tag === "Success"
    ) {
      return;
    }
    const api = readLocalApi();
    if (api) {
      await api.shell.openExternal(resolvedUrl);
    }
  };

  const resolvedProjectId = extractOpenDesignProjectId(artifact.previewUrl, artifact.filePath);

  const reviewItem: StudioPreviewItem = {
    id: artifact.previewUrl,
    title: artifact.title,
    filePath: artifact.filePath ?? artifact.title,
    absolutePath: artifact.filePath,
    previewUrl: artifact.previewUrl,
    studioUrl: artifact.studioUrl,
    kind: artifact.kind,
    projectId: resolvedProjectId,
    projectName: null,
    updatedAt: null,
  };

  const handleQuickExport = async (format: "png" | "pdf" | "pptx") => {
    if (!environmentId) return;
    setQuickBusy(format);
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "export",
          cwd: workspaceCwd ?? null,
          exportTarget: {
            projectId: resolvedProjectId,
            filePath: artifact.filePath ?? artifact.title,
            absolutePath: artifact.filePath,
            title: artifact.title,
            format,
            deck: format === "pptx",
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
          title: gt("Export {format} failed", { format: format.toUpperCase() }),
          description: message ?? gt("Open Review to inspect or retry export."),
        });
        return;
      }
      const exported = result.value.exportResult;
      toastManager.add({
        type: "success",
        title: gt("Exported {format} ({size})", {
          format: format.toUpperCase(),
          size: formatBytesCompact(exported.bytes),
        }),
        description: exported.outputPath ?? artifact.title,
      });
    } finally {
      setQuickBusy(null);
    }
  };

  const handleQuickHandoff = async () => {
    if (!environmentId || !workspaceCwd || !artifact.filePath) return;
    setQuickBusy("handoff");
    try {
      const result = await runStudio({
        environmentId,
        input: {
          action: "handoff",
          cwd: workspaceCwd,
          handoffTarget: {
            sourcePath: artifact.filePath,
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
      toastManager.add({
        type: "success",
        title: gt("Copied to design-handoff/ ({count} file(s))", {
          count: result.value.handoffResult.copiedFiles.length,
        }),
        description: result.value.handoffResult.outputPath ?? workspaceCwd,
      });
    } finally {
      setQuickBusy(null);
    }
  };

  const handleQuickCritique = () => {
    if (!threadRef) return;
    const refPath = artifact.filePath ?? artifact.title;
    const store = useComposerDraftStore.getState();
    const current = store.getComposerDraft(threadRef)?.prompt.trim() ?? "";
    const command = `/critique ${refPath}`;
    store.setPrompt(threadRef, current ? `${current}\n\n${command}` : command);
    toastManager.add({
      type: "success",
      title: gt("Critique queued in composer"),
      description: gt("Press Enter to run visual critique."),
    });
  };

  return (
    <div
      data-markdown-copy={artifact.copyMarkdown}
      className="od-view-enter my-2 overflow-hidden rounded-lg border border-border/70 bg-card/70 transition-colors duration-150 hover:border-border"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <ArtifactKindBadge kind={artifact.kind} />
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">{artifact.title}</div>
            <div className="truncate text-2xs text-muted-foreground">{kindLabel}</div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" size="xs" variant="secondary" onClick={() => setReviewOpen(true)}>
            <EyeIcon className="size-3.5" />
            <T>Review</T>
          </Button>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void openUrl(artifact.previewUrl)}
                />
              }
            >
              <PanelsTopLeftIcon className="size-3.5" />
              <T>Right panel</T>
            </TooltipTrigger>
            <TooltipPopup side="top">{gt("Pin live preview in T3 right panel")}</TooltipPopup>
          </Tooltip>

          {artifact.kind === "html" ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={
                      inlinePreviewOpen ? gt("Hide inline preview") : gt("Show inline preview")
                    }
                    onClick={() => setInlinePreviewOpen((prev) => !prev)}
                  />
                }
              >
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none",
                    inlinePreviewOpen && "rotate-180",
                  )}
                />
              </TooltipTrigger>
              <TooltipPopup side="top">
                {inlinePreviewOpen ? gt("Hide inline preview") : gt("Show inline preview")}
              </TooltipPopup>
            </Tooltip>
          ) : null}

          {artifact.filePath && threadRef ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Open file")}
                    onClick={() => {
                      if (!artifact.filePath) return;
                      useRightPanelStore.getState().openFile(threadRef, artifact.filePath);
                    }}
                  />
                }
              >
                <FileCode2Icon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="top">{gt("Open file")}</TooltipPopup>
            </Tooltip>
          ) : null}

          {artifact.filePath && onRevealFile ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Reveal in Finder")}
                    onClick={() => {
                      if (artifact.filePath) void onRevealFile(artifact.filePath);
                    }}
                  />
                }
              >
                <FolderOpenIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="top">{gt("Reveal in Finder")}</TooltipPopup>
            </Tooltip>
          ) : null}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("Copy preview link")}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(resolvePreviewableUrl(artifact.previewUrl, httpBaseUrl))
                      .then(() => {
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 1500);
                      });
                  }}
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

          {artifact.studioUrl ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Open in Studio")}
                    onClick={() => void openUrl(artifact.studioUrl!)}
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

      {/* Inline image preview thumbnail */}
      {artifact.kind === "image" ? (
        <button
          type="button"
          onClick={() => setReviewOpen(true)}
          className="group/img block w-full overflow-hidden border-t border-border/60 bg-muted/30 p-2 text-left transition-colors duration-150 hover:bg-muted/50"
        >
          <img
            src={resolvePreviewableUrl(artifact.previewUrl, httpBaseUrl)}
            alt={artifact.title}
            loading="lazy"
            className="mx-auto max-h-64 rounded-md border border-border/60 object-contain transition-transform duration-200 ease-out group-hover/img:scale-105 motion-reduce:transition-none"
          />
        </button>
      ) : null}

      {artifact.kind === "video" || artifact.kind === "audio" ? (
        <div className="border-t border-border/60">
          <OpenDesignArtifactMedia
            kind={artifact.kind}
            src={resolvePreviewableUrl(artifact.previewUrl, httpBaseUrl)}
            title={artifact.title}
            onOpenExternal={() => void openUrl(artifact.previewUrl)}
            className={artifact.kind === "video" ? "aspect-video max-h-80 w-full" : "py-3"}
          />
        </div>
      ) : null}

      {/* Smooth collapsible inline HTML live preview */}
      {artifact.kind === "html" ? (
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-250 ease-out motion-reduce:transition-none",
            inlinePreviewOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            {inlinePreviewOpen ? (
              <div className="h-80 w-full border-t border-border/60 bg-background">
                <iframe
                  src={resolvePreviewableUrl(artifact.previewUrl, httpBaseUrl)}
                  title={artifact.title}
                  sandbox="allow-scripts allow-forms"
                  className="h-full w-full border-0"
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {(artifact.kind === "html" || artifact.kind === "image") && (environmentId || threadRef) ? (
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/50 bg-muted/20 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {artifact.kind === "html" &&
            environmentId &&
            (resolvedProjectId || artifact.filePath) ? (
              <>
                {(["png", "pdf", "pptx"] as const).map((fmt) => (
                  <Button
                    key={fmt}
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={quickBusy !== null}
                    onClick={() => void handleQuickExport(fmt)}
                  >
                    {quickBusy === fmt ? (
                      <Loader2Icon className="size-3 animate-spin" />
                    ) : (
                      <DownloadIcon className="size-3" />
                    )}
                    <span>{fmt.toUpperCase()}</span>
                  </Button>
                ))}
              </>
            ) : null}
            {environmentId && workspaceCwd && artifact.filePath ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={quickBusy !== null}
                onClick={() => void handleQuickHandoff()}
              >
                {quickBusy === "handoff" ? (
                  <Loader2Icon className="size-3 animate-spin" />
                ) : (
                  <FolderOutputIcon className="size-3" />
                )}
                <T>Handoff</T>
              </Button>
            ) : null}
          </div>

          {threadRef ? (
            <Button type="button" size="xs" variant="ghost" onClick={handleQuickCritique}>
              <ScanSearchIcon className="size-3" />
              <T>Critique</T>
            </Button>
          ) : null}
        </div>
      ) : null}

      <OpenDesignOutputReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        items={[reviewItem]}
        initialItemId={reviewItem.id}
        environmentId={environmentId}
        threadRef={threadRef}
        workspaceCwd={workspaceCwd}
        onOpenInRightPanel={(url) => void openUrl(url)}
        onRevealFile={
          onRevealFile
            ? (path) => {
                void onRevealFile(path);
              }
            : undefined
        }
      />
    </div>
  );
}

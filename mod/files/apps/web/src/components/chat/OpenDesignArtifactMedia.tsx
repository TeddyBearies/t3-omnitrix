import { useGT } from "gt-react";
import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";

/**
 * Motion-design artifacts land as video or audio. Both render inline from the
 * artifact URL; a broken URL keeps a named card instead of an empty frame.
 */
export function OpenDesignArtifactMedia({
  kind,
  src,
  title,
  onOpenExternal,
  className,
  mediaClassName,
}: {
  readonly kind: "video" | "audio";
  readonly src: string;
  readonly title: string;
  readonly onOpenExternal: () => void;
  readonly className?: string | undefined;
  readonly mediaClassName?: string | undefined;
}) {
  const gt = useGT();
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  if (status === "failed") {
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-lg border border-border/60 bg-muted/40 p-4 text-center text-xs text-muted-foreground",
          className,
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
          {kind === "video" ? gt("Video unable to play") : gt("Audio unable to play")} · {title}
        </span>
        <Button type="button" size="xs" variant="secondary" onClick={onOpenExternal}>
          <ExternalLinkIcon className="size-3.5" />
          {gt("Open externally")}
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden",
        kind === "video" ? "bg-black" : "bg-muted/25",
        className,
      )}
    >
      {kind === "video" ? (
        <video
          src={src}
          aria-label={title}
          controls
          playsInline
          preload="metadata"
          className={cn("max-h-full w-full object-contain", mediaClassName)}
          onLoadedData={() => setStatus("ready")}
          onError={() => setStatus("failed")}
        />
      ) : (
        <audio
          src={src}
          aria-label={title}
          controls
          preload="metadata"
          className={cn("w-full max-w-xl px-4", mediaClassName)}
          onLoadedData={() => setStatus("ready")}
          onError={() => setStatus("failed")}
        />
      )}
      {status === "loading" ? (
        <span
          role="status"
          aria-label={kind === "video" ? gt("Loading video") : gt("Loading audio")}
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-foreground/30"
        />
      ) : null}
    </div>
  );
}

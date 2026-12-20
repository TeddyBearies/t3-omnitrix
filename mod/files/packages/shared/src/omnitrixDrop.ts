import type { DesktopOmnitrixCaptureItem, DesktopOmnitrixCaptureResult } from "@t3tools/contracts";

export function isOmnitrixDrop(transfer: Pick<DataTransfer, "types"> | null): boolean {
  return Boolean(
    transfer &&
    ["Files", "text/uri-list", "text/plain"].some((type) => transfer.types.includes(type)),
  );
}

// Keep self-contained because desktop overlays inline this function into their page script.
export function formatOmnitrixDropTargetLabel(targetTitle: string | null | undefined): string {
  const clean = typeof targetTitle === "string" ? targetTitle.trim() : "";
  if (!clean) return "Save to Clips";
  const short = clean.length > 36 ? `${clean.slice(0, 35)}…` : clean;
  return `Attach to: ${short}`;
}

export function describeOmnitrixCapture(
  capture: DesktopOmnitrixCaptureResult,
  skippedBeforeCapture: number,
  maxFiles: number,
  maxFileBytes: number,
): string {
  const skipped = capture.skipped + skippedBeforeCapture;
  if (capture.capacityLimited) {
    return capture.ids.length
      ? `Saved to Clips · ${skipped} skipped. Unpin or remove clips for space.`
      : "Not enough space in Clips. Unpin or remove clips.";
  }
  if (capture.ids.length) return "Saved to Clips" + (skipped ? ` · ${skipped} skipped` : "");
  return `Nothing saved. Try up to ${maxFiles} files, ${Math.floor(maxFileBytes / 1048576)} MB each.`;
}

// The desktop overlays inline this function into their isolated page, so keep it self-contained.
export async function collectOmnitrixDrop(
  transfer: DataTransfer,
  maxFiles: number,
  maxFileBytes: number,
  maxBytes: number,
): Promise<{ items: DesktopOmnitrixCaptureItem[]; skipped: number }> {
  const files = Array.from(transfer.files);
  const items: DesktopOmnitrixCaptureItem[] = [];
  const fileItems = Array.from(transfer.items ?? []).filter((item) => item.kind === "file");
  const text = transfer.getData("text/plain").trim();
  const links = transfer
    .getData("text/uri-list")
    .split(/\r?\n/)
    .filter((line) => /^https?:\/\//i.test(line));
  let bytes = 0;
  for (const [index, file] of files.slice(0, maxFiles).entries()) {
    if (
      file.size > maxFileBytes ||
      bytes + file.size > maxBytes ||
      fileItems[index]?.webkitGetAsEntry?.()?.isDirectory
    )
      continue;
    try {
      items.push({
        kind: "file",
        file: {
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          data: new Uint8Array(await file.arrayBuffer()),
        },
      });
      bytes += file.size;
    } catch {
      // A file can become inaccessible between release and read.
    }
  }
  if (files.length > 0) return { items, skipped: files.length - items.length };
  if (links.length) {
    return {
      items: links.slice(0, maxFiles).map((link) => ({ kind: "link", text: link })),
      skipped: Math.max(0, links.length - maxFiles),
    };
  }
  if (text) items.push({ kind: /^https?:\/\/\S+$/i.test(text) ? "link" : "text", text });
  return { items, skipped: 0 };
}

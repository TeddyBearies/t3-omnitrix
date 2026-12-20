import type { ScopedThreadRef } from "@t3tools/contracts";
import type { CSSProperties } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { readLocalApi } from "~/localApi";

export type HtmlPreviewBackdrop = "theme" | "dark" | "light" | "checker";
export type HtmlPreviewViewport = "fit" | "desktop" | "tablet" | "mobile";

export const HTML_PREVIEW_VIEWPORT_WIDTHS: Readonly<Record<HtmlPreviewViewport, number | null>> = {
  fit: null,
  desktop: 1144,
  tablet: 768,
  mobile: 390,
};

export function htmlPreviewBackdropStyle(backdrop: HtmlPreviewBackdrop): CSSProperties | undefined {
  switch (backdrop) {
    case "dark":
      return { backgroundColor: "#090b10" };
    case "light":
      return { backgroundColor: "#ffffff" };
    case "checker":
      return {
        backgroundColor: "#e5e7eb",
        backgroundImage:
          "linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)",
        backgroundSize: "16px 16px",
        backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
      };
    default:
      return undefined;
  }
}

export async function fetchHtmlRenderSource(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return await response.text();
}

export async function copyHtmlRenderSource(url: string): Promise<void> {
  const html = await fetchHtmlRenderSource(url);
  await navigator.clipboard.writeText(html);
}

export async function downloadHtmlRenderSource(url: string, fileName: string): Promise<void> {
  const html = await fetchHtmlRenderSource(url);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName.endsWith(".html") ? fileName : `${fileName}.html`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function openHtmlRenderExternal(url: string): void {
  const api = readLocalApi();
  if (api) {
    void api.shell.openExternal(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function appendHtmlPreviewFeedbackToComposer(
  threadRef: ScopedThreadRef,
  title: string,
  note?: string,
  overridePrompt?: string,
): void {
  const store = useComposerDraftStore.getState();
  const current = store.getComposerDraft(threadRef)?.prompt.trim() ?? "";
  const trimmedNote = note?.trim();
  const addition =
    overridePrompt?.trim() ||
    (trimmedNote
      ? `Regarding the "${title}" preview: ${trimmedNote}`
      : `Regarding the "${title}" preview: `);
  const next = current ? `${current}\n\n${addition}` : addition;
  store.setPrompt(threadRef, next);
}

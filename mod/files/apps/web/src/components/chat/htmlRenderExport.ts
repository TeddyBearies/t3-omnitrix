import { msg } from "gt-react";

import { m } from "~/i18n/messages";

export interface ExtractedSvgAsset {
  readonly id: string;
  readonly label: string;
  readonly markup: string;
  readonly viewBox: string | null;
}

export interface PickedPreviewElement {
  readonly tag: string;
  readonly selector: string;
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly color: string | null;
  readonly backgroundColor: string | null;
  readonly fontFamily: string | null;
}

export interface HtmlQuickAuditItem {
  readonly id: string;
  readonly status: "ok" | "warn";
  readonly message: string;
}

export interface HtmlRenderInspection {
  readonly byteSize: number;
  readonly lineCount: number;
  readonly svgs: ReadonlyArray<ExtractedSvgAsset>;
  readonly colors: ReadonlyArray<string>;
  readonly fonts: ReadonlyArray<string>;
  readonly audit: ReadonlyArray<HtmlQuickAuditItem>;
}

const HEX_COLOR_RE = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const FONT_FAMILY_RE = /font-family\s*:\s*([^;}{]+)/gi;

function normalizeHex(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (clean.length === 4) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return clean;
}

function ensureSvgXmlns(markup: string): string {
  if (/\bxmlns\s*=/i.test(markup)) return markup;
  return markup.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

function deriveSvgLabel(svgEl: Element, index: number): string {
  const ariaLabel = svgEl.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;
  const titleText = svgEl.querySelector("title")?.textContent?.trim();
  if (titleText) return titleText;
  const id = svgEl.getAttribute("id")?.trim();
  if (id) return id;
  // Walk up up to 3 ancestors to check for a caption / label / heading inside the same card
  let parent: Element | null = svgEl.parentElement;
  for (let depth = 0; depth < 3 && parent; depth += 1) {
    const labelEl = parent.querySelector(
      "figcaption, h1, h2, h3, h4, [class*='label'], [class*='caption']",
    );
    const text = labelEl?.textContent?.trim();
    if (text && text.length <= 48 && !text.includes("\n")) {
      return text;
    }
    parent = parent.parentElement;
  }
  return `SVG ${index + 1}`;
}

export function extractInlineSvgs(html: string): ReadonlyArray<ExtractedSvgAsset> {
  if (!html.trim()) return [];

  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const svgNodes = Array.from(doc.querySelectorAll("svg"));
      return svgNodes.slice(0, 24).map((svgEl, index) => ({
        id: `svg-${index + 1}`,
        label: deriveSvgLabel(svgEl, index),
        markup: ensureSvgXmlns(svgEl.outerHTML),
        viewBox: svgEl.getAttribute("viewBox"),
      }));
    } catch {
      // fall through to regex extraction
    }
  }

  const matches = html.match(/<svg\b[\s\S]*?<\/svg>/gi) ?? [];
  return matches.slice(0, 24).map((raw, index) => {
    const viewBoxMatch = /\bviewBox=["']([^"']+)["']/i.exec(raw);
    return {
      id: `svg-${index + 1}`,
      label: `SVG ${index + 1}`,
      markup: ensureSvgXmlns(raw),
      viewBox: viewBoxMatch?.[1] ?? null,
    };
  });
}

export function extractCssColors(html: string): ReadonlyArray<string> {
  const counts = new Map<string, number>();
  for (const match of html.matchAll(HEX_COLOR_RE)) {
    const hex = normalizeHex(match[0]);
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([hex]) => hex);
}

export function extractFontFamilies(html: string): ReadonlyArray<string> {
  const seen = new Set<string>();
  const fonts: Array<string> = [];
  const generic = new Set([
    "sans-serif",
    "serif",
    "monospace",
    "system-ui",
    "-apple-system",
    "blinkmacsystemfont",
    "ui-sans-serif",
    "ui-monospace",
    "ui-serif",
    "inherit",
    "initial",
  ]);
  for (const match of html.matchAll(FONT_FAMILY_RE)) {
    const rawList = match[1] ?? "";
    for (const part of rawList.split(",")) {
      const cleaned = part.replace(/["']/g, "").trim();
      const lower = cleaned.toLowerCase();
      if (!cleaned || cleaned.startsWith("var(") || generic.has(lower) || seen.has(lower)) {
        continue;
      }
      seen.add(lower);
      fonts.push(cleaned);
      if (fonts.length >= 8) return fonts;
    }
  }
  return fonts;
}

export function inspectHtmlRenderSource(html: string): HtmlRenderInspection {
  const byteSize = new TextEncoder().encode(html).byteLength;
  const lineCount = html ? html.split("\n").length : 0;
  const svgs = extractInlineSvgs(html);
  const colors = extractCssColors(html);
  const fonts = extractFontFamilies(html);

  const audit: Array<HtmlQuickAuditItem> = [];
  if (svgs.length > 0) {
    audit.push({
      id: "svgs",
      status: "ok",
      message:
        svgs.length === 1
          ? m(msg("1 inline SVG asset ready to export"))
          : m(msg("{count} inline SVG assets ready to export", { count: svgs.length })),
    });
  }
  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const missingAlt = imgTags.filter((tag) => !/\balt\s*=/i.test(tag)).length;
  if (imgTags.length > 0) {
    audit.push({
      id: "img-alt",
      status: missingAlt === 0 ? "ok" : "warn",
      message:
        missingAlt === 0
          ? m(msg("All {count} images include alt text", { count: imgTags.length }))
          : m(
              msg("{missing} of {total} images missing alt text", {
                missing: missingAlt,
                total: imgTags.length,
              }),
            ),
    });
  }
  const hasViewportUnits = /\b\d+(?:d|s|l)?vh\b/i.test(html);
  if (hasViewportUnits) {
    audit.push({
      id: "vh-units",
      status: "warn",
      message: m(msg("Uses viewport height (vh) units, which can stretch inside embedded frames")),
    });
  }
  const hasExternalScript = /<script\b[^>]*\bsrc\s*=\s*["']https?:/i.test(html);
  if (hasExternalScript) {
    audit.push({
      id: "external-script",
      status: "warn",
      message: m(
        msg("Loads an external script over HTTP(S); consider inlining for offline portability"),
      ),
    });
  }
  if (audit.length === 0) {
    audit.push({
      id: "self-contained",
      status: "ok",
      message: m(msg("Self-contained HTML with no obvious layout or portability issues")),
    });
  }

  return { byteSize, lineCount, svgs, colors, fonts, audit };
}

const PICKER_MESSAGE_TYPE = "t3-html-preview-element-picked";

const ELEMENT_PICKER_SCRIPT = `<script data-t3-preview-picker="true">(function(){
if (window.__t3PreviewPickerInstalled) return;
window.__t3PreviewPickerInstalled = true;
var overlay = document.createElement('div');
overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #3b82f6;background:rgba(59,130,246,0.12);border-radius:4px;transition:all 60ms ease-out;display:none;box-sizing:border-box;';
var label = document.createElement('div');
label.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#0f172a;color:#f8fafc;font:600 11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;padding:3px 6px;border-radius:4px;box-shadow:0 4px 12px rgba(0,0,0,0.35);white-space:nowrap;display:none;';
document.documentElement.appendChild(overlay);
document.documentElement.appendChild(label);
document.documentElement.style.cursor = 'crosshair';
function describeSelector(el){
  var tag = (el.tagName || 'div').toLowerCase();
  var id = el.id ? '#' + el.id : '';
  var cls = typeof el.className === 'string'
    ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0,2).map(function(c){return '.'+c;}).join('')
    : '';
  return tag + id + cls;
}
function hide(){ overlay.style.display='none'; label.style.display='none'; }
document.addEventListener('mousemove', function(e){
  var el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el || el === document.documentElement || el === document.body) { hide(); return; }
  var r = el.getBoundingClientRect();
  overlay.style.display = 'block';
  overlay.style.left = r.left + 'px';
  overlay.style.top = r.top + 'px';
  overlay.style.width = r.width + 'px';
  overlay.style.height = r.height + 'px';
  label.textContent = describeSelector(el) + ' · ' + Math.round(r.width) + '×' + Math.round(r.height);
  label.style.display = 'block';
  label.style.left = Math.max(4, Math.min(window.innerWidth - 220, r.left)) + 'px';
  label.style.top = (r.top > 28 ? r.top - 24 : Math.min(window.innerHeight - 24, r.bottom + 6)) + 'px';
}, true);
document.addEventListener('mouseleave', hide, true);
document.addEventListener('click', function(e){
  e.preventDefault();
  e.stopPropagation();
  var el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el) return;
  var r = el.getBoundingClientRect();
  var cs = window.getComputedStyle(el);
  var rawText = (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  parent.postMessage({
    type: '${PICKER_MESSAGE_TYPE}',
    element: {
      tag: (el.tagName || 'div').toLowerCase(),
      selector: describeSelector(el),
      text: rawText,
      width: Math.round(r.width),
      height: Math.round(r.height),
      color: cs.color || null,
      backgroundColor: cs.backgroundColor || null,
      fontFamily: cs.fontFamily || null
    }
  }, '*');
}, true);
})();</script>`;

export function injectPreviewElementPicker(html: string): string {
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${ELEMENT_PICKER_SCRIPT}</body>`);
  }
  return `${html}\n${ELEMENT_PICKER_SCRIPT}`;
}

export function parsePickedElementMessage(data: unknown): PickedPreviewElement | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  if (record["type"] !== PICKER_MESSAGE_TYPE) return null;
  const raw = record["element"];
  if (typeof raw !== "object" || raw === null) return null;
  const el = raw as Record<string, unknown>;
  if (typeof el["selector"] !== "string" || typeof el["tag"] !== "string") return null;
  return {
    tag: el["tag"],
    selector: el["selector"],
    text: typeof el["text"] === "string" ? el["text"] : "",
    width: typeof el["width"] === "number" ? el["width"] : 0,
    height: typeof el["height"] === "number" ? el["height"] : 0,
    color: typeof el["color"] === "string" ? el["color"] : null,
    backgroundColor: typeof el["backgroundColor"] === "string" ? el["backgroundColor"] : null,
    fontFamily: typeof el["fontFamily"] === "string" ? el["fontFamily"] : null,
  };
}

export function formatPickedElementFeedback(
  title: string,
  element: PickedPreviewElement,
  note?: string,
): string {
  const snippet = element.text ? ` "${element.text}"` : "";
  const dims =
    element.width > 0 && element.height > 0 ? ` (${element.width}×${element.height})` : "";
  const header = `Regarding "${title}", targeting <${element.selector}>${snippet}${dims}:`;
  const trimmed = note?.trim();
  return trimmed ? `${header} ${trimmed}` : `${header} `;
}

export function printHtmlRenderSource(html: string): void {
  const popup = window.open("", "_blank", "noopener,noreferrer");
  if (!popup) return;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  window.setTimeout(() => {
    try {
      popup.print();
    } catch {
      // ignore print cancellation
    }
  }, 250);
}

export function downloadTextFile(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function downloadSvgAsPng(
  svgMarkup: string,
  fileName: string,
  scale = 2,
): Promise<void> {
  const svgWithNs = ensureSvgXmlns(svgMarkup);
  const blob = new Blob([svgWithNs], { type: "image/svg+xml;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not rasterize SVG"));
      image.src = objectUrl;
    });
    const baseWidth = img.naturalWidth || 512;
    const baseHeight = img.naturalHeight || 512;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(4096, Math.max(64, Math.round(baseWidth * scale)));
    canvas.height = Math.min(4096, Math.max(64, Math.round(baseHeight * scale)));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("PNG encoding failed"));
      }, "image/png");
    });
    const pngUrl = URL.createObjectURL(pngBlob);
    try {
      const anchor = document.createElement("a");
      anchor.href = pngUrl;
      anchor.download = fileName.endsWith(".png") ? fileName : `${fileName}.png`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      URL.revokeObjectURL(pngUrl);
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

import { normalizeHexColor } from "./OpenDesignStudioShared";

export interface AnalyzedUploadedFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly textContent: string | null;
  readonly previewDataUrl: string | null;
  readonly extractedColors: ReadonlyArray<string>;
  readonly extractedFontDisplay: string | null;
  readonly extractedFontBody: string | null;
  readonly extractedFontMono: string | null;
}

const KNOWN_TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "css",
  "scss",
  "sass",
  "less",
  "json",
  "jsonc",
  "html",
  "htm",
  "svg",
  "xml",
  "yaml",
  "yml",
  "toml",
  "js",
  "jsx",
  "ts",
  "tsx",
  "vue",
  "svelte",
  "csv",
  "ini",
  "env",
]);

const MENTIONED_FONT_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bplayfair\s+display\b/i, '"Playfair Display", Georgia, serif'],
  [/\binstrument\s+serif\b/i, '"Instrument Serif", Georgia, serif'],
  [/\bspace\s+grotesk\b/i, '"Space Grotesk", Inter, sans-serif'],
  [/\bplus\s+jakarta\s+sans\b/i, '"Plus Jakarta Sans", Inter, sans-serif'],
  [/\bgeist\s+mono\b/i, '"Geist Mono", ui-monospace, monospace'],
  [/\bgeist\b/i, '"Geist", Inter, sans-serif'],
  [/\bjetbrains\s+mono\b/i, '"JetBrains Mono", ui-monospace, monospace'],
  [/\bibm\s+plex\s+mono\b/i, '"IBM Plex Mono", ui-monospace, monospace'],
  [/\bibm\s+plex\s+sans\b/i, '"IBM Plex Sans", Inter, sans-serif'],
  [/\binter\b/i, "Inter, system-ui, sans-serif"],
  [/\bdm\s+sans\b/i, '"DM Sans", Inter, sans-serif'],
  [/\bnewsreader\b/i, '"Newsreader", Georgia, serif'],
  [/\bfraunces\b/i, '"Fraunces", Georgia, serif'],
  [/\bsyne\b/i, '"Syne", Inter, sans-serif'],
  [/\boutfit\b/i, '"Outfit", Inter, sans-serif'],
  [/\bsora\b/i, '"Sora", Inter, sans-serif'],
  [/\bmanrope\b/i, '"Manrope", Inter, sans-serif'],
  [/\blora\b/i, '"Lora", Georgia, serif'],
  [/\bmerriweather\b/i, '"Merriweather", Georgia, serif'],
  [/\bsource\s+serif\b/i, '"Source Serif 4", Georgia, serif'],
  [/\bfira\s+code\b/i, '"Fira Code", ui-monospace, monospace'],
  [/\bsf\s+pro\b/i, '"SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif'],
  [/\bhelvetica\s+neue\b/i, '"Helvetica Neue", Helvetica, Arial, sans-serif'],
  [/\bgeorgia\b/i, 'Georgia, "Times New Roman", serif'],
];

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function rgbSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  if (max === 0) return 0;
  return (max - min) / max;
}

export function extractDesignTokensFromText(text: string): {
  readonly colors: ReadonlyArray<string>;
  readonly fontDisplay: string | null;
  readonly fontBody: string | null;
  readonly fontMono: string | null;
} {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const readCssVar = (name: string): string | null => {
    const match = new RegExp(`--${name}\\s*:\\s*([^;\\n}]+)`, "i").exec(stripped);
    if (!match?.[1]) return null;
    const cleaned = match[1].replace(/\s+/g, " ").trim();
    return cleaned.length > 0 ? cleaned : null;
  };

  const orderedColors: Array<string> = [];
  const pushColor = (candidate: string | null) => {
    if (!candidate) return;
    const hex = normalizeHexColor(candidate);
    if (hex && !orderedColors.includes(hex)) {
      orderedColors.push(hex);
    }
  };

  // Prefer semantic CSS custom properties first when present
  for (const key of [
    "bg",
    "background",
    "surface",
    "card",
    "fg",
    "foreground",
    "text",
    "accent",
    "primary",
  ]) {
    pushColor(readCssVar(key));
  }

  // Then scan all hex codes mentioned in the document by frequency
  const hexCounts = new Map<string, number>();
  for (const match of stripped.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = normalizeHexColor(match[0]);
    if (!hex) continue;
    hexCounts.set(hex, (hexCounts.get(hex) ?? 0) + 1);
  }
  for (const [hex] of [...hexCounts.entries()].toSorted((a, b) => b[1] - a[1])) {
    pushColor(hex);
    if (orderedColors.length >= 6) break;
  }

  let fontDisplay = readCssVar("font-display") ?? readCssVar("font-heading");
  let fontBody = readCssVar("font-body") ?? readCssVar("font-sans");
  let fontMono = readCssVar("font-mono") ?? readCssVar("font-code");

  if (!fontDisplay) {
    const familyMatch = /font-family\s*:\s*([^;\n}]+)/i.exec(stripped);
    if (familyMatch?.[1]) {
      fontDisplay = familyMatch[1].replace(/\s+/g, " ").trim();
    }
  }

  for (const [pattern, stack] of MENTIONED_FONT_PATTERNS) {
    if (!pattern.test(stripped)) continue;
    const isMono = /mono|code/i.test(stack);
    if (isMono) {
      if (!fontMono) fontMono = stack;
    } else if (!fontDisplay) {
      fontDisplay = stack;
    } else if (!fontBody && stack !== fontDisplay) {
      fontBody = stack;
    }
  }

  return {
    colors: orderedColors.slice(0, 4),
    fontDisplay,
    fontBody: fontBody ?? fontDisplay,
    fontMono,
  };
}

async function analyzeImageElement(src: string): Promise<{
  readonly colors: ReadonlyArray<string>;
  readonly thumbnailDataUrl: string | null;
}> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return { colors: [], thumbnailDataUrl: null };
  }
  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ colors: [], thumbnailDataUrl: null });
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const pixels = ctx.getImageData(0, 0, size, size).data;

        const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = pixels[i + 3] ?? 0;
          if (alpha < 140) continue;
          const r = pixels[i] ?? 0;
          const g = pixels[i + 1] ?? 0;
          const b = pixels[i + 2] ?? 0;
          const key = `${Math.round(r / 24)}:${Math.round(g / 24)}:${Math.round(b / 24)}`;
          const prev = buckets.get(key);
          if (prev) {
            prev.r += r;
            prev.g += g;
            prev.b += b;
            prev.count += 1;
          } else {
            buckets.set(key, { r, g, b, count: 1 });
          }
        }

        const palette = [...buckets.values()]
          .map((bucket) => {
            const r = bucket.r / bucket.count;
            const g = bucket.g / bucket.count;
            const b = bucket.b / bucket.count;
            return {
              r,
              g,
              b,
              hex: rgbToHex(r, g, b),
              count: bucket.count,
              lum: rgbLuminance(r, g, b),
              sat: rgbSaturation(r, g, b),
            };
          })
          .toSorted((a, b) => b.count - a.count);

        let thumbnailDataUrl: string | null = null;
        try {
          thumbnailDataUrl = canvas.toDataURL("image/png");
        } catch {
          thumbnailDataUrl = null;
        }

        if (palette.length === 0) {
          resolve({ colors: [], thumbnailDataUrl });
          return;
        }

        // Background: most frequent color
        const bg = palette[0]!;
        // Surface: second distinct color with close luminance to background
        const surface =
          palette.find(
            (c) =>
              c.hex !== bg.hex && Math.abs(c.lum - bg.lum) > 0.04 && Math.abs(c.lum - bg.lum) < 0.3,
          ) ??
          palette.find((c) => c.hex !== bg.hex) ??
          bg;
        // Ink: highest luminance contrast against background
        const ink = palette.toSorted(
          (a, b) => Math.abs(b.lum - bg.lum) - Math.abs(a.lum - bg.lum),
        )[0] ?? {
          hex: bg.lum > 0.5 ? "#111827" : "#f9fafb",
        };
        // Accent: most saturated distinct color (weighted by presence)
        const accent =
          palette
            .filter((c) => c.hex !== bg.hex && c.hex !== ink.hex)
            .toSorted(
              (a, b) => b.sat * Math.log2(b.count + 2) - a.sat * Math.log2(a.count + 2),
            )[0] ??
          palette[1] ??
          bg;

        resolve({ colors: [bg.hex, surface.hex, ink.hex, accent.hex], thumbnailDataUrl });
      } catch {
        resolve({ colors: [], thumbnailDataUrl: null });
      }
    };
    img.onerror = () => resolve({ colors: [], thumbnailDataUrl: null });
    img.src = src;
  });
}

function isLikelyTextFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  if (
    file.type === "application/json" ||
    file.type === "image/svg+xml" ||
    file.type === "application/xml" ||
    file.type === "application/javascript"
  ) {
    return true;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return KNOWN_TEXT_EXTENSIONS.has(ext);
}

function readFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export async function analyzeUploadedDesignFile(file: File): Promise<AnalyzedUploadedFile> {
  const id = `${file.name}:${file.size}:${file.lastModified}`;
  const isImage =
    file.type.startsWith("image/") || /\.(?:png|jpe?g|webp|gif|svg)$/i.test(file.name);
  const isSvg = file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");

  let textContent: string | null = null;
  let previewDataUrl: string | null = null;
  let extractedColors: ReadonlyArray<string> = [];
  let extractedFontDisplay: string | null = null;
  let extractedFontBody: string | null = null;
  let extractedFontMono: string | null = null;

  if (isLikelyTextFile(file) || isSvg) {
    try {
      // Slice first 64 KB so huge files never stall the renderer while still extracting tokens cleanly.
      const rawText = await file.slice(0, 64_000).text();
      textContent = rawText.slice(0, 16_000);
      const parsed = extractDesignTokensFromText(rawText);
      extractedColors = parsed.colors;
      extractedFontDisplay = parsed.fontDisplay;
      extractedFontBody = parsed.fontBody;
      extractedFontMono = parsed.fontMono;
    } catch {
      // ignore unreadable text
    }
  }

  if (isImage) {
    if (isSvg) {
      previewDataUrl = file.size <= 512_000 ? await readFileAsDataUrl(file) : null;
    } else if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const objectUrl = URL.createObjectURL(file);
      try {
        const analyzed = await analyzeImageElement(objectUrl);
        if (extractedColors.length < 3 && analyzed.colors.length > 0) {
          extractedColors = analyzed.colors;
        }
        previewDataUrl =
          file.size <= 1_000_000 ? await readFileAsDataUrl(file) : analyzed.thumbnailDataUrl;
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } else {
      previewDataUrl = file.size <= 1_000_000 ? await readFileAsDataUrl(file) : null;
      if (previewDataUrl && extractedColors.length < 3) {
        const analyzed = await analyzeImageElement(previewDataUrl);
        extractedColors = analyzed.colors;
      }
    }
  }

  return {
    id,
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    textContent,
    previewDataUrl,
    extractedColors,
    extractedFontDisplay,
    extractedFontBody,
    extractedFontMono,
  };
}

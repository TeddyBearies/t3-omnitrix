// @effect-diagnostics globalTimers:off globalFetch:off globalDate:off
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { OpenDesignSettings } from "../settings.ts";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import {
  computeManagedOpenDesignProjectId,
  fetchOpenDesignJson,
  reconnectOpenDesignDaemon,
  resolveOpenDesignDaemon,
} from "./daemon.ts";
import {
  buildOpenDesignArtifactUrl,
  buildOpenDesignStudioUrl,
  parseOpenDesignArtifactUrl,
  resolveOpenDesignArtifactFilePath,
} from "./previewArtifact.ts";
import { openDesignProjectTypeChoices } from "./projectTypes.ts";

export interface OpenDesignStudioPreviewItem {
  readonly id: string;
  readonly title: string;
  readonly filePath: string;
  readonly absolutePath: string | null;
  readonly previewUrl: string | null;
  readonly studioUrl: string | null;
  readonly kind: "html" | "image" | "video" | "audio" | "pdf" | "other";
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly updatedAt: string | null;
}

export interface OpenDesignStudioDesignSystemItem {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly summary: string | null;
  readonly swatches: ReadonlyArray<string>;
  readonly fontDisplay: string | null;
  readonly fontBody: string | null;
  readonly fontMono: string | null;
  readonly showcaseUrl: string;
}

interface ParsedTokensCssMetadata {
  readonly fontDisplay: string | null;
  readonly fontBody: string | null;
  readonly fontMono: string | null;
  readonly swatches: ReadonlyArray<string>;
  readonly tagline: string | null;
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
let cachedTokensDir: string | null = null;
let cachedTokensById: Map<string, ParsedTokensCssMetadata> | null = null;

export function parseDesignSystemTokensCss(rawCss: string): ParsedTokensCssMetadata {
  let tagline: string | null = null;
  const headerComment = /^\/\*([\s\S]*?)\*\//.exec(rawCss.trim());
  if (headerComment?.[1]) {
    const commentLines = headerComment[1]
      .split("\n")
      .map((line) => line.replace(/^\s*\*?\s?/, "").trim())
      .filter(
        (line) =>
          line.length >= 12 &&
          /[a-zA-Z]{3,}/.test(line) &&
          !/^design-systems\//i.test(line) &&
          !/^Structured token bindings for /i.test(line) &&
          !/^Generated /i.test(line) &&
          !/^Token /i.test(line),
      );
    if (commentLines.length > 0) {
      const joined = commentLines.slice(0, 2).join(" ").trim();
      tagline = joined.charAt(0).toUpperCase() + joined.slice(1);
    }
  }

  const stripped = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const readVar = (name: string): string | null => {
    const match = new RegExp(`--${name}\\s*:\\s*([^;]+);`, "i").exec(stripped);
    if (!match?.[1]) return null;
    const cleaned = match[1].replace(/\s+/g, " ").trim();
    return cleaned.length > 0 ? cleaned : null;
  };

  const rawSwatches = [readVar("bg"), readVar("surface"), readVar("fg"), readVar("accent")].filter(
    (value): value is string => value !== null && HEX_COLOR_RE.test(value),
  );

  return {
    fontDisplay: readVar("font-display"),
    fontBody: readVar("font-body"),
    fontMono: readVar("font-mono"),
    swatches: rawSwatches,
    tagline,
  };
}

function loadDesignSystemTokensById(
  designSystemsDir: string,
  userDataDir: string,
  forceRefresh = false,
): ReadonlyMap<string, ParsedTokensCssMetadata> {
  const cacheKey = `${designSystemsDir}\0${userDataDir}`;
  if (!forceRefresh && cachedTokensDir === cacheKey && cachedTokensById) {
    return cachedTokensById;
  }
  const map = new Map<string, ParsedTokensCssMetadata>();
  const scanDir = (rootDir: string, idPrefix: string) => {
    if (!rootDir || !NodeFS.existsSync(rootDir)) return;
    try {
      const entries = NodeFS.readdirSync(rootDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name.startsWith(".")) {
          continue;
        }
        const tokensPath = NodePath.join(rootDir, entry.name, "tokens.css");
        if (!NodeFS.existsSync(tokensPath)) continue;
        try {
          const css = NodeFS.readFileSync(tokensPath, "utf8");
          map.set(`${idPrefix}${entry.name}`, parseDesignSystemTokensCss(css));
        } catch {
          // ignore unreadable tokens.css
        }
      }
    } catch {
      // ignore directory scan errors
    }
  };
  scanDir(designSystemsDir, "");
  scanDir(NodePath.join(userDataDir, "design-systems"), "user:");
  cachedTokensDir = cacheKey;
  cachedTokensById = map;
  return map;
}

const RADIUS_PIXEL_MAP: Readonly<Record<"sharp" | "subtle" | "rounded" | "pill", string>> = {
  sharp: "2px",
  subtle: "6px",
  rounded: "12px",
  pill: "20px",
};

function normalizeHexColor(raw: string): string | null {
  const clean = raw.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return (
      "#" +
      clean
        .split("")
        .map((ch) => ch + ch)
        .join("")
        .toLowerCase()
    );
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  return null;
}

function isDarkHexColor(hex: string): boolean {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return false;
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
}

function resolveCreateDesignSystemTokens(input: OpenDesignCreateDesignSystemInput) {
  const validSwatches = (input.swatches ?? [])
    .map((hex) => normalizeHexColor(hex))
    .filter((hex): hex is string => hex !== null);
  const bg = validSwatches[0] ?? "#ffffff";
  const surface = validSwatches[1] ?? "#f5f5f7";
  const fg = validSwatches[2] ?? "#111827";
  const accent = validSwatches[3] ?? "#2563eb";
  const fontDisplay = input.fontDisplay?.trim() || "Inter, system-ui, -apple-system, sans-serif";
  const fontBody = input.fontBody?.trim() || fontDisplay;
  const fontMono =
    input.fontMono?.trim() || '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace';
  const radiusKey = input.radius ?? "rounded";
  const radiusPx = RADIUS_PIXEL_MAP[radiusKey];
  return { bg, surface, fg, accent, fontDisplay, fontBody, fontMono, radiusKey, radiusPx };
}

export function buildCustomDesignSystemMarkdown(input: OpenDesignCreateDesignSystemInput): string {
  const title = input.title.trim() || "Custom Design System";
  const category = input.category?.trim() || "Custom";
  const summary =
    input.summary?.trim() || "Custom design system crafted in T3 Code Design Systems Studio.";
  const { bg, surface, fg, accent, fontDisplay, fontBody, fontMono, radiusKey, radiusPx } =
    resolveCreateDesignSystemTokens(input);

  const fileSections = (input.files ?? [])
    .slice(0, 8)
    .map((file) => {
      const excerpt = file.textContent?.trim();
      if (!excerpt) {
        return `- **${file.name}** (${file.mimeType || "file"})`;
      }
      const trimmedExcerpt = excerpt.length > 3_500 ? `${excerpt.slice(0, 3_500)}\n...` : excerpt;
      return `### ${file.name}\n\n\`\`\`\n${trimmedExcerpt}\n\`\`\``;
    })
    .join("\n\n");

  const customBody = input.body?.trim();
  const sourceNotes = input.sourceNotes?.trim();

  return [
    `# ${title}`,
    "",
    `> Category: ${category}`,
    "> Surface: web",
    "",
    summary,
    "",
    "## 1. Visual Theme & Atmosphere",
    "",
    summary,
    ...(sourceNotes ? ["", `Remixed & authored notes: ${sourceNotes}`] : []),
    "",
    "## 2. Color",
    "",
    `- Background (\`--bg\`): ${bg}`,
    `- Surface (\`--surface\`): ${surface}`,
    `- Primary Text (\`--fg\`): ${fg}`,
    `- Brand Accent (\`--accent\`): ${accent}`,
    "",
    "## 3. Typography",
    "",
    `- Display (\`--font-display\`): ${fontDisplay}`,
    `- Body (\`--font-body\`): ${fontBody}`,
    `- Monospace (\`--font-mono\`): ${fontMono}`,
    "",
    "## 4. Spacing & Shape",
    "",
    `- Corner radius feel: **${radiusKey}** (\`--radius-md: ${radiusPx}\`)`,
    "- Maintain generous breathing room, crisp contrast between surface layers, and consistent 4px/8px spatial rhythm.",
    "",
    ...(customBody ? ["## 5. Author Notes & Guidelines", "", customBody, ""] : []),
    ...(fileSections ? ["## 6. Uploaded Reference Files", "", fileSections, ""] : []),
  ].join("\n");
}

function replaceCssCustomProperty(css: string, varName: string, value: string): string {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(--${escaped}\\s*:\\s*)([^;]+)(;)`, "gi");
  if (re.test(css)) {
    return css.replace(re, `$1${value}$3`);
  }
  return css;
}

function patchUserDesignSystemTokensCss(
  userDataDir: string,
  createdId: string,
  input: OpenDesignCreateDesignSystemInput,
): void {
  const slug = createdId.replace(/^user:/, "").trim();
  if (!slug || slug.includes("/") || slug.includes("..")) return;
  const dsDir = NodePath.join(userDataDir, "design-systems", slug);
  if (!NodeFS.existsSync(dsDir)) return;

  const { bg, surface, fg, accent, fontDisplay, fontBody, fontMono, radiusPx } =
    resolveCreateDesignSystemTokens(input);
  const summaryComment = (input.summary?.trim() || input.title.trim())
    .replaceAll("*/", "")
    .replace(/\s+/g, " ");
  const colorScheme = isDarkHexColor(bg) ? "dark" : "light";

  // 1. Write canonical tokens.css so T3's Design Systems Studio reads exact swatches & fonts
  try {
    const tokensCss = [
      `/* ${summaryComment} */`,
      ":root {",
      `  --bg: ${bg};`,
      `  --surface: ${surface};`,
      `  --fg: ${fg};`,
      `  --accent: ${accent};`,
      `  --font-display: ${fontDisplay};`,
      `  --font-body: ${fontBody};`,
      `  --font-mono: ${fontMono};`,
      `  --radius-md: ${radiusPx};`,
      "}",
      "",
    ].join("\n");
    NodeFS.writeFileSync(NodePath.join(dsDir, "tokens.css"), tokensCss, "utf8");
  } catch {
    // best-effort token file write
  }

  // 2. Patch Open Design's generated colors_and_type.css so daemon tokens stay in sync
  try {
    const colorsAndTypePath = NodePath.join(dsDir, "colors_and_type.css");
    if (NodeFS.existsSync(colorsAndTypePath)) {
      let css = NodeFS.readFileSync(colorsAndTypePath, "utf8");
      css = replaceCssCustomProperty(css, `${slug}-background`, bg);
      css = replaceCssCustomProperty(css, `${slug}-surface`, surface);
      css = replaceCssCustomProperty(css, `${slug}-foreground`, fg);
      css = replaceCssCustomProperty(css, `${slug}-accent`, accent);
      css = replaceCssCustomProperty(css, `${slug}-font-sans`, fontBody);
      css = replaceCssCustomProperty(css, `${slug}-font-mono`, fontMono);
      NodeFS.writeFileSync(colorsAndTypePath, css, "utf8");
    }
  } catch {
    // best-effort colors_and_type.css patch
  }

  // 3. Patch Open Design's generated index.html showcase so live iframe previews render exact colors/tone
  try {
    const indexPath = NodePath.join(dsDir, "index.html");
    if (NodeFS.existsSync(indexPath)) {
      let html = NodeFS.readFileSync(indexPath, "utf8");
      html = html.replace(/color-scheme:\s*(?:light|dark);/i, `color-scheme: ${colorScheme};`);
      html = replaceCssCustomProperty(html, "bg", bg);
      html = replaceCssCustomProperty(html, "surface", surface);
      html = replaceCssCustomProperty(html, "fg", fg);
      html = replaceCssCustomProperty(html, "accent", accent);
      NodeFS.writeFileSync(indexPath, html, "utf8");
    }
  } catch {
    // best-effort showcase HTML patch
  }
}

export interface OpenDesignCreateDesignSystemInput {
  readonly title: string;
  readonly category?: string | undefined;
  readonly summary?: string | undefined;
  readonly swatches?: ReadonlyArray<string> | undefined;
  readonly fontDisplay?: string | null | undefined;
  readonly fontBody?: string | null | undefined;
  readonly fontMono?: string | null | undefined;
  readonly radius?: "sharp" | "subtle" | "rounded" | "pill" | undefined;
  readonly sourceNotes?: string | undefined;
  readonly body?: string | undefined;
  readonly files?:
    | ReadonlyArray<{
        readonly name: string;
        readonly mimeType: string;
        readonly textContent?: string | null | undefined;
      }>
    | undefined;
}

export interface OpenDesignArtifactLintFinding {
  readonly severity: string;
  readonly id: string;
  readonly message: string;
  readonly fix: string | null;
  readonly snippet: string | null;
}

export interface OpenDesignArtifactLintResult {
  readonly checkedTitle: string | null;
  readonly agentMessage: string;
  readonly findings: ReadonlyArray<OpenDesignArtifactLintFinding>;
}

export interface OpenDesignLintTarget {
  readonly previewUrl?: string | null | undefined;
  readonly filePath?: string | null | undefined;
  readonly title?: string | null | undefined;
}

export interface OpenDesignCatalogItem {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly category: string;
}

export interface OpenDesignMemorySnapshot {
  readonly enabled: boolean;
  readonly index: string;
  readonly entryCount: number;
}

export interface OpenDesignCloudAccountSnapshot {
  readonly authenticated: boolean;
  readonly plan: string | null;
  readonly balanceUsd: string | null;
  readonly modelCount: number;
}

export interface OpenDesignExportTarget {
  readonly projectId?: string | null | undefined;
  readonly filePath: string;
  readonly absolutePath?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly format: "pdf" | "png" | "pptx" | "html";
  readonly deck?: boolean | undefined;
}

export interface OpenDesignExportResult {
  readonly ok: boolean;
  readonly format: string;
  readonly outputPath: string | null;
  readonly bytes: number;
  readonly error: string | null;
}

export interface OpenDesignHandoffTarget {
  readonly sourcePath: string;
  readonly targetCwd: string;
  readonly subdir?: string | undefined;
}

export interface OpenDesignHandoffResult {
  readonly ok: boolean;
  readonly outputPath: string | null;
  readonly copiedFiles: ReadonlyArray<string>;
  readonly error: string | null;
}

export interface OpenDesignMemoryUpdate {
  readonly index?: string | undefined;
  readonly enabled?: boolean | undefined;
}

export interface OpenDesignRepoTokenEntry {
  readonly name: string;
  readonly value: string;
}

export interface OpenDesignRepoTokensSnapshot {
  readonly workspaceName: string;
  readonly colors: ReadonlyArray<OpenDesignRepoTokenEntry>;
  readonly fonts: ReadonlyArray<string>;
  readonly radii: ReadonlyArray<OpenDesignRepoTokenEntry>;
  readonly stack: ReadonlyArray<string>;
  readonly sourceFiles: ReadonlyArray<string>;
}

export interface OpenDesignArtifactSpecColor {
  readonly value: string;
  readonly count: number;
  readonly varName: string | null;
}

export interface OpenDesignArtifactSpecSnapshot {
  readonly title: string | null;
  readonly colors: ReadonlyArray<OpenDesignArtifactSpecColor>;
  readonly fonts: ReadonlyArray<string>;
  readonly cssVariables: ReadonlyArray<OpenDesignRepoTokenEntry>;
  readonly sections: ReadonlyArray<string>;
  readonly tailwindThemeCss: string;
  readonly cssTokens: string;
}

export interface OpenDesignStudioSnapshot {
  readonly connected: boolean;
  readonly version: string | null;
  readonly daemonUrl: string | null;
  readonly webUrl: string | null;
  readonly error: string | null;
  readonly createdDesignSystemId: string | null;
  readonly lintResult: OpenDesignArtifactLintResult | null;
  readonly previews: ReadonlyArray<OpenDesignStudioPreviewItem>;
  readonly designSystems: ReadonlyArray<OpenDesignStudioDesignSystemItem>;
  readonly skills?: ReadonlyArray<OpenDesignCatalogItem> | undefined;
  readonly templates?: ReadonlyArray<OpenDesignCatalogItem> | undefined;
  readonly memory?: OpenDesignMemorySnapshot | null | undefined;
  readonly cloudAccount?: OpenDesignCloudAccountSnapshot | null | undefined;
  readonly exportResult?: OpenDesignExportResult | null | undefined;
  readonly handoffResult?: OpenDesignHandoffResult | null | undefined;
  readonly repoTokens?: OpenDesignRepoTokensSnapshot | null | undefined;
  readonly artifactSpec?: OpenDesignArtifactSpecSnapshot | null | undefined;
}

const PREVIEW_FILE_RE =
  /\.(?:html?|png|jpe?g|webp|gif|svg|pdf|avif|mp4|m4v|mov|webm|ogv|mp3|wav|m4a|ogg|oga|flac|aac|opus|aiff|weba)$/i;
const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".cache",
  ".turbo",
  "coverage",
  "__pycache__",
  ".venv",
]);

export function normalizeIsoTimestamp(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1_000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function classifyPreviewKind(
  filePath: string,
): "html" | "image" | "video" | "audio" | "pdf" | "other" {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".pdf")) return "pdf";
  // Motion-design artifacts ship as video or audio; both preview inline.
  return mediaKindFromPath(lower) ?? "other";
}

function scanWorkspacePreviewFiles(
  rootDir: string,
  maxFiles = 24,
): Array<{
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly mtimeMs: number;
}> {
  const results: Array<{
    readonly relativePath: string;
    readonly absolutePath: string;
    readonly mtimeMs: number;
  }> = [];
  if (!rootDir || !NodeFS.existsSync(rootDir)) return results;

  const visit = (dir: string, depth: number) => {
    if (depth > 2 || results.length >= maxFiles * 2) return;
    let entries: NodeFS.Dirent[];
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          visit(fullPath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile() || !PREVIEW_FILE_RE.test(entry.name)) continue;
      try {
        const stat = NodeFS.statSync(fullPath);
        results.push({
          relativePath: NodePath.relative(rootDir, fullPath).replaceAll(NodePath.sep, "/"),
          absolutePath: fullPath,
          mtimeMs: stat.mtimeMs,
        });
      } catch {
        // skip unreadable files
      }
    }
  };

  visit(rootDir, 0);
  return results.toSorted((a, b) => b.mtimeMs - a.mtimeMs).slice(0, maxFiles);
}

interface DaemonProjectRecord {
  readonly id?: string;
  readonly name?: string;
  readonly title?: string;
  readonly dir?: string;
  readonly resolvedDir?: string;
  readonly updatedAt?: unknown;
}

interface DaemonProjectDetailResponse {
  readonly project?: DaemonProjectRecord;
  readonly resolvedDir?: string;
}

interface DaemonDesignSystemRecord {
  readonly id?: string;
  readonly title?: string;
  readonly name?: string;
  readonly category?: string;
  readonly summary?: string;
  readonly swatches?: ReadonlyArray<unknown>;
}

async function discoverManagedProjectsForCwd(
  daemonUrl: string,
  dataDir: string,
  normalizedCwd: string,
): Promise<ReadonlyArray<DaemonProjectRecord>> {
  let realCwd = normalizedCwd;
  try {
    realCwd = await NodeFS.promises.realpath(normalizedCwd);
  } catch {
    // keep normalized path
  }
  const candidateIds = [
    computeManagedOpenDesignProjectId(realCwd),
    ...openDesignProjectTypeChoices
      .filter((choice) => choice.id !== "auto")
      .map((choice) => computeManagedOpenDesignProjectId(realCwd, choice.id)),
  ];
  const details = await Promise.all(
    candidateIds.map((id) =>
      fetchOpenDesignJson<DaemonProjectDetailResponse>(
        daemonUrl,
        `/api/projects/${encodeURIComponent(id)}`,
        { timeoutMs: 2_500 },
      )
        .then((detail) => ({ id, detail }))
        .catch(() => ({ id, detail: null })),
    ),
  );
  const found: Array<DaemonProjectRecord> = [];
  const seen = new Set<string>();
  for (const { id, detail } of details) {
    if (detail?.project?.id) {
      seen.add(detail.project.id);
      found.push({
        ...detail.project,
        ...(detail.resolvedDir ? { resolvedDir: detail.resolvedDir } : {}),
      });
      continue;
    }
    if (seen.has(id)) continue;
    const localProjectDir = NodePath.join(dataDir, "projects", id);
    try {
      const stat = NodeFS.statSync(localProjectDir);
      if (stat.isDirectory()) {
        seen.add(id);
        found.push({
          id,
          name: NodePath.basename(realCwd) || id,
          resolvedDir: localProjectDir,
          updatedAt: stat.mtimeMs,
        });
      }
    } catch {
      // project directory does not exist on disk
    }
  }
  return found;
}

function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

async function readHtmlForLint(
  target: OpenDesignLintTarget,
  dataDir: string,
): Promise<string | null> {
  const filePath = target.filePath?.trim();
  if (filePath && NodePath.isAbsolute(filePath) && /\.(?:html?|svg)$/i.test(filePath)) {
    try {
      const stat = NodeFS.statSync(filePath);
      if (stat.isFile() && stat.size > 0 && stat.size <= 2 * 1024 * 1024) {
        return NodeFS.readFileSync(filePath, "utf8");
      }
    } catch {
      // fall through to previewUrl
    }
  }

  const previewUrl = target.previewUrl?.trim();
  if (previewUrl) {
    const parsedArtifact = parseOpenDesignArtifactUrl(previewUrl);
    if (parsedArtifact) {
      const resolved = resolveOpenDesignArtifactFilePath(
        dataDir,
        parsedArtifact.projectId,
        parsedArtifact.file,
      );
      if (resolved && /\.(?:html?|svg)$/i.test(resolved)) {
        try {
          const stat = NodeFS.statSync(resolved);
          if (stat.isFile() && stat.size > 0 && stat.size <= 2 * 1024 * 1024) {
            return NodeFS.readFileSync(resolved, "utf8");
          }
        } catch {
          // fall through
        }
      }
    }
  }

  if (previewUrl && isLoopbackHttpUrl(previewUrl)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        const res = await fetch(previewUrl, { signal: controller.signal });
        if (res.ok) {
          const text = await res.text();
          if (text.trim().length > 0 && text.length <= 2 * 1024 * 1024) {
            return text;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return null;
    }
  }
  return null;
}

function sanitizeExportFileStem(raw: string): string {
  const cleaned = raw
    .replace(/\.[a-z0-9]{1,6}$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "open-design-export";
}

function resolveProjectAndFileFromTarget(target: OpenDesignExportTarget): {
  readonly projectId: string | null;
  readonly fileName: string;
} {
  if (target.projectId?.trim()) {
    return { projectId: target.projectId.trim(), fileName: target.filePath };
  }
  const abs = target.absolutePath?.replaceAll("\\", "/") ?? "";
  const match = /\/data\/projects\/([^/]+)\/(.+)$/.exec(abs);
  if (match?.[1] && match[2]) {
    return { projectId: match[1], fileName: match[2] };
  }
  return { projectId: null, fileName: target.filePath };
}

async function runDirectDaemonExport(
  daemonUrl: string,
  target: OpenDesignExportTarget,
  cwd: string | null | undefined,
): Promise<OpenDesignExportResult> {
  const { projectId, fileName } = resolveProjectAndFileFromTarget(target);
  if (!projectId) {
    return {
      ok: false,
      format: target.format,
      outputPath: null,
      bytes: 0,
      error: "Could not resolve Open Design project ID for this artifact.",
    };
  }
  const daemonFormat = target.format === "png" ? "image" : target.format;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const response = await fetch(
      `${daemonUrl}/api/projects/${encodeURIComponent(projectId)}/export`,
      {
        method: "POST",
        headers: {
          Origin: daemonUrl,
          "x-od-client": "desktop",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fileName,
          format: daemonFormat,
          ...(target.title ? { title: target.title } : {}),
          ...(target.format === "png" ? { imageFormat: "png" } : {}),
          ...(target.deck !== undefined ? { deck: target.deck } : {}),
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return {
        ok: false,
        format: target.format,
        outputPath: null,
        bytes: 0,
        error: text.trim() || `Export failed (${response.status})`,
      };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const baseDir =
      cwd?.trim() && NodeFS.existsSync(cwd.trim())
        ? NodePath.join(cwd.trim(), "open-design-exports")
        : NodePath.join(NodePath.dirname(target.absolutePath ?? "/tmp/export"), "exports");
    NodeFS.mkdirSync(baseDir, { recursive: true });
    const stem = sanitizeExportFileStem(target.title || NodePath.basename(fileName));
    const outputPath = NodePath.join(baseDir, `${stem}.${target.format}`);
    NodeFS.writeFileSync(outputPath, bytes);
    return {
      ok: true,
      format: target.format,
      outputPath,
      bytes: bytes.byteLength,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      format: target.format,
      outputPath: null,
      bytes: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function handoffArtifactToWorkspace(
  target: OpenDesignHandoffTarget,
): OpenDesignHandoffResult {
  const sourcePath = NodePath.resolve(target.sourcePath);
  const targetCwd = NodePath.resolve(target.targetCwd);
  if (!NodeFS.existsSync(sourcePath)) {
    return {
      ok: false,
      outputPath: null,
      copiedFiles: [],
      error: `Source artifact not found: ${sourcePath}`,
    };
  }
  if (!NodeFS.existsSync(targetCwd)) {
    return {
      ok: false,
      outputPath: null,
      copiedFiles: [],
      error: `Target workspace directory not found: ${targetCwd}`,
    };
  }
  const safeSubdir = (target.subdir?.trim() || "design-handoff").replace(/^[/\\]+/, "");
  const destDir = NodePath.resolve(targetCwd, safeSubdir);
  const relDest = NodePath.relative(targetCwd, destDir);
  if (relDest.startsWith("..") || NodePath.isAbsolute(relDest)) {
    return {
      ok: false,
      outputPath: null,
      copiedFiles: [],
      error: "Handoff subdirectory must stay inside the workspace.",
    };
  }
  try {
    NodeFS.mkdirSync(destDir, { recursive: true });
    const baseName = NodePath.basename(sourcePath);
    const destPath = NodePath.join(destDir, baseName);
    NodeFS.copyFileSync(sourcePath, destPath);
    const copiedFiles = [destPath];

    // Copy companion local CSS/SVG/image assets sitting alongside an HTML artifact when inside a managed project folder.
    if (
      /\.html?$/i.test(baseName) &&
      sourcePath.replaceAll("\\", "/").includes("/data/projects/")
    ) {
      const sourceDir = NodePath.dirname(sourcePath);
      const entries = NodeFS.readdirSync(sourceDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name === baseName) continue;
        if (!/\.(?:css|js|svg|png|jpe?g|webp|gif|woff2?)$/i.test(entry.name)) continue;
        const siblingDest = NodePath.join(destDir, entry.name);
        NodeFS.copyFileSync(NodePath.join(sourceDir, entry.name), siblingDest);
        copiedFiles.push(siblingDest);
      }
    }
    return { ok: true, outputPath: destPath, copiedFiles, error: null };
  } catch (error) {
    return {
      ok: false,
      outputPath: null,
      copiedFiles: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function fetchOpenDesignCatalogData(daemonUrl: string): Promise<{
  readonly skills: ReadonlyArray<OpenDesignCatalogItem>;
  readonly templates: ReadonlyArray<OpenDesignCatalogItem>;
  readonly memory: OpenDesignMemorySnapshot | null;
  readonly cloudAccount: OpenDesignCloudAccountSnapshot | null;
}> {
  const [skillsRes, templatesRes, memoryRes, agentsRes, amrModelsRes] = await Promise.all([
    fetchOpenDesignJson<{
      readonly skills?: ReadonlyArray<{
        readonly id?: string;
        readonly name?: string;
        readonly description?: string;
        readonly category?: string;
      }>;
    }>(daemonUrl, "/api/skills", { timeoutMs: 8_000 }).catch(() => null),
    fetchOpenDesignJson<{
      readonly designTemplates?: ReadonlyArray<{
        readonly id?: string;
        readonly name?: string;
        readonly description?: string;
        readonly category?: string;
      }>;
    }>(daemonUrl, "/api/design-templates", { timeoutMs: 8_000 }).catch(() => null),
    fetchOpenDesignJson<{
      readonly enabled?: boolean;
      readonly index?: string;
      readonly entries?: ReadonlyArray<unknown>;
    }>(daemonUrl, "/api/memory", { timeoutMs: 6_000 }).catch(() => null),
    fetchOpenDesignJson<{
      readonly agents?: ReadonlyArray<{
        readonly id?: string;
        readonly available?: boolean;
        readonly authStatus?: string;
        readonly plan?: string;
        readonly balanceUsd?: string;
        readonly models?: ReadonlyArray<unknown>;
      }>;
    }>(daemonUrl, "/api/agents", { timeoutMs: 12_000 }).catch(() => null),
    fetchOpenDesignJson<{
      readonly models?: ReadonlyArray<unknown>;
    }>(daemonUrl, "/api/amr/models", { timeoutMs: 6_000 }).catch(() => null),
  ]);

  const mapCatalogItems = (
    raw:
      | ReadonlyArray<{
          readonly id?: string;
          readonly name?: string;
          readonly description?: string;
          readonly category?: string;
        }>
      | undefined,
  ): Array<OpenDesignCatalogItem> =>
    (raw ?? [])
      .flatMap((item) => {
        const id = item.id?.trim();
        if (!id) return [];
        return [
          {
            id,
            name: item.name?.trim() || id,
            description: item.description?.trim() || null,
            category: item.category?.trim() || "General",
          },
        ];
      })
      .toSorted((a, b) => a.name.localeCompare(b.name));

  const amr = (agentsRes?.agents ?? []).find((agent) => agent.id === "amr");
  const amrModelCount =
    Array.isArray(amr?.models) && amr.models.length > 0
      ? amr.models.length
      : Array.isArray(amrModelsRes?.models)
        ? amrModelsRes.models.length
        : 0;
  const cloudAccount: OpenDesignCloudAccountSnapshot | null = amr
    ? {
        authenticated: amr.available !== false && amr.authStatus !== "missing",
        plan: amr.plan?.trim() || null,
        balanceUsd: amr.balanceUsd?.trim() || null,
        modelCount: amrModelCount,
      }
    : null;

  const memory: OpenDesignMemorySnapshot | null = memoryRes
    ? {
        enabled: memoryRes.enabled !== false,
        index: typeof memoryRes.index === "string" ? memoryRes.index : "",
        entryCount: Array.isArray(memoryRes.entries) ? memoryRes.entries.length : 0,
      }
    : null;

  return {
    skills: mapCatalogItems(skillsRes?.skills),
    templates: mapCatalogItems(templatesRes?.designTemplates),
    memory,
    cloudAccount,
  };
}

const REPO_TOKEN_CSS_CANDIDATES = [
  "src/index.css",
  "src/globals.css",
  "src/app/globals.css",
  "app/globals.css",
  "styles/globals.css",
  "styles/tokens.css",
  "src/styles/tokens.css",
  "src/styles/globals.css",
  "apps/web/src/index.css",
  "apps/web/src/styles/tokens.css",
] as const;

function normalizeColorToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^(?:rgb|rgba|hsl|hsla|oklch|oklab)\([^)]+\)$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function extractFontsFromCssText(css: string): Array<string> {
  const fonts: Array<string> = [];
  const seen = new Set<string>();
  const generic = new Set([
    "system-ui",
    "-apple-system",
    "blinkmacsystemfont",
    "sans-serif",
    "serif",
    "monospace",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "inherit",
  ]);
  const pushFont = (raw: string) => {
    for (const part of raw.split(",")) {
      const cleaned = part
        .trim()
        .replace(/^['"]+|['"]+$/g, "")
        .trim();
      const lower = cleaned.toLowerCase();
      if (!cleaned || cleaned.startsWith("var(") || generic.has(lower) || seen.has(lower)) continue;
      seen.add(lower);
      fonts.push(cleaned);
    }
  };
  for (const match of css.matchAll(/--font(?:-[a-z0-9-]+)?\s*:\s*([^;}\n]+)[;}]/gi)) {
    if (match[1]) pushFont(match[1]);
  }
  for (const match of css.matchAll(/font-family\s*:\s*([^;}\n]+)[;}]/gi)) {
    if (match[1]) pushFont(match[1]);
  }
  for (const match of css.matchAll(/fonts\.googleapis\.com\/css2?\?[^"'()\s]+/gi)) {
    const query = match[0];
    for (const fam of query.matchAll(/family=([^:&"'()]+)/gi)) {
      if (fam[1]) pushFont(decodeURIComponent(fam[1]).replaceAll("+", " "));
    }
  }
  return fonts.slice(0, 8);
}

export function scanWorkspaceDesignTokens(rawCwd: string): OpenDesignRepoTokensSnapshot {
  const cwd = NodePath.resolve(rawCwd);
  const workspaceName = NodePath.basename(cwd) || "workspace";
  const colors: Array<OpenDesignRepoTokenEntry> = [];
  const radii: Array<OpenDesignRepoTokenEntry> = [];
  const fonts: Array<string> = [];
  const stack: Array<string> = [];
  const sourceFiles: Array<string> = [];
  const seenColors = new Set<string>();
  const seenRadii = new Set<string>();
  const seenFonts = new Set<string>();

  const pushColor = (name: string, value: string) => {
    const normalized = normalizeColorToken(value);
    if (!normalized) return;
    const key = `${name.toLowerCase()}:${normalized}`;
    if (seenColors.has(key) || colors.length >= 24) return;
    seenColors.add(key);
    colors.push({ name, value: normalized });
  };

  const pkgCandidates = ["package.json", "apps/web/package.json"];
  const allDeps = new Set<string>();
  for (const rel of pkgCandidates) {
    const full = NodePath.join(cwd, rel);
    if (!NodeFS.existsSync(full)) continue;
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(full, "utf8")) as {
        readonly dependencies?: Record<string, string>;
        readonly devDependencies?: Record<string, string>;
      };
      for (const name of [
        ...Object.keys(parsed.dependencies ?? {}),
        ...Object.keys(parsed.devDependencies ?? {}),
      ]) {
        allDeps.add(name);
      }
      sourceFiles.push(rel);
    } catch {
      // ignore malformed package.json
    }
  }

  const stackDetectors: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    ["Next.js", ["next"]],
    ["React", ["react"]],
    ["Vue", ["vue"]],
    ["Svelte", ["svelte"]],
    ["Tailwind CSS", ["tailwindcss", "@tailwindcss/vite", "@tailwindcss/postcss"]],
    ["Base UI", ["@base-ui/react", "@base-ui-components/react"]],
    ["Radix UI", ["@radix-ui/react-dialog", "@radix-ui/react-popover", "@radix-ui/themes"]],
    ["Framer Motion", ["framer-motion", "motion"]],
    ["Lucide Icons", ["lucide-react"]],
    ["Vite", ["vite", "vite-plus"]],
  ];
  for (const [label, deps] of stackDetectors) {
    if (deps.some((dep) => allDeps.has(dep))) {
      stack.push(label);
    }
  }
  if (
    NodeFS.existsSync(NodePath.join(cwd, "components.json")) ||
    NodeFS.existsSync(NodePath.join(cwd, "apps/web/components.json"))
  ) {
    stack.push("shadcn/ui");
  }

  for (const rel of REPO_TOKEN_CSS_CANDIDATES) {
    const full = NodePath.join(cwd, rel);
    if (!NodeFS.existsSync(full)) continue;
    let css = "";
    try {
      css = NodeFS.readFileSync(full, "utf8").slice(0, 120_000);
    } catch {
      continue;
    }
    sourceFiles.push(rel);
    for (const match of css.matchAll(/--([a-z0-9-]+)\s*:\s*([^;}\n]+)[;}]/gi)) {
      const name = match[1]?.trim();
      const value = match[2]?.trim();
      if (!name || !value) continue;
      if (/radius/i.test(name) && !seenRadii.has(name) && radii.length < 8) {
        seenRadii.add(name);
        radii.push({ name: `--${name}`, value });
        continue;
      }
      if (normalizeColorToken(value)) {
        pushColor(`--${name}`, value);
      }
    }
    for (const font of extractFontsFromCssText(css)) {
      const lower = font.toLowerCase();
      if (!seenFonts.has(lower) && fonts.length < 8) {
        seenFonts.add(lower);
        fonts.push(font);
      }
    }
  }

  return {
    workspaceName,
    colors,
    fonts,
    radii,
    stack,
    sourceFiles: [...new Set(sourceFiles)],
  };
}

export function extractArtifactDesignSpec(
  html: string,
  title: string | null,
): OpenDesignArtifactSpecSnapshot {
  const cssVariables: Array<OpenDesignRepoTokenEntry> = [];
  const seenVarNames = new Set<string>();
  const colorVarByValue = new Map<string, string>();
  const colorCounts = new Map<string, number>();

  for (const match of html.matchAll(/--([a-z0-9-]+)\s*:\s*([^;}\n]+)[;}]/gi)) {
    const rawName = match[1]?.trim();
    const rawVal = match[2]?.trim();
    if (!rawName || !rawVal) continue;
    const varName = `--${rawName}`;
    if (!seenVarNames.has(varName) && cssVariables.length < 40) {
      seenVarNames.add(varName);
      cssVariables.push({ name: varName, value: rawVal });
    }
    const normColor = normalizeColorToken(rawVal);
    if (normColor && !colorVarByValue.has(normColor)) {
      colorVarByValue.set(normColor, varName);
    }
  }

  for (const match of html.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const raw = match[0].toLowerCase();
    const normalized =
      raw.length === 4 ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}` : raw;
    colorCounts.set(normalized, (colorCounts.get(normalized) ?? 0) + 1);
  }
  for (const [val] of colorVarByValue) {
    if (!colorCounts.has(val)) {
      colorCounts.set(val, 1);
    }
  }

  const colors: Array<OpenDesignArtifactSpecColor> = [...colorCounts.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 18)
    .map(([value, count]) => ({
      value,
      count,
      varName: colorVarByValue.get(value) ?? null,
    }));

  const fonts = extractFontsFromCssText(html);

  const sections: Array<string> = [];
  const seenSections = new Set<string>();
  for (const match of html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)) {
    const text = (match[1] ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text || text.length > 80 || seenSections.has(text)) continue;
    seenSections.add(text);
    sections.push(text);
    if (sections.length >= 10) break;
  }

  const themeLines = [
    "@theme {",
    ...colors.slice(0, 10).map((color, idx) => {
      const tokenName = color.varName
        ? color.varName.replace(/^--/, "")
        : `design-color-${idx + 1}`;
      return `  --color-${tokenName.replace(/^color-/, "")}: ${color.value};`;
    }),
    ...(fonts[0] ? [`  --font-display: "${fonts[0]}", sans-serif;`] : []),
    ...(fonts[1] ? [`  --font-body: "${fonts[1]}", sans-serif;`] : []),
    "}",
  ];

  const cssTokenLines = [
    ":root {",
    ...(cssVariables.length > 0
      ? cssVariables.slice(0, 20).map((entry) => `  ${entry.name}: ${entry.value};`)
      : colors.slice(0, 10).map((color, idx) => `  --color-${idx + 1}: ${color.value};`)),
    "}",
  ];

  return {
    title,
    colors,
    fonts,
    cssVariables,
    sections,
    tailwindThemeCss: themeLines.join("\n"),
    cssTokens: cssTokenLines.join("\n"),
  };
}

export async function inspectOpenDesignStudio(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
  input?: {
    readonly action?:
      | "inspect"
      | "reconnect"
      | "prewarm"
      | "create"
      | "lint"
      | "catalog"
      | "saveMemory"
      | "export"
      | "handoff"
      | "scanRepoTokens"
      | "inspectSpec";
    readonly cwd?: string | null;
    readonly create?: OpenDesignCreateDesignSystemInput;
    readonly lintTarget?: OpenDesignLintTarget;
    readonly specTarget?: OpenDesignLintTarget;
    readonly memoryUpdate?: OpenDesignMemoryUpdate;
    readonly exportTarget?: OpenDesignExportTarget;
    readonly handoffTarget?: OpenDesignHandoffTarget;
  },
): Promise<OpenDesignStudioSnapshot> {
  const action = input?.action ?? "inspect";

  if (action === "scanRepoTokens") {
    const cwd = input?.cwd?.trim();
    if (!cwd || !NodeFS.existsSync(cwd)) {
      return {
        connected: true,
        version: null,
        daemonUrl: null,
        webUrl: null,
        error: "No active workspace folder found to scan for design tokens.",
        createdDesignSystemId: null,
        lintResult: null,
        previews: [],
        designSystems: [],
        repoTokens: null,
      };
    }
    return {
      connected: true,
      version: null,
      daemonUrl: null,
      webUrl: null,
      error: null,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
      repoTokens: scanWorkspaceDesignTokens(cwd),
    };
  }

  if (action === "handoff" && input?.handoffTarget) {
    const handoffResult = handoffArtifactToWorkspace(input.handoffTarget);
    return {
      connected: true,
      version: null,
      daemonUrl: null,
      webUrl: null,
      error: handoffResult.ok ? null : handoffResult.error,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
      handoffResult,
    };
  }

  const endpoints =
    action === "reconnect"
      ? await reconnectOpenDesignDaemon(settings, env)
      : await resolveOpenDesignDaemon(settings, env, { autoStart: true });

  if (!endpoints) {
    return {
      connected: false,
      version: null,
      daemonUrl: null,
      webUrl: null,
      error: "Open Design daemon could not be reached. Click Reconnect to start it headlessly.",
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
    };
  }

  const daemonUrl = endpoints.daemonUrl.replace(/\/+$/, "");

  if (action === "inspectSpec") {
    const target = input?.specTarget;
    const html = target ? await readHtmlForLint(target, endpoints.paths.dataDir) : null;
    if (!html) {
      return {
        connected: true,
        version: endpoints.version,
        daemonUrl,
        webUrl: endpoints.webUrl,
        error: "Could not read HTML content from this artifact to extract design tokens.",
        createdDesignSystemId: null,
        lintResult: null,
        previews: [],
        designSystems: [],
        artifactSpec: null,
      };
    }
    return {
      connected: true,
      version: endpoints.version,
      daemonUrl,
      webUrl: endpoints.webUrl,
      error: null,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
      artifactSpec: extractArtifactDesignSpec(html, target?.title?.trim() || null),
    };
  }

  if (action === "prewarm") {
    return {
      connected: true,
      version: endpoints.version,
      daemonUrl,
      webUrl: endpoints.webUrl,
      error: null,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
    };
  }

  if (action === "catalog") {
    const catalog = await fetchOpenDesignCatalogData(daemonUrl);
    return {
      connected: true,
      version: endpoints.version,
      daemonUrl,
      webUrl: endpoints.webUrl,
      error: null,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
      skills: catalog.skills,
      templates: catalog.templates,
      memory: catalog.memory,
      cloudAccount: catalog.cloudAccount,
    };
  }

  if (action === "saveMemory" && input?.memoryUpdate) {
    if (typeof input.memoryUpdate.enabled === "boolean") {
      await fetchOpenDesignJson(daemonUrl, "/api/memory/config", {
        method: "PATCH",
        body: JSON.stringify({ enabled: input.memoryUpdate.enabled }),
        timeoutMs: 6_000,
      });
    }
    if (typeof input.memoryUpdate.index === "string") {
      await fetchOpenDesignJson(daemonUrl, "/api/memory/index", {
        method: "PUT",
        body: JSON.stringify({ index: input.memoryUpdate.index }),
        timeoutMs: 6_000,
      });
    }
    const catalog = await fetchOpenDesignCatalogData(daemonUrl);
    return {
      connected: true,
      version: endpoints.version,
      daemonUrl,
      webUrl: endpoints.webUrl,
      error: null,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
      memory: catalog.memory,
      cloudAccount: catalog.cloudAccount,
    };
  }

  if (action === "export" && input?.exportTarget) {
    const exportResult = await runDirectDaemonExport(daemonUrl, input.exportTarget, input.cwd);
    return {
      connected: true,
      version: endpoints.version,
      daemonUrl,
      webUrl: endpoints.webUrl,
      error: exportResult.ok ? null : exportResult.error,
      createdDesignSystemId: null,
      lintResult: null,
      previews: [],
      designSystems: [],
      exportResult,
    };
  }

  if (action === "lint") {
    const target = input?.lintTarget;
    const html = target ? await readHtmlForLint(target, endpoints.paths.dataDir) : null;
    if (!html) {
      return {
        connected: true,
        version: endpoints.version,
        daemonUrl,
        webUrl: endpoints.webUrl,
        error: "Could not read HTML content from this artifact to run the visual linter.",
        createdDesignSystemId: null,
        lintResult: null,
        previews: [],
        designSystems: [],
      };
    }
    const lintRes = await fetchOpenDesignJson<{
      readonly findings?: ReadonlyArray<{
        readonly severity?: string;
        readonly id?: string;
        readonly message?: string;
        readonly fix?: string;
        readonly snippet?: string;
      }>;
      readonly agentMessage?: string;
    }>(daemonUrl, "/api/artifacts/lint", {
      method: "POST",
      body: JSON.stringify({ html }),
      timeoutMs: 8_000,
    });
    const findings: Array<OpenDesignArtifactLintFinding> = (lintRes.findings ?? []).map((item) => ({
      severity: item.severity?.trim() || "P1",
      id: item.id?.trim() || "visual-hygiene",
      message: item.message?.trim() || "Visual hygiene issue detected.",
      fix: item.fix?.trim() || null,
      snippet: item.snippet?.trim() || null,
    }));
    return {
      connected: true,
      version: endpoints.version,
      daemonUrl,
      webUrl: endpoints.webUrl,
      error: null,
      createdDesignSystemId: null,
      lintResult: {
        checkedTitle: target?.title?.trim() || null,
        agentMessage: lintRes.agentMessage?.trim() || "",
        findings,
      },
      previews: [],
      designSystems: [],
    };
  }

  let createdDesignSystemId: string | null = null;
  if (action === "create" && input?.create) {
    const createSpec = input.create;
    const body = buildCustomDesignSystemMarkdown(createSpec);
    const created = await fetchOpenDesignJson<{
      readonly id?: string;
      readonly designSystem?: { readonly id?: string };
    }>(daemonUrl, "/api/design-systems", {
      method: "POST",
      body: JSON.stringify({
        title: createSpec.title.trim(),
        category: createSpec.category?.trim() || "Custom",
        summary: createSpec.summary?.trim() || undefined,
        sourceNotes: createSpec.sourceNotes?.trim() || undefined,
        surface: "web",
        status: "published",
        body,
      }),
      timeoutMs: 12_000,
    });
    createdDesignSystemId = created.designSystem?.id?.trim() || created.id?.trim() || null;
    if (createdDesignSystemId) {
      patchUserDesignSystemTokensCss(endpoints.paths.dataDir, createdDesignSystemId, createSpec);
    }
  }

  const normalizedCwd = input?.cwd?.trim() ? NodePath.resolve(input.cwd.trim()) : null;

  const [dsRes, projectsRes, managedProjects] = await Promise.all([
    fetchOpenDesignJson<{ readonly designSystems?: ReadonlyArray<DaemonDesignSystemRecord> }>(
      daemonUrl,
      "/api/design-systems",
      { timeoutMs: 6_000 },
    ).catch(() => null),
    fetchOpenDesignJson<{ readonly projects?: ReadonlyArray<DaemonProjectRecord> }>(
      daemonUrl,
      "/api/projects",
      { timeoutMs: 6_000 },
    ).catch(() => null),
    normalizedCwd
      ? discoverManagedProjectsForCwd(daemonUrl, endpoints.paths.dataDir, normalizedCwd)
      : Promise.resolve([]),
  ]);

  const bundledTokensById = loadDesignSystemTokensById(
    endpoints.paths.designSystemsDir,
    endpoints.paths.dataDir,
    createdDesignSystemId !== null,
  );
  const designSystems: Array<OpenDesignStudioDesignSystemItem> = [];
  for (const ds of dsRes?.designSystems ?? []) {
    const id = ds.id?.trim();
    const title = (ds.title ?? ds.name ?? id)?.trim();
    if (!id || !title) continue;
    const tokenMeta = bundledTokensById.get(id);
    const daemonSwatches = Array.isArray(ds.swatches)
      ? ds.swatches
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .slice(0, 6)
      : [];
    const swatches =
      tokenMeta && tokenMeta.swatches.length >= 3 ? tokenMeta.swatches : daemonSwatches;
    const rawSummary = ds.summary?.trim() || null;
    const isBoilerplate =
      rawSummary !== null &&
      /^Bundled OpenDesign package for .+ derived from curated/i.test(rawSummary);
    const summary = isBoilerplate
      ? (tokenMeta?.tagline ?? null)
      : (rawSummary ?? tokenMeta?.tagline ?? null);

    designSystems.push({
      id,
      title,
      category: ds.category?.trim() || "General",
      summary,
      swatches,
      fontDisplay: tokenMeta?.fontDisplay ?? null,
      fontBody: tokenMeta?.fontBody ?? null,
      fontMono: tokenMeta?.fontMono ?? null,
      showcaseUrl: `${daemonUrl}/api/design-systems/${encodeURIComponent(id)}/showcase`,
    });
  }

  const previews: Array<OpenDesignStudioPreviewItem> = [];
  const seenKeys = new Set<string>();
  const seenProjectIds = new Set<string>();
  const orderedProjects: Array<DaemonProjectRecord> = [];

  for (const proj of managedProjects) {
    const id = proj.id?.trim();
    if (!id || seenProjectIds.has(id)) continue;
    seenProjectIds.add(id);
    orderedProjects.push(proj);
  }

  const listedProjects = projectsRes?.projects ?? [];
  const matchingListed = normalizedCwd
    ? listedProjects.filter((proj) => {
        const dir = proj.resolvedDir?.trim() || proj.dir?.trim();
        if (!dir) return false;
        const resolved = NodePath.resolve(dir);
        return (
          resolved === normalizedCwd ||
          resolved.startsWith(`${normalizedCwd}${NodePath.sep}`) ||
          normalizedCwd.startsWith(`${resolved}${NodePath.sep}`)
        );
      })
    : [];
  for (const proj of matchingListed.length > 0 ? matchingListed : listedProjects) {
    const id = proj.id?.trim();
    if (!id || seenProjectIds.has(id)) continue;
    seenProjectIds.add(id);
    orderedProjects.push(proj);
  }

  for (const proj of orderedProjects.slice(0, 6)) {
    const projectId = proj.id?.trim();
    if (!projectId) continue;
    const projectName = proj.title?.trim() || proj.name?.trim() || projectId;
    const localFallbackDir = NodePath.join(endpoints.paths.dataDir, "projects", projectId);
    const projectDir =
      proj.resolvedDir?.trim() ||
      proj.dir?.trim() ||
      (NodeFS.existsSync(localFallbackDir) ? localFallbackDir : null);
    const filesRes = await fetchOpenDesignJson<{
      readonly files?: ReadonlyArray<{ readonly name?: string; readonly updatedAt?: unknown }>;
    }>(daemonUrl, `/api/projects/${encodeURIComponent(projectId)}/files`, {
      timeoutMs: 4_000,
    }).catch(() => null);

    const daemonFiles = (filesRes?.files ?? [])
      .map((file) => ({
        name: typeof file.name === "string" ? file.name.trim() : "",
        updatedAt: normalizeIsoTimestamp(file.updatedAt) ?? normalizeIsoTimestamp(proj.updatedAt),
      }))
      .filter(
        (file) =>
          file.name.length > 0 && !file.name.startsWith(".") && PREVIEW_FILE_RE.test(file.name),
      );

    const discoveredFiles =
      daemonFiles.length > 0
        ? daemonFiles
        : projectDir
          ? scanWorkspacePreviewFiles(projectDir, 30).map((item) => ({
              name: item.relativePath,
              updatedAt: new Date(item.mtimeMs).toISOString(),
            }))
          : [];

    for (const file of discoveredFiles) {
      const absolutePath = projectDir ? NodePath.resolve(projectDir, file.name) : null;
      const dedupeKey = absolutePath ?? `${projectId}:${file.name}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      const isManagedLocalProject =
        (projectDir !== null &&
          NodePath.resolve(projectDir) === NodePath.resolve(localFallbackDir)) ||
        NodeFS.existsSync(NodePath.join(localFallbackDir, file.name));
      previews.push({
        id: `${projectId}:${file.name}`,
        title: NodePath.basename(file.name),
        filePath: file.name,
        absolutePath,
        previewUrl: isManagedLocalProject
          ? buildOpenDesignArtifactUrl(projectId, file.name)
          : `${daemonUrl}/api/projects/${encodeURIComponent(projectId)}/raw/${file.name.split("/").map(encodeURIComponent).join("/")}`,
        studioUrl: buildOpenDesignStudioUrl(endpoints.webUrl, projectId),
        kind: classifyPreviewKind(file.name),
        projectId,
        projectName,
        updatedAt: file.updatedAt,
      });
    }
  }

  if (normalizedCwd) {
    const localFiles = scanWorkspacePreviewFiles(normalizedCwd, 20);
    for (const item of localFiles) {
      if (seenKeys.has(item.absolutePath)) continue;
      seenKeys.add(item.absolutePath);
      previews.push({
        id: `local:${item.relativePath}`,
        title: NodePath.basename(item.relativePath),
        filePath: item.relativePath,
        absolutePath: item.absolutePath,
        previewUrl: null,
        studioUrl: null,
        kind: classifyPreviewKind(item.relativePath),
        projectId: null,
        projectName: NodePath.basename(normalizedCwd),
        updatedAt: new Date(item.mtimeMs).toISOString(),
      });
    }
  }

  return {
    connected: true,
    version: endpoints.version,
    daemonUrl,
    webUrl: endpoints.webUrl,
    error: null,
    createdDesignSystemId,
    lintResult: null,
    previews: previews.slice(0, 30),
    designSystems,
  };
}

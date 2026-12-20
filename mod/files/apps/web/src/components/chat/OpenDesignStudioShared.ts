import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";

export interface StudioPreviewItem {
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

export interface StudioDesignSystemItem {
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

export interface StudioLintFinding {
  readonly severity: string;
  readonly id: string;
  readonly message: string;
  readonly fix: string | null;
  readonly snippet: string | null;
}

export interface StudioLintResult {
  readonly checkedTitle: string | null;
  readonly agentMessage: string;
  readonly findings: ReadonlyArray<StudioLintFinding>;
}

export interface StudioSkillItem {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly category: string;
}

export interface StudioTemplateItem {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly category: string;
}

export interface StudioMemoryState {
  readonly enabled: boolean;
  readonly index: string;
  readonly entryCount: number;
}

export interface StudioCloudAccount {
  readonly authenticated: boolean;
  readonly plan: string | null;
  readonly balanceUsd: string | null;
  readonly modelCount: number;
}

export interface StudioRepoTokens {
  readonly workspaceName: string;
  readonly colors: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly fonts: ReadonlyArray<string>;
  readonly radii: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly stack: ReadonlyArray<string>;
  readonly sourceFiles: ReadonlyArray<string>;
}

export interface StudioArtifactSpec {
  readonly title: string | null;
  readonly colors: ReadonlyArray<{
    readonly value: string;
    readonly count: number;
    readonly varName: string | null;
  }>;
  readonly fonts: ReadonlyArray<string>;
  readonly cssVariables: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly sections: ReadonlyArray<string>;
  readonly tailwindThemeCss: string;
  readonly cssTokens: string;
}

export function extractOpenDesignProjectId(
  previewUrl: string | null,
  absolutePath: string | null,
): string | null {
  if (previewUrl) {
    const managedMatch = /\/api\/open-design-artifact\/([a-zA-Z0-9._-]+)\//u.exec(previewUrl);
    if (managedMatch?.[1]) return managedMatch[1];
    const daemonMatch = /\/api\/projects\/([a-zA-Z0-9._-]+)\/(?:preview|raw)\//u.exec(previewUrl);
    if (daemonMatch?.[1]) return daemonMatch[1];
  }
  if (absolutePath) {
    const pathMatch = /\/data\/projects\/([a-zA-Z0-9._-]+)\//u.exec(absolutePath);
    if (pathMatch?.[1]) return pathMatch[1];
  }
  return null;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function classifyStudioArtifactKind(name: string): StudioPreviewItem["kind"] {
  const lower = name.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".pdf")) return "pdf";
  return mediaKindFromPath(lower) ?? "other";
}

export function resolvePreviewableUrl(url: string, httpBaseUrl?: string | null): string {
  const trimmed = url.trim();
  if (trimmed.startsWith("/")) {
    const base =
      httpBaseUrl?.trim() ||
      (typeof window !== "undefined" &&
      window.location?.origin &&
      /^https?:/i.test(window.location.origin)
        ? window.location.origin
        : null);
    if (base) {
      try {
        return new URL(trimmed, base).toString();
      } catch {
        return trimmed;
      }
    }
  }
  return trimmed;
}

const OPAQUE_PROJECT_ID_RE =
  /^(?:(?:g-p-|t3-)[0-9a-z_-]{8,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{20,})$/i;

export function formatPrimaryFontName(rawFont: string | null | undefined): string | null {
  if (!rawFont) return null;
  const first = rawFont
    .split(",")[0]
    ?.trim()
    .replace(/^['"]+|['"]+$/g, "")
    .trim();
  if (!first) return null;
  if (/^(?:system-ui|-apple-system|BlinkMacSystemFont|sans-serif|serif|monospace)$/i.test(first)) {
    return null;
  }
  return first;
}

export function isOpaqueProjectLabel(label: string | null | undefined): boolean {
  const trimmed = label?.trim() ?? "";
  if (!trimmed) return true;
  return OPAQUE_PROJECT_ID_RE.test(trimmed);
}

export function formatStudioPreviewSubtitle(item: StudioPreviewItem): string {
  const parts: string[] = [];
  const cleanProject = !isOpaqueProjectLabel(item.projectName) ? item.projectName?.trim() : null;
  const normalizedPath = item.filePath.replaceAll("\\", "/");
  const slashIndex = normalizedPath.lastIndexOf("/");
  const folder = slashIndex > 0 ? normalizedPath.slice(0, slashIndex) : null;

  if (folder) {
    parts.push(folder);
  } else if (cleanProject) {
    parts.push(cleanProject);
  }

  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(item.title);
  const extLabel = extMatch?.[1]?.toUpperCase() ?? item.kind.toUpperCase();
  parts.push(extLabel);

  if (item.updatedAt) {
    const parsed = Date.parse(item.updatedAt);
    if (Number.isFinite(parsed)) {
      const diffMs = Date.now() - parsed;
      if (diffMs >= 0 && diffMs < 60_000) {
        parts.push("Just now");
      } else if (diffMs >= 60_000 && diffMs < 3_600_000) {
        parts.push(`${Math.floor(diffMs / 60_000)}m ago`);
      } else if (diffMs >= 3_600_000 && diffMs < 86_400_000) {
        parts.push(`${Math.floor(diffMs / 3_600_000)}h ago`);
      } else {
        const formatted = new Date(parsed).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
        });
        if (formatted) parts.push(formatted);
      }
    }
  }

  return parts.join(" · ");
}

export interface StudioState {
  readonly status: "connecting" | "connected" | "disconnected";
  readonly version: string | null;
  readonly daemonUrl: string | null;
  readonly webUrl: string | null;
  readonly error: string | null;
  readonly previews: ReadonlyArray<StudioPreviewItem>;
  readonly designSystems: ReadonlyArray<StudioDesignSystemItem>;
}

export function studioStateFromSnapshot(snapshot: {
  readonly connected: boolean;
  readonly version: string | null;
  readonly daemonUrl: string | null;
  readonly webUrl: string | null;
  readonly error: string | null;
  readonly previews: ReadonlyArray<StudioPreviewItem>;
  readonly designSystems: ReadonlyArray<StudioDesignSystemItem>;
}): StudioState {
  return {
    status: snapshot.connected ? "connected" : "disconnected",
    version: snapshot.version,
    daemonUrl: snapshot.daemonUrl,
    webUrl: snapshot.webUrl,
    error: snapshot.error,
    previews: snapshot.previews,
    designSystems: snapshot.designSystems,
  };
}

const AUTO_PREVIEW_STORAGE_KEY = "t3.openDesignAutoPreview";
const FAVORITES_STORAGE_KEY = "t3.openDesignFavoriteSystems";
const RECENTS_STORAGE_KEY = "t3.openDesignRecentSystems";
const FAVORITE_TEMPLATES_STORAGE_KEY = "t3.openDesignFavoriteTemplates";
const FAVORITE_SKILLS_STORAGE_KEY = "t3.openDesignFavoriteSkills";
const MAX_RECENTS = 6;

export function readOpenDesignAutoPreviewEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUTO_PREVIEW_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeOpenDesignAutoPreviewEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_PREVIEW_STORAGE_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

export function readFavoriteDesignSystems(): ReadonlyArray<string> {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function saveFavoriteDesignSystems(ids: ReadonlyArray<string>): void {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

function readStoredStringList(key: string): ReadonlyArray<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeStoredStringList(key: string, values: ReadonlyArray<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // ignore storage errors
  }
}

export function readFavoriteTemplates(): ReadonlyArray<string> {
  return readStoredStringList(FAVORITE_TEMPLATES_STORAGE_KEY);
}

export function saveFavoriteTemplates(ids: ReadonlyArray<string>): void {
  writeStoredStringList(FAVORITE_TEMPLATES_STORAGE_KEY, ids);
}

export function readFavoriteSkills(): ReadonlyArray<string> {
  return readStoredStringList(FAVORITE_SKILLS_STORAGE_KEY);
}

export function saveFavoriteSkills(ids: ReadonlyArray<string>): void {
  writeStoredStringList(FAVORITE_SKILLS_STORAGE_KEY, ids);
}

export function readRecentDesignSystems(): ReadonlyArray<string> {
  try {
    const raw = window.localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function normalizeHexColor(raw: string): string | null {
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

export function parseHexLuminance(hex: string): number | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function readableTextOn(hex: string): string {
  const lum = parseHexLuminance(hex);
  if (lum === null) return "#ffffff";
  return lum > 0.52 ? "#111827" : "#f9fafb";
}

export function recordRecentDesignSystem(id: string): ReadonlyArray<string> {
  if (!id || id === "default") return readRecentDesignSystems();
  const next = [id, ...readRecentDesignSystems().filter((item) => item !== id)].slice(
    0,
    MAX_RECENTS,
  );
  try {
    window.localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

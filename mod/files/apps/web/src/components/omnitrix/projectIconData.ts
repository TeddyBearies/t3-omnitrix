import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { DesktopOmnitrixProjectIcon, ProjectIconColor } from "@t3tools/contracts";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { createElement } from "react";

import { deriveProjectIdentity } from "../../projectIdentity";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectFaviconUrlAtom } from "../../state/assets";
import { svgElementToDataUrl } from "./overlaySvg";

const PROJECT_ICON_HEX: Record<ProjectIconColor, string> = {
  gray: "#94A3B8",
  red: "#F87171",
  orange: "#FB923C",
  amber: "#FBBF24",
  yellow: "#FACC15",
  lime: "#A3E635",
  green: "#4ADE80",
  emerald: "#34D399",
  teal: "#2DD4BF",
  cyan: "#22D3EE",
  sky: "#38BDF8",
  blue: "#60A5FA",
  indigo: "#818CF8",
  violet: "#A78BFA",
  purple: "#C084FC",
  fuchsia: "#E879F9",
  pink: "#F472B6",
  rose: "#FB7185",
};

const MAX_DATA_URL_CHARS = 48_000;
const faviconDataCache = new Map<string, string | null>();
const inFlightFavicons = new Set<string>();
const faviconListeners = new Set<() => void>();

function notifyFaviconListeners() {
  for (const listener of faviconListeners) {
    listener();
  }
}

export function subscribeProjectFaviconData(listener: () => void): () => void {
  faviconListeners.add(listener);
  return () => {
    faviconListeners.delete(listener);
  };
}

function projectColorHex(color: ProjectIconColor | undefined): string {
  return (color && PROJECT_ICON_HEX[color]) || "#34D399";
}

function cacheKeyForProject(
  project: Pick<EnvironmentProject, "environmentId" | "id" | "faviconPath">,
): string {
  return `${project.environmentId}::${project.id}::${project.faviconPath ?? ""}`;
}

const FAILURE_RETRY_MS = 30_000;
const faviconFailedAt = new Map<string, number>();

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** Downscales any favicon to a small PNG so large icons still fit the overlay payload. */
async function downscaleToDataUrl(blob: Blob): Promise<string | null> {
  const raw = await blobToDataUrl(blob);
  if (!raw) return null;
  if (raw.length <= MAX_DATA_URL_CHARS && blob.size <= 36_000) return raw;
  return await new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight) || 1;
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const out = canvas.toDataURL("image/png");
        resolve(out.length <= MAX_DATA_URL_CHARS ? out : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = raw;
  });
}

function startFaviconFetch(key: string, url: string) {
  if (inFlightFavicons.has(key) || faviconDataCache.has(key)) return;
  // The favicon cache usually hands back a data URL already; nothing to fetch.
  if (url.startsWith("data:image/") && url.length <= MAX_DATA_URL_CHARS) {
    faviconDataCache.set(key, url);
    notifyFaviconListeners();
    return;
  }
  const failedAt = faviconFailedAt.get(key);
  if (failedAt !== undefined && Date.now() - failedAt < FAILURE_RETRY_MS) return;
  inFlightFavicons.add(key);
  void fetch(url)
    .then(async (res) => {
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.size === 0) return null;
      return await downscaleToDataUrl(blob);
    })
    .then((dataUrl) => {
      if (dataUrl) {
        faviconDataCache.set(key, dataUrl);
        faviconFailedAt.delete(key);
        notifyFaviconListeners();
      } else {
        faviconFailedAt.set(key, Date.now());
      }
    })
    .catch(() => {
      faviconFailedAt.set(key, Date.now());
    })
    .finally(() => {
      inFlightFavicons.delete(key);
    });
}

type IconProject = Pick<
  EnvironmentProject,
  "environmentId" | "id" | "workspaceRoot" | "title" | "faviconPath" | "projectIcon"
>;

const lucideDataCache = new Map<string, string | null>();

/**
 * Keeps each project's icon loading. The favicon URL atom resolves asynchronously and only while
 * something subscribes to it, so a one-off read would leave the overlay on the monogram.
 */
export function watchProjectIcons(projects: ReadonlyArray<IconProject>): () => void {
  const unsubscribes: Array<() => void> = [];
  for (const project of projects) {
    const icon = project.projectIcon;
    if (icon?.kind === "lucide") {
      const color = projectColorHex(icon.color);
      const key = `${icon.name}::${color}`;
      if (!lucideDataCache.has(key)) {
        lucideDataCache.set(key, null);
        void import("../../lib/lucideIconByName").then(({ lucideIconByName }) => {
          const Icon = lucideIconByName(icon.name);
          if (!Icon) return;
          lucideDataCache.set(key, svgElementToDataUrl(createElement(Icon, { color }), color));
          notifyFaviconListeners();
        });
      }
      continue;
    }
    if (icon) continue;
    const key = cacheKeyForProject(project);
    const atom = projectFaviconUrlAtom({
      environmentId: project.environmentId,
      cwd: project.workspaceRoot,
      faviconPath: project.faviconPath,
    });
    unsubscribes.push(
      appAtomRegistry.subscribe(
        atom,
        (src) => {
          if (src && !isProjectFaviconFallbackUrl(src)) startFaviconFetch(key, src);
        },
        { immediate: true },
      ),
    );
  }
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

/**
 * Resolves a project's live T3 visual identity into a serializable payload for the
 * Electron Notch and System Dial overlays (favicon image, chosen icon, emoji, or monogram).
 */
export function resolveDesktopProjectIcon(project: IconProject): DesktopOmnitrixProjectIcon {
  if (project.projectIcon?.kind === "emoji") {
    return { kind: "emoji", emoji: project.projectIcon.emoji };
  }
  if (project.projectIcon?.kind === "monogram") {
    return {
      kind: "monogram",
      text: project.projectIcon.text,
      color: projectColorHex(project.projectIcon.color),
    };
  }
  if (project.projectIcon?.kind === "lucide") {
    const color = projectColorHex(project.projectIcon.color);
    const dataUrl = lucideDataCache.get(`${project.projectIcon.name}::${color}`);
    if (dataUrl) return { kind: "image", dataUrl };
  } else {
    const cached = faviconDataCache.get(cacheKeyForProject(project));
    if (cached) return { kind: "image", dataUrl: cached };
  }

  const identity = deriveProjectIdentity(project.title);
  const color = project.projectIcon?.kind === "lucide" ? project.projectIcon.color : identity.color;
  return {
    kind: "monogram",
    text: identity.monogram,
    color: projectColorHex(color),
  };
}

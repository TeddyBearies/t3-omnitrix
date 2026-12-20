// @effect-diagnostics-next-line nodeBuiltinImport:off -- Artifact links use synchronous host path normalization.
import * as NodePath from "node:path";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/mediaPreview";

export const OPEN_DESIGN_ARTIFACT_ROUTE = "/api/open-design-artifact";

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9._-]+$/;

function encodePathSegment(part: string) {
  return encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29");
}

export function buildOpenDesignArtifactUrl(projectId: string, relativeFile: string): string {
  const file = relativeFile.replaceAll("\\", "/").replace(/^\/+/, "");
  return `${OPEN_DESIGN_ARTIFACT_ROUTE}/${encodePathSegment(projectId)}/${file.split("/").map(encodePathSegment).join("/")}`;
}

export function buildOpenDesignStudioUrl(
  webUrl: string | null | undefined,
  projectId: string,
  conversationId?: string,
) {
  if (!webUrl) return null;
  const conversation = conversationId ? `/conversations/${encodePathSegment(conversationId)}` : "";
  return `${webUrl.replace(/\/+$/, "")}/projects/${encodePathSegment(projectId)}${conversation}`;
}

export function parseOpenDesignArtifactUrl(
  rawUrl: string,
): { readonly projectId: string; readonly file: string } | null {
  try {
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    const prefix = OPEN_DESIGN_ARTIFACT_ROUTE + "/";
    if (parsed.pathname.startsWith(prefix)) {
      const [project, ...segments] = parsed.pathname.slice(prefix.length).split("/");
      if (!project || segments.length === 0) return null;
      return {
        projectId: decodeURIComponent(project),
        file: segments.map(decodeURIComponent).join("/"),
      };
    }
    if (parsed.pathname !== OPEN_DESIGN_ARTIFACT_ROUTE) return null;
    const projectId = parsed.searchParams.get("projectId")?.trim() ?? "";
    const file = parsed.searchParams.get("file")?.trim() ?? "";
    if (!projectId || !file) return null;
    return { projectId, file };
  } catch {
    return null;
  }
}

export function resolveOpenDesignArtifactFilePath(
  dataDir: string,
  projectId: string,
  relativeFile: string,
): string | null {
  const cleanProjectId = projectId.trim();
  const cleanFile = relativeFile.trim().replaceAll("\\", "/").replace(/^\/+/, "");
  if (
    !cleanProjectId ||
    cleanProjectId === "." ||
    cleanProjectId === ".." ||
    !SAFE_PROJECT_ID_RE.test(cleanProjectId) ||
    !cleanFile ||
    cleanFile.includes("\0")
  ) {
    return null;
  }
  const projectRoot = NodePath.resolve(dataDir, "projects", cleanProjectId);
  const resolved = NodePath.resolve(projectRoot, cleanFile);
  const relative = NodePath.relative(projectRoot, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${NodePath.sep}`)) {
    return null;
  }
  return resolved;
}

export function previewArtifact(
  rootDirectory: string,
  daemonUrl: string,
  projectId: string,
  file: string,
  title?: string,
  options?: {
    readonly previewUrl?: string | null;
    readonly webUrl?: string | null;
    readonly conversationId?: string;
  },
) {
  const root = NodePath.resolve(rootDirectory);
  const relative = NodePath.relative(root, NodePath.resolve(root, file));
  if (!relative || relative.startsWith(".." + NodePath.sep) || relative === "..") return null;
  const path = relative
    .split(NodePath.sep)
    .map((part) => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29"))
    .join("/");
  const url =
    options?.previewUrl?.trim() ||
    `${daemonUrl}/api/projects/${encodeURIComponent(projectId)}/raw/${path}`;
  const studioUrl = buildOpenDesignStudioUrl(options?.webUrl, projectId, options?.conversationId);
  const studioLink = studioUrl ? ` · [Open in Studio](${studioUrl})` : "";
  const label = (title || relative).replace(/[\\[\]]/g, "\\$&").replace(/[\r\n]/g, " ");
  const fileUrl = NodePath.resolve(root, relative)
    .split(NodePath.sep)
    .map((segment) => encodeURIComponent(segment).replaceAll("(", "%28").replaceAll(")", "%29"))
    .join("/");
  return isWorkspaceImagePreviewPath(relative)
    ? `![${label}](${fileUrl})\n\n[Preview in T3](${url})${studioLink} · [Open file](${fileUrl})`
    : `[Preview in T3](${url})${studioLink} · [Open file](${fileUrl})`;
}

import { isArtifactFilePath } from "@t3tools/shared/artifactFiles";
import {
  hostPreviewMimeTypeFromExtension,
  isWorkspaceAudioPreviewPath,
  isWorkspaceImagePreviewPath,
  isWorkspaceVideoPreviewPath,
} from "@t3tools/shared/filePreview";
import { msg } from "gt-react";

import { m } from "../i18n/messages";

export type ArtifactCategoryId =
  | "all"
  | "images"
  | "pdfs"
  | "presentations"
  | "documents"
  | "spreadsheets"
  | "notes"
  | "media"
  | "other";

export type ArtifactSortMode =
  | "newest"
  | "largest"
  | "recommended"
  | "name-asc"
  | "name-desc"
  | "kind"
  | "folder";

export interface ArtifactItem {
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly extension: string;
  readonly category: Exclude<ArtifactCategoryId, "all">;
  readonly isInArtifactDir: boolean;
  readonly isImage: boolean;
  /** Absent when the server cannot report them. */
  readonly sizeBytes?: number;
  readonly modifiedAt?: number;
}

export interface ArtifactFolderNode {
  readonly path: string;
  readonly label: string;
  readonly depth: number;
  readonly count: number;
}

export const ARTIFACT_CATEGORY_IDS: readonly ArtifactCategoryId[] = [
  "all",
  "images",
  "pdfs",
  "presentations",
  "documents",
  "spreadsheets",
  "notes",
  "media",
  "other",
];

const ARTIFACT_DIRECTORY_PATTERN =
  /(?:^|\/)(?:artifacts?|deliverables?|exports?|outputs?|screenshots?|chat-references)(?:\/|$)/i;

const PRESENTATION_EXTENSIONS = new Set(["pptx", "ppt", "key", "odp"]);
const DOCUMENT_EXTENSIONS = new Set(["docx", "doc", "rtf", "odt", "pages", "epub"]);
const SPREADSHEET_EXTENSIONS = new Set(["xlsx", "xls", "ods", "csv", "tsv", "numbers"]);
const NOTES_EXTENSIONS = new Set(["md", "mdx", "markdown", "txt", "mmd", "mermaid", "html", "htm"]);

const TEXT_READ_EXTENSIONS = new Map<string, string>([
  ["md", "text/markdown"],
  ["mdx", "text/markdown"],
  ["markdown", "text/markdown"],
  ["txt", "text/plain"],
  ["csv", "text/csv"],
  ["tsv", "text/tab-separated-values"],
  ["mmd", "text/vnd.mermaid"],
  ["mermaid", "text/vnd.mermaid"],
]);

function extractFileExtension(path: string): string {
  const base = path.split("/").at(-1) ?? path;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export const isProjectArtifactPath = isArtifactFilePath;

export function isTextReadArtifact(item: Pick<ArtifactItem, "extension">): boolean {
  return TEXT_READ_EXTENSIONS.has(item.extension);
}

export function artifactMimeType(item: Pick<ArtifactItem, "extension">): string {
  if (!item.extension) return "";
  const textMime = TEXT_READ_EXTENSIONS.get(item.extension);
  if (textMime) return textMime;
  return hostPreviewMimeTypeFromExtension(`.${item.extension}`) ?? "";
}

function classifyArtifactCategory(path: string): Exclude<ArtifactCategoryId, "all"> {
  const ext = extractFileExtension(path);
  if (isWorkspaceImagePreviewPath(path)) return "images";
  if (ext === "pdf") return "pdfs";
  if (PRESENTATION_EXTENSIONS.has(ext)) return "presentations";
  if (DOCUMENT_EXTENSIONS.has(ext)) return "documents";
  if (SPREADSHEET_EXTENSIONS.has(ext)) return "spreadsheets";
  if (NOTES_EXTENSIONS.has(ext)) return "notes";
  if (isWorkspaceAudioPreviewPath(path) || isWorkspaceVideoPreviewPath(path)) return "media";
  return "other";
}

export function classifyArtifact(path: string): ArtifactItem {
  const slash = path.lastIndexOf("/");
  const name = slash === -1 ? path : path.slice(slash + 1);
  const folder = slash === -1 ? "" : path.slice(0, slash);
  const extension = extractFileExtension(path);
  const category = classifyArtifactCategory(path);
  return {
    path,
    name,
    folder,
    extension,
    category,
    isInArtifactDir: ARTIFACT_DIRECTORY_PATTERN.test(path),
    isImage: category === "images",
  };
}

export function artifactCategoryLabel(category: ArtifactCategoryId): string {
  switch (category) {
    case "all":
      return m(msg("All Artifacts"));
    case "images":
      return m(msg("Images"));
    case "pdfs":
      return m(msg("PDFs"));
    case "presentations":
      return m(msg("Presentations"));
    case "documents":
      return m(msg("Documents"));
    case "spreadsheets":
      return m(msg("Spreadsheets"));
    case "notes":
      return m(msg("Notes & Docs"));
    case "media":
      return m(msg("Audio & Video"));
    case "other":
    default:
      return m(msg("Other"));
  }
}

function matchesArtifactFolder(itemFolder: string, selectedFolder: string | null): boolean {
  if (selectedFolder === null) return true;
  if (selectedFolder === "") return itemFolder === "";
  return itemFolder === selectedFolder || itemFolder.startsWith(`${selectedFolder}/`);
}

export function buildArtifactFolderTree(
  items: readonly ArtifactItem[],
  rootLabel: string,
): readonly ArtifactFolderNode[] {
  const counts = new Map<string, number>();

  for (const item of items) {
    if (!item.folder) {
      counts.set("", (counts.get("") ?? 0) + 1);
      continue;
    }
    const segments = item.folder.split("/");
    let current = "";
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      counts.set(current, (counts.get(current) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort(([a], [b]) => {
      if (a === "" && b !== "") return -1;
      if (b === "" && a !== "") return 1;
      return a.localeCompare(b);
    })
    .map(([folderPath, count]) => {
      if (!folderPath) {
        return { path: "", label: rootLabel, depth: 0, count };
      }
      const segments = folderPath.split("/");
      return {
        path: folderPath,
        label: segments.at(-1) ?? folderPath,
        depth: segments.length - 1,
        count,
      };
    });
}

export function summarizeArtifactCategories(
  items: readonly ArtifactItem[],
): Record<ArtifactCategoryId, number> {
  const categoryCounts: Record<ArtifactCategoryId, number> = {
    all: items.length,
    images: 0,
    pdfs: 0,
    presentations: 0,
    documents: 0,
    spreadsheets: 0,
    notes: 0,
    media: 0,
    other: 0,
  };

  for (const item of items) {
    categoryCounts[item.category] += 1;
  }

  return categoryCounts;
}

export function summarizeArtifactExtensions(
  items: readonly ArtifactItem[],
): readonly { readonly extension: string; readonly count: number }[] {
  const extensionMap = new Map<string, number>();
  for (const item of items) {
    if (item.extension) {
      extensionMap.set(item.extension, (extensionMap.get(item.extension) ?? 0) + 1);
    }
  }
  return [...extensionMap.entries()]
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => b.count - a.count || a.extension.localeCompare(b.extension));
}

export interface ArtifactFilterOptions {
  readonly query: string;
  readonly category: ArtifactCategoryId;
  readonly folder: string | null;
  readonly extension: string | null;
  readonly sort: ArtifactSortMode;
}

export function filterAndSortArtifacts(
  items: readonly ArtifactItem[],
  options: ArtifactFilterOptions,
): ArtifactItem[] {
  const normalizedQuery = options.query.trim().toLowerCase();

  const filtered = items.filter((item) => {
    if (options.category !== "all" && item.category !== options.category) return false;
    if (!matchesArtifactFolder(item.folder, options.folder)) return false;
    if (options.extension !== null && item.extension !== options.extension) return false;
    if (
      normalizedQuery &&
      !item.name.toLowerCase().includes(normalizedQuery) &&
      !item.path.toLowerCase().includes(normalizedQuery)
    ) {
      return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    switch (options.sort) {
      case "newest":
        return (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0) || a.path.localeCompare(b.path);
      case "largest":
        return (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) || a.path.localeCompare(b.path);
      case "name-asc":
        return a.name.localeCompare(b.name) || a.path.localeCompare(b.path);
      case "name-desc":
        return b.name.localeCompare(a.name) || b.path.localeCompare(a.path);
      case "kind":
        return (
          a.category.localeCompare(b.category) ||
          a.extension.localeCompare(b.extension) ||
          a.name.localeCompare(b.name)
        );
      case "folder":
        return a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name);
      case "recommended":
      default:
        return (
          Number(b.isInArtifactDir) - Number(a.isInArtifactDir) || a.path.localeCompare(b.path)
        );
    }
  });
}

import {
  isWorkspaceAudioPreviewPath,
  isWorkspacePreviewEntryPath,
  isWorkspaceVideoPreviewPath,
} from "./filePreview.ts";

const IGNORED_BASENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

const DOCUMENT_EXTENSIONS = new Set([
  ..."pdf pptx ppt key odp docx doc rtf odt pages epub xlsx xls ods csv tsv numbers".split(" "),
  ..."md mdx markdown txt mmd mermaid html htm".split(" "),
]);

/** Files the Artifacts view lists: documents, decks, sheets, notes, pages, images and media. */
export function isArtifactFilePath(path: string): boolean {
  const base = (path.split("/").at(-1) ?? path).toLowerCase();
  if (!base || IGNORED_BASENAMES.has(base)) return false;
  const dot = base.lastIndexOf(".");
  if (dot > 0 && DOCUMENT_EXTENSIONS.has(base.slice(dot + 1))) return true;
  return (
    isWorkspacePreviewEntryPath(path) ||
    isWorkspaceAudioPreviewPath(path) ||
    isWorkspaceVideoPreviewPath(path)
  );
}

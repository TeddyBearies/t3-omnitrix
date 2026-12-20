import { describe, expect, it } from "vite-plus/test";

import {
  artifactMimeType,
  buildArtifactFolderTree,
  classifyArtifact,
  filterAndSortArtifacts,
  isProjectArtifactPath,
  isTextReadArtifact,
  summarizeArtifactCategories,
  summarizeArtifactExtensions,
} from "./projectArtifacts";

describe("projectArtifacts", () => {
  it("recognizes images, office docs, PDFs, markdown, and media while ignoring .DS_Store", () => {
    expect(isProjectArtifactPath("chat-references/design-two-pngs.md")).toBe(true);
    expect(isProjectArtifactPath("chat-references/artifacts/design-two-pngs/ui.png")).toBe(true);
    expect(isProjectArtifactPath("output/pdf/guide.pdf")).toBe(true);
    expect(isProjectArtifactPath("deck.pptx")).toBe(true);
    expect(isProjectArtifactPath("report.docx")).toBe(true);
    expect(isProjectArtifactPath("metrics.xlsx")).toBe(true);
    expect(isProjectArtifactPath("table.csv")).toBe(true);
    expect(isProjectArtifactPath("demo.mp4")).toBe(true);
    expect(isProjectArtifactPath("chat-references/.DS_Store")).toBe(false);
    expect(isProjectArtifactPath("src/index.ts")).toBe(false);
  });

  it("identifies text-read artifacts and resolves markdown/csv/pdf MIME types", () => {
    const md = classifyArtifact("chat-references/analyze-video.md");
    const csv = classifyArtifact("data/metrics.csv");
    const pdf = classifyArtifact("output/pdf/guide.pdf");

    expect(isTextReadArtifact(md)).toBe(true);
    expect(artifactMimeType(md)).toBe("text/markdown");
    expect(isTextReadArtifact(csv)).toBe(true);
    expect(artifactMimeType(csv)).toBe("text/csv");
    expect(isTextReadArtifact(pdf)).toBe(false);
    expect(artifactMimeType(pdf)).toBe("application/pdf");
  });

  it("builds a hierarchical Finder folder tree with recursive counts", () => {
    const items = [
      "gmail-draft-preview.png",
      "chat-references/analyze-video.md",
      "chat-references/artifacts/roles/audit.pptx",
      "chat-references/artifacts/roles/audit.pdf",
      "chat-references/artifacts/qa/notes.docx",
    ].map(classifyArtifact);

    const tree = buildArtifactFolderTree(items, "Project Root");
    expect(tree).toEqual([
      { path: "", label: "Project Root", depth: 0, count: 1 },
      { path: "chat-references", label: "chat-references", depth: 0, count: 4 },
      { path: "chat-references/artifacts", label: "artifacts", depth: 1, count: 3 },
      { path: "chat-references/artifacts/qa", label: "qa", depth: 2, count: 1 },
      { path: "chat-references/artifacts/roles", label: "roles", depth: 2, count: 2 },
    ]);
  });

  it("filters recursively by parent folder, category, extension, and search query", () => {
    const items = [
      "gmail-draft-preview.png",
      "output/pdf/guide.pdf",
      "chat-references/analyze-video.md",
      "chat-references/artifacts/roles/audit.pptx",
      "chat-references/artifacts/roles/audit.pdf",
      "chat-references/artifacts/qa/notes.docx",
    ].map(classifyArtifact);

    const categoryCounts = summarizeArtifactCategories(items);
    expect(categoryCounts.all).toBe(6);
    expect(categoryCounts.pdfs).toBe(2);

    const extensions = summarizeArtifactExtensions(items);
    expect(extensions[0]).toEqual({ extension: "pdf", count: 2 });

    // Selecting parent folder "chat-references" includes nested subfolders
    const underChatRefs = filterAndSortArtifacts(items, {
      query: "",
      category: "all",
      folder: "chat-references",
      extension: null,
      sort: "name-asc",
    });
    expect(underChatRefs.map((i) => i.name)).toEqual([
      "analyze-video.md",
      "audit.pdf",
      "audit.pptx",
      "notes.docx",
    ]);

    // Selecting "" (Project Root) matches only root-level files
    const rootOnly = filterAndSortArtifacts(items, {
      query: "",
      category: "all",
      folder: "",
      extension: null,
      sort: "name-asc",
    });
    expect(rootOnly.map((i) => i.name)).toEqual(["gmail-draft-preview.png"]);

    const searchAudit = filterAndSortArtifacts(items, {
      query: "audit",
      category: "all",
      folder: null,
      extension: "pptx",
      sort: "recommended",
    });
    expect(searchAudit.map((i) => i.path)).toEqual(["chat-references/artifacts/roles/audit.pptx"]);
  });
});

import { describe, expect, it } from "vite-plus/test";

import { isMirrorFolder, withUniqueNewProjectTitles } from "./projectNaming.ts";

describe("isMirrorFolder", () => {
  it("recognises a ChatGPT mirror folder and nothing else", () => {
    expect(isMirrorFolder("/Users/a/.codex/.chatgpt-projects/g-p-123")).toBe(true);
    expect(isMirrorFolder("C:\\Users\\a\\.codex\\.chatgpt-projects\\g-p-123")).toBe(true);
    expect(isMirrorFolder("/Users/a/Desktop/chatgpt-projects")).toBe(false);
    expect(isMirrorFolder("/Users/a/Desktop/Projects/Dorak")).toBe(false);
  });
});

describe("withUniqueNewProjectTitles", () => {
  const candidate = (path: string, title: string, projectId?: string) => ({
    path,
    title,
    ...(projectId === undefined ? {} : { projectId }),
  });

  it("adds the parent folder when two new projects share a name", () => {
    const result = withUniqueNewProjectTitles(
      [
        candidate("/g/antigravity/scratch/exam_practice", "exam_practice"),
        candidate("/g/antigravity-ide/scratch/exam_practice", "exam_practice"),
        candidate("/g/other/notes", "notes"),
      ],
      [],
    );
    expect(result.map((item) => item.title)).toEqual([
      "exam_practice (scratch)",
      "exam_practice (scratch)",
      "notes",
    ]);
  });

  it("renames a new project that clashes with an existing one, never the existing one", () => {
    const result = withUniqueNewProjectTitles(
      [
        candidate("/d/UNI Projects/Haga", "Haga", "existing-id"),
        candidate("/d/Backups/Haga", "Haga"),
      ],
      ["Haga"],
    );
    expect(result.map((item) => item.title)).toEqual(["Haga", "Haga (Backups)"]);
  });

  it("leaves unique names alone, ignoring case and spaces", () => {
    const result = withUniqueNewProjectTitles([candidate("/a/b/Alpha", "Alpha")], ["beta"]);
    expect(result[0]?.title).toBe("Alpha");
    expect(
      withUniqueNewProjectTitles([candidate("/a/b/Alpha", " alpha ")], ["ALPHA"])[0]?.title,
    ).toBe(" alpha  (b)");
  });
});

import { describe, expect, it } from "vite-plus/test";
import {
  buildOpenDesignArtifactUrl,
  parseOpenDesignArtifactUrl,
  previewArtifact,
  resolveOpenDesignArtifactFilePath,
} from "./previewArtifact.ts";

describe("OpenDesign artifact previews", () => {
  const preview = (path: string) =>
    previewArtifact("/project", "http://localhost:1234", "demo", path);
  it("preserves asset directories and encodes Markdown punctuation", () => {
    expect(preview("slides/a (1).html")).toContain(
      "/api/projects/demo/raw/slides/a%20%281%29.html",
    );
  });
  it("uses signed preview URL and webUrl studio link when provided", () => {
    const custom = previewArtifact(
      "/project",
      "http://localhost:1234",
      "demo",
      "index.html",
      undefined,
      {
        previewUrl: "http://localhost:1234/api/projects/demo/preview/token/index.html",
        webUrl: "http://localhost:5678",
      },
    );
    expect(custom).toContain("http://localhost:1234/api/projects/demo/preview/token/index.html");
    expect(custom).toContain("[Open in Studio](http://localhost:5678/projects/demo)");
  });
  it("embeds images using the T3 host path and includes Open file link", () => {
    const imageLink = preview("/project/images/cover.png");
    expect(imageLink).toContain("![images/cover.png](/project/images/cover.png)");
    expect(imageLink).toContain("[Open file](/project/images/cover.png)");
  });
  it("rejects files outside the artifact project", () => {
    expect(preview("../sibling/result.html")).toBeNull();
    expect(preview("/project2/result.html")).toBeNull();
  });
  it("builds, parses, and safely resolves local Open Design artifact route URLs", () => {
    const url = buildOpenDesignArtifactUrl("t3-abc123", "renders/logo (1).png");
    expect(url).toBe("/api/open-design-artifact/t3-abc123/renders/logo%20%281%29.png");
    expect(parseOpenDesignArtifactUrl(url)).toEqual({
      projectId: "t3-abc123",
      file: "renders/logo (1).png",
    });
    expect(resolveOpenDesignArtifactFilePath("/od/data", "t3-abc123", "renders/logo (1).png")).toBe(
      "/od/data/projects/t3-abc123/renders/logo (1).png",
    );
    expect(resolveOpenDesignArtifactFilePath("/od/data", "../escape", "logo.png")).toBeNull();
    expect(
      resolveOpenDesignArtifactFilePath("/od/data", "t3-abc123", "../../etc/passwd"),
    ).toBeNull();
  });
});

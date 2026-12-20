import { describe, expect, it } from "vite-plus/test";

import { parseOpenDesignArtifactParagraph } from "./OpenDesignArtifactCard";
import { extractOpenDesignProjectId, formatBytesCompact } from "./OpenDesignStudioShared";

describe("parseOpenDesignArtifactParagraph", () => {
  it("parses HTML artifact paragraphs with Preview, Studio, and Open file links", () => {
    const parsed = parseOpenDesignArtifactParagraph({
      type: "element",
      tagName: "p",
      children: [
        {
          type: "element",
          tagName: "a",
          properties: { href: "http://127.0.0.1:49495/api/projects/demo/raw/hero.html" },
          children: [{ type: "text", value: "Preview in T3" }],
        },
        { type: "text", value: " · " },
        {
          type: "element",
          tagName: "a",
          properties: { href: "http://127.0.0.1:49495/project/demo" },
          children: [{ type: "text", value: "Open in Studio" }],
        },
        { type: "text", value: " · " },
        {
          type: "element",
          tagName: "a",
          properties: { href: "/Users/test/project/hero.html" },
          children: [{ type: "text", value: "Open file" }],
        },
      ],
    });
    expect(parsed).toEqual({
      title: "hero.html",
      kind: "html",
      previewUrl: "http://127.0.0.1:49495/api/projects/demo/raw/hero.html",
      studioUrl: "http://127.0.0.1:49495/project/demo",
      filePath: "/Users/test/project/hero.html",
      copyMarkdown:
        "[Preview in T3](http://127.0.0.1:49495/api/projects/demo/raw/hero.html) · [Open in Studio](http://127.0.0.1:49495/project/demo) · [Open file](/Users/test/project/hero.html)",
    });
  });

  it("parses image artifact paragraphs with Preview and Studio links", () => {
    const parsed = parseOpenDesignArtifactParagraph({
      type: "element",
      tagName: "p",
      children: [
        {
          type: "element",
          tagName: "a",
          properties: {
            href: "http://127.0.0.1:49495/api/projects/demo/preview?file=vantem-logo.png",
          },
          children: [{ type: "text", value: "Preview in T3" }],
        },
        { type: "text", value: " · " },
        {
          type: "element",
          tagName: "a",
          properties: { href: "http://127.0.0.1:49495/project/demo" },
          children: [{ type: "text", value: "Open in Studio" }],
        },
      ],
    });
    expect(parsed?.title).toBe("vantem-logo.png");
    expect(parsed?.kind).toBe("image");
    expect(parsed?.filePath).toBeNull();
  });

  it("ignores normal prose paragraphs", () => {
    const parsed = parseOpenDesignArtifactParagraph({
      type: "element",
      tagName: "p",
      children: [
        { type: "text", value: "Check out " },
        {
          type: "element",
          tagName: "a",
          properties: { href: "http://127.0.0.1:49495/api/projects/demo/raw/hero.html" },
          children: [{ type: "text", value: "Preview in T3" }],
        },
        { type: "text", value: " · " },
        {
          type: "element",
          tagName: "a",
          properties: { href: "http://127.0.0.1:49495/project/demo" },
          children: [{ type: "text", value: "Open in Studio" }],
        },
      ],
    });
    expect(parsed).toBeNull();
  });
});

describe("extractOpenDesignProjectId", () => {
  it("extracts project id from managed proxy URL, daemon URL, and file path", () => {
    expect(extractOpenDesignProjectId("/api/open-design-artifact/proj_123/deck.html", null)).toBe(
      "proj_123",
    );
    expect(
      extractOpenDesignProjectId(
        "http://127.0.0.1:49495/api/projects/demo-site/raw/index.html",
        null,
      ),
    ).toBe("demo-site");
    expect(
      extractOpenDesignProjectId(
        null,
        "/Users/example/Library/Application Support/Open Design/namespaces/release-stable/data/projects/my-proj/out.html",
      ),
    ).toBe("my-proj");
    expect(extractOpenDesignProjectId("https://example.com/a.html", "/tmp/a.html")).toBeNull();
  });
});

describe("formatBytesCompact", () => {
  it("formats bytes, kilobytes, and megabytes cleanly", () => {
    expect(formatBytesCompact(512)).toBe("512 B");
    expect(formatBytesCompact(4096)).toBe("4 KB");
    expect(formatBytesCompact(2 * 1024 * 1024 + 512 * 1024)).toBe("2.5 MB");
  });
});

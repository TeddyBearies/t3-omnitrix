import { describe, expect, it } from "vite-plus/test";

import {
  classifyStudioArtifactKind,
  formatPrimaryFontName,
  formatStudioPreviewSubtitle,
  isOpaqueProjectLabel,
  resolvePreviewableUrl,
} from "./OpenDesignStudioShared";

describe("classifyStudioArtifactKind", () => {
  it.each([
    ["hero.html", "html"],
    ["landing.HTM", "html"],
    ["report.pdf", "pdf"],
    ["vantem-logo.png", "image"],
    ["hero.avif", "image"],
    ["intro.mp4", "video"],
    ["intro.MOV", "video"],
    ["loop.webm", "video"],
    ["soundtrack.mp3", "audio"],
    ["voice-note.m4a", "audio"],
    ["notes.txt", "other"],
    ["no-extension", "other"],
  ])("classifies %s as %s", (name, kind) => {
    expect(classifyStudioArtifactKind(name)).toBe(kind);
  });
});

describe("resolvePreviewableUrl", () => {
  it("resolves relative artifact URLs against the environment httpBaseUrl", () => {
    expect(
      resolvePreviewableUrl(
        "/api/open-design-artifact/t3-57e8/assets/logo.png",
        "http://127.0.0.1:3773",
      ),
    ).toBe("http://127.0.0.1:3773/api/open-design-artifact/t3-57e8/assets/logo.png");
    expect(
      resolvePreviewableUrl(
        "http://127.0.0.1:59819/api/projects/demo/raw/a.png",
        "http://127.0.0.1:3773",
      ),
    ).toBe("http://127.0.0.1:59819/api/projects/demo/raw/a.png");
  });
});

describe("formatPrimaryFontName", () => {
  it("extracts the clean primary font name from a CSS font stack", () => {
    expect(formatPrimaryFontName('"Inter", -apple-system, BlinkMacSystemFont, sans-serif')).toBe(
      "Inter",
    );
    expect(formatPrimaryFontName("-apple-system, sans-serif")).toBeNull();
    expect(formatPrimaryFontName(null)).toBeNull();
  });
});

describe("isOpaqueProjectLabel & formatStudioPreviewSubtitle", () => {
  it("hides opaque hash project IDs and formats clean metadata", () => {
    expect(isOpaqueProjectLabel("g-p-6a7f7e2655088191b6aabbcc")).toBe(true);
    expect(isOpaqueProjectLabel("t3-57e874b4066350eef803466d9270de99")).toBe(true);
    expect(isOpaqueProjectLabel("Vantem Labs")).toBe(false);

    expect(
      formatStudioPreviewSubtitle({
        id: "1",
        title: "logo-gold-wordmark.png",
        filePath: "assets/logo-gold-wordmark.png",
        absolutePath: null,
        previewUrl: null,
        studioUrl: null,
        kind: "image",
        projectId: "t3-57e874b4066350eef803466d9270de99",
        projectName: "g-p-6a7f7e2655088191b6aabbcc",
        updatedAt: null,
      }),
    ).toBe("assets · PNG");

    expect(
      formatStudioPreviewSubtitle({
        id: "2",
        title: "dorak.html",
        filePath: "dorak.html",
        absolutePath: null,
        previewUrl: null,
        studioUrl: null,
        kind: "html",
        projectId: "t3-57e874b4066350eef803466d9270de99",
        projectName: "g-p-6a7f7e2655088191b6aabbcc",
        updatedAt: null,
      }),
    ).toBe("HTML");
  });
});

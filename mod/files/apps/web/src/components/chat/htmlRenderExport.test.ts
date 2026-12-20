import { describe, expect, it } from "vite-plus/test";

import {
  extractCssColors,
  extractFontFamilies,
  extractInlineSvgs,
  formatPickedElementFeedback,
  injectPreviewElementPicker,
  inspectHtmlRenderSource,
  parsePickedElementMessage,
} from "./htmlRenderExport";

describe("htmlRenderExport", () => {
  const sampleHtml = `<!doctype html>
<html>
<head>
  <style>
    body { background: #090b10; color: #fff; font-family: "Inter", system-ui, sans-serif; }
    .accent { color: #2563eb; border-color: #2563EB; font-family: 'Space Grotesk', sans-serif; }
  </style>
</head>
<body>
  <figure>
    <svg viewBox="0 0 64 64" aria-label="Primary Mark"><path d="M0 0h64v64H0z" fill="#2563eb"/></svg>
    <figcaption>Primary Mark</figcaption>
  </figure>
  <div>
    <svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#ffffff"/></svg>
  </div>
</body>
</html>`;

  it("extracts inline SVGs and ensures xmlns attribute", () => {
    const svgs = extractInlineSvgs(sampleHtml);
    expect(svgs).toHaveLength(2);
    expect(svgs[0]?.markup).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svgs[0]?.viewBox).toBe("0 0 64 64");
    expect(svgs[1]?.viewBox).toBe("0 0 32 32");
  });

  it("extracts normalized deduplicated hex colors ordered by frequency", () => {
    const colors = extractCssColors(sampleHtml);
    expect(colors[0]).toBe("#2563eb");
    expect(colors).toContain("#ffffff");
    expect(colors).toContain("#090b10");
  });

  it("extracts custom font families while filtering generic fallbacks", () => {
    expect(extractFontFamilies(sampleHtml)).toEqual(["Inter", "Space Grotesk"]);
  });

  it("builds a complete inspection report with audit items", () => {
    const report = inspectHtmlRenderSource(sampleHtml);
    expect(report.svgs).toHaveLength(2);
    expect(report.colors.length).toBeGreaterThanOrEqual(3);
    expect(report.fonts).toEqual(["Inter", "Space Grotesk"]);
    expect(report.audit.some((item) => item.id === "svgs" && item.status === "ok")).toBe(true);
  });

  it("injects element picker script and parses/formats picked elements cleanly", () => {
    const instrumented = injectPreviewElementPicker(
      "<html><body><button>Go</button></body></html>",
    );
    expect(instrumented).toContain('data-t3-preview-picker="true"');
    expect(instrumented).toContain("</body>");

    const parsed = parsePickedElementMessage({
      type: "t3-html-preview-element-picked",
      element: {
        tag: "button",
        selector: "button.cta",
        text: "Get Started",
        width: 142,
        height: 40,
        color: "rgb(255, 255, 255)",
        backgroundColor: "rgb(37, 99, 235)",
        fontFamily: "Inter",
      },
    });
    expect(parsed).not.toBeNull();
    expect(formatPickedElementFeedback("Brand Sheet", parsed!, "Make it rounder")).toBe(
      'Regarding "Brand Sheet", targeting <button.cta> "Get Started" (142×40): Make it rounder',
    );
    expect(parsePickedElementMessage({ type: "unrelated" })).toBeNull();
  });
});

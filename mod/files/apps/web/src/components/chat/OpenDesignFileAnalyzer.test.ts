import { describe, expect, it } from "vite-plus/test";

import { extractDesignTokensFromText } from "./OpenDesignFileAnalyzer";

describe("extractDesignTokensFromText", () => {
  it("extracts semantic CSS variables and font stacks", () => {
    const css = `
      :root {
        --bg: #0f172a;
        --surface: #1e293b;
        --fg: #f8fafc;
        --accent: #38bdf8;
        --font-display: "Space Grotesk", sans-serif;
        --font-body: Inter, sans-serif;
        --font-mono: "JetBrains Mono", monospace;
      }
    `;
    expect(extractDesignTokensFromText(css)).toEqual({
      colors: ["#0f172a", "#1e293b", "#f8fafc", "#38bdf8"],
      fontDisplay: '"Space Grotesk", sans-serif',
      fontBody: "Inter, sans-serif",
      fontMono: '"JetBrains Mono", monospace',
    });
  });

  it("extracts mentioned hex colors and font names from plain brand brief text", () => {
    const txt =
      "Use Playfair Display for editorial headings, Inter for copy, and JetBrains Mono for specs. Primary palette: #faf8f5, #18181b, #e11d48.";
    const parsed = extractDesignTokensFromText(txt);
    expect(parsed.colors).toEqual(["#faf8f5", "#18181b", "#e11d48"]);
    expect(parsed.fontDisplay).toContain("Playfair Display");
    expect(parsed.fontBody).toContain("Inter");
    expect(parsed.fontMono).toContain("JetBrains Mono");
  });
});

// @effect-diagnostics globalDate:off
import { describe, expect, it } from "vite-plus/test";

import { NOTCH_LOGIC_SOURCE } from "./notchLogic.ts";

interface NotchLogic {
  escapeHtml: (s: unknown) => string;
  relTime: (iso: string | null, now?: number) => string;
  resetsIn: (iso: string | null, now?: number) => string;
  usageHealth: (pct: number | null) => string;
  groupUsage: (quotas: unknown) => Array<{
    provider: string;
    logo: string | null;
    lowest: number | null;
    health: string;
    windows: Array<{ label: string; pct: number | null; health: string }>;
  }>;
  lowestUsage: (quotas: unknown) => number | null;
  filterClips: (
    clips: unknown,
    query: string,
    filter?: string,
  ) => Array<{ id: string }>;
  groupThreadRows: (threads: unknown, max: number) => Array<{ id: string }>;
  renderMarkdown: (text: string, opts?: { collapseOver?: number }) => string;
  enabledTabs: (cfg: unknown) => string[];
}

const logic = new Function(
  `${NOTCH_LOGIC_SOURCE}; return { escapeHtml, relTime, resetsIn, usageHealth, groupUsage, lowestUsage, filterClips, groupThreadRows, renderMarkdown, enabledTabs };`,
)() as NotchLogic;

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const ago = (sec: number) => new Date(NOW - sec * 1000).toISOString();

describe("notch logic source", () => {
  it("has no template interpolation or backticks that would break injection", () => {
    expect(NOTCH_LOGIC_SOURCE.includes("`")).toBe(false);
    expect(NOTCH_LOGIC_SOURCE.includes("${")).toBe(false);
  });

  it("escapes HTML", () => {
    expect(logic.escapeHtml(`<img src=x onerror="a">&'`)).toBe(
      "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;",
    );
    expect(logic.escapeHtml(null)).toBe("");
  });

  it("formats relative and reset times", () => {
    expect(logic.relTime(ago(10), NOW)).toBe("now");
    expect(logic.relTime(ago(5 * 60), NOW)).toBe("5m");
    expect(logic.relTime(ago(3 * 3600), NOW)).toBe("3h");
    expect(logic.relTime(ago(2 * 86400), NOW)).toBe("2d");
    expect(logic.relTime(null, NOW)).toBe("");
    expect(logic.relTime("garbage", NOW)).toBe("");
    expect(logic.resetsIn(new Date(NOW + 2 * 3600 * 1000).toISOString(), NOW)).toBe("resets in 2h");
    expect(logic.resetsIn(ago(60), NOW)).toBe("");
  });

  it("groups usage by provider with health", () => {
    const groups = logic.groupUsage([
      { provider: "Codex", label: "5h", remainingPercent: 62 },
      { provider: "Claude", label: "Weekly", remainingPercent: 8, logo: "data:x" },
      { provider: "Codex", label: "Weekly", remainingPercent: 22.4 },
      { provider: "Codex", label: "Broken", remainingPercent: Number.NaN },
    ]);
    expect(groups.map((g) => g.provider)).toEqual(["Codex", "Claude"]);
    expect(groups[0]?.lowest).toBe(22);
    expect(groups[0]?.health).toBe("low");
    expect(groups[0]?.windows.map((w) => w.health)).toEqual(["good", "low", "unknown"]);
    expect(groups[1]?.health).toBe("critical");
    expect(groups[1]?.logo).toBe("data:x");
    expect(logic.lowestUsage([{ remainingPercent: 40 }, { remainingPercent: 9.6 }])).toBe(10);
    expect(logic.lowestUsage([])).toBeNull();
  });

  it("filters clips with pins first and supports category filters", () => {
    const clips = [
      { id: "a", kind: "text", source: "clipboard", preview: "hello world" },
      { id: "b", kind: "text", source: "clipboard", preview: "Pinned hello", pinned: true },
      { id: "c", kind: "link", source: "drop", preview: "other", text: "other HELLO text" },
      { id: "s", kind: "image", source: "screenshot", name: "Screenshot 1.png", preview: "Screenshot 1.png" },
      { id: "f", kind: "file", source: "drop", name: "report.pdf", preview: "report.pdf" },
    ];
    expect(logic.filterClips(clips, "").map((c) => c.id)).toEqual(["b", "a", "c", "s", "f"]);
    expect(logic.filterClips(clips, "hello").map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(logic.filterClips(clips, "world").map((c) => c.id)).toEqual(["a"]);
    expect(logic.filterClips(clips, "", "screenshots").map((c) => c.id)).toEqual(["s"]);
    expect(logic.filterClips(clips, "", "images").map((c) => c.id)).toEqual(["s"]);
    expect(logic.filterClips(clips, "", "text").map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(logic.filterClips(clips, "", "files").map((c) => c.id)).toEqual(["f"]);
    expect(logic.filterClips(clips, "", "pinned").map((c) => c.id)).toEqual(["b"]);
    expect(logic.filterClips(null, "x")).toEqual([]);
  });

  it("groups thread rows by project in first-seen order", () => {
    const rows = logic.groupThreadRows(
      [
        { id: "1", projectName: "A" },
        { id: "2", projectName: "B" },
        { id: "3", projectName: "A" },
        { id: "4", projectName: "C" },
      ],
      3,
    );
    expect(rows.map((r) => r.id)).toEqual(["1", "3", "2"]);
  });

  it("renders a safe markdown subset", () => {
    const html = logic.renderMarkdown("# Title\n**bold** and `x<y`\n- **What *not* to do:** check\n---\n- item\n<script>alert(1)</script>");
    expect(html).toContain('<strong class="md-h">Title</strong>');
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<strong>What <em>not</em> to do:</strong>");
    expect(html).toContain('<hr class="md-hr" />');
    expect(html).toContain('<code class="md-code">x&lt;y</code>');
    expect(html).toContain('<span class="md-li">• item</span>');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("collapses long code blocks and handles an unterminated fence while streaming", () => {
    const fence = "```";
    const long = `${fence}ts\n${Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n")}\n${fence}`;
    expect(logic.renderMarkdown(long)).toContain('<details class="md-block"><summary>ts · 10 lines</summary>');
    const short = `${fence}\nconst a = 1;\n${fence}`;
    expect(logic.renderMarkdown(short)).toContain('<div class="md-block"><pre class="md-pre"><code>const a = 1;</code></pre></div>');
    const streaming = `Here:\n${fence}js\nlet x = "<b>";`;
    const out = logic.renderMarkdown(streaming);
    expect(out).toContain("&lt;b&gt;");
    expect(out).not.toContain("<b>");
  });

  it("links render as text only", () => {
    const html = logic.renderMarkdown("see [docs](https://example.com)");
    expect(html).toContain('<span class="md-link" title="https://example.com">docs</span>');
    expect(html).not.toContain("<a ");
  });

  it("lists enabled tabs from config", () => {
    expect(logic.enabledTabs(undefined)).toEqual(["threads", "prs", "usage", "clips"]);
    expect(logic.enabledTabs({ notchShowPrs: false, notchShowClips: false })).toEqual([
      "threads",
      "usage",
    ]);
  });
});

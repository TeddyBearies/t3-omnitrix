import { describe, expect, it } from "vite-plus/test";

import { formatOmnitrixDropTargetLabel } from "./omnitrixDrop.ts";

describe("formatOmnitrixDropTargetLabel", () => {
  it("formats a live Attach to label for a named target", () => {
    expect(formatOmnitrixDropTargetLabel("Fix login flow")).toBe("Attach to: Fix login flow");
    expect(formatOmnitrixDropTargetLabel("  New draft  ")).toBe("Attach to: New draft");
  });

  it("truncates long thread titles cleanly", () => {
    const label = formatOmnitrixDropTargetLabel(
      "Investigate intermittent timeout during database migration recovery",
    );
    expect(label.startsWith("Attach to: ")).toBe(true);
    expect(label.endsWith("…")).toBe(true);
    expect(label.length).toBeLessThanOrEqual("Attach to: ".length + 36);
  });

  it("falls back to Save to Clips when no target thread is present", () => {
    expect(formatOmnitrixDropTargetLabel(null)).toBe("Save to Clips");
    expect(formatOmnitrixDropTargetLabel("")).toBe("Save to Clips");
    expect(formatOmnitrixDropTargetLabel("   ")).toBe("Save to Clips");
  });
});

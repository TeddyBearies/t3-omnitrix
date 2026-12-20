import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { providerLogoDataUrl } from "./providerLogoData";

describe("providerLogoDataUrl", () => {
  it("builds a standalone colored SVG for each bundled provider", () => {
    for (const driver of ["codex", "claudeAgent", "antigravity", "opencode"]) {
      const url = providerLogoDataUrl(ProviderDriverKind.make(driver));
      expect(url, driver).toMatch(/^data:image\/svg\+xml/);
      const svg = decodeURIComponent(url!.slice(url!.indexOf(",") + 1));
      const root = /^<svg[^>]*>/.exec(svg)![0];
      expect(root).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(root.match(/ fill=/g), driver).toHaveLength(1);
    }
  });
});

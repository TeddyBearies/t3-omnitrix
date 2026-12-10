import { describe, expect, it } from "vitest";
import { getNotchGeometry, getServerRuntime } from "./tauri";

describe("omnitrix-desktop tauri bridge", () => {
  it("provides clean fallback geometry and server runtime outside Tauri", async () => {
    const geom = await getNotchGeometry();
    expect(geom.platform).toBe("darwin");
    expect(geom.notchHeight).toBeGreaterThan(0);

    const rt = await getServerRuntime();
    expect(rt.origin).toMatch(/^http:\/\/127\.0\.0\.1:/);
  });
});

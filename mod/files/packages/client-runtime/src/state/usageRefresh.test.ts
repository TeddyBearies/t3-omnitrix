import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { refreshUsageLimits } from "./usage.ts";

describe("refreshUsageLimits (A6)", () => {
  it("throttles repeated automatic refreshes within 5 minutes but lets manual clicks bypass the throttle", async () => {
    const envId = EnvironmentId.make("env-refresh-throttle-test");
    const refresh = vi.fn(async () => "ok");

    // First automatic refresh runs.
    expect(await refreshUsageLimits(envId, refresh, true)).toBe("ok");
    expect(refresh).toHaveBeenCalledTimes(1);

    // Immediate automatic refresh is throttled.
    expect(await refreshUsageLimits(envId, refresh, true)).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(1);

    // Manual refresh (automatic = false) always bypasses the 5-minute throttle.
    expect(await refreshUsageLimits(envId, refresh, false)).toBe("ok");
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

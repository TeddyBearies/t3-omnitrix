import { describe, expect, it } from "vite-plus/test";

import { classifyUsageUnavailableState } from "./usageUnavailableState";

const checkedAt = "2026-12-13T00:00:00.000Z";

describe("classifyUsageUnavailableState", () => {
  it("classifies an expired CLI sign-in with a Renew action", () => {
    const state = classifyUsageUnavailableState({
      auth: { status: "authenticated" },
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: {
          reason: "probeFailed",
          message:
            "Antigravity's saved sign-in has expired. Start an Antigravity turn to renew it, then refresh limits.",
        },
      },
    });
    expect(state).toMatchObject({
      kind: "expired",
      badgeLabel: "Sign-in expired",
      action: { kind: "renew", label: "Renew" },
    });
  });

  it("classifies unauthenticated providers as Signed out with a Sign in action", () => {
    const state = classifyUsageUnavailableState({
      auth: { status: "unauthenticated" },
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: { reason: "unsupported", message: "Sign in required." },
      },
    });
    expect(state).toMatchObject({
      kind: "signed-out",
      badgeLabel: "Signed out",
      action: { kind: "sign-in", label: "Sign in" },
    });
  });

  it("classifies generic probe failures as Check failed with a Retry action", () => {
    const state = classifyUsageUnavailableState({
      auth: { status: "authenticated" },
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: { reason: "probeFailed", message: "HTTP 503 from quota service." },
      },
    });
    expect(state).toMatchObject({
      kind: "error",
      badgeLabel: "Check failed",
      action: { kind: "retry", label: "Retry" },
    });
  });

  it("classifies unsupported authenticated providers as Metered with no error action", () => {
    const state = classifyUsageUnavailableState({
      auth: { status: "authenticated" },
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: { reason: "unsupported", message: "No fixed subscription cap." },
      },
    });
    expect(state).toMatchObject({
      kind: "unsupported",
      badgeLabel: "Metered",
      action: null,
    });
  });
});

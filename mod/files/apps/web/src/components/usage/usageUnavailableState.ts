import type { ServerProvider } from "@t3tools/contracts";

export type UsageCardUnavailableKind = "expired" | "signed-out" | "error" | "unsupported";
export type UsageCardActionKind = "renew" | "sign-in" | "retry";

export interface UsageUnavailableState {
  readonly kind: UsageCardUnavailableKind;
  readonly badgeLabel: string;
  readonly message: string;
  readonly action: {
    readonly kind: UsageCardActionKind;
    readonly label: string;
  } | null;
}

const EXPIRED_PATTERN =
  /sign-in.*expired|expired.*sign-in|token.*expired|session.*expired|re-?authenticate/i;
const SIGNED_OUT_PATTERN = /not signed in|signed out|sign in to|unauthenticated/i;

/**
 * Classifies a provider's unavailable usage-limit state into one of four distinct card states,
 * each paired with a single clear next step (Renew, Sign in, Retry, or Metered with no error).
 */
export function classifyUsageUnavailableState(
  provider: Pick<ServerProvider, "auth" | "usageLimits">,
): UsageUnavailableState | null {
  const unavailable = provider.usageLimits?.unavailable;
  const hasWindows = (provider.usageLimits?.windows.length ?? 0) > 0;

  if (provider.auth.status === "unauthenticated" && !hasWindows) {
    return {
      kind: "signed-out",
      badgeLabel: "Signed out",
      message: unavailable?.message ?? "Sign in to check account limits.",
      action: { kind: "sign-in", label: "Sign in" },
    };
  }

  if (!unavailable) return null;

  if (unavailable.reason === "probeFailed") {
    const rawMessage = unavailable.message?.trim() ?? "";
    if (rawMessage && EXPIRED_PATTERN.test(rawMessage)) {
      return {
        kind: "expired",
        badgeLabel: "Sign-in expired",
        message: rawMessage,
        action: { kind: "renew", label: "Renew" },
      };
    }
    if (rawMessage && SIGNED_OUT_PATTERN.test(rawMessage)) {
      return {
        kind: "signed-out",
        badgeLabel: "Signed out",
        message: rawMessage,
        action: { kind: "sign-in", label: "Sign in" },
      };
    }
    return {
      kind: "error",
      badgeLabel: "Check failed",
      message: rawMessage || "Could not read limits.",
      action: { kind: "retry", label: "Retry" },
    };
  }

  if (unavailable.reason === "unsupported") {
    return {
      kind: "unsupported",
      badgeLabel: "Metered",
      message:
        unavailable.message ?? "Tracks local token & session usage (no fixed subscription cap).",
      action: null,
    };
  }

  return null;
}

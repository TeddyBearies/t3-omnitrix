import type {
  ProviderDriverKind,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

export type ModelCreditTier = "free" | "main" | "separate" | "limited";

export interface ModelCreditInfo {
  readonly tier: ModelCreditTier;
  readonly shortLabel: string;
  readonly detail: string;
  readonly remainingPercent?: number | undefined;
}

function activeWindows(
  usageLimits: ServerProviderUsageLimits | undefined,
): ReadonlyArray<ServerProviderUsageWindow> {
  if (!usageLimits || usageLimits.unavailable) return [];
  return usageLimits.windows;
}

function lowestRemainingPercent(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): number | undefined {
  if (windows.length === 0) return undefined;
  let lowest = Number.POSITIVE_INFINITY;
  for (const window of windows) {
    const remaining = remainingPercent(window);
    if (remaining < lowest) lowest = remaining;
  }
  return Number.isFinite(lowest) ? lowest : undefined;
}

function formatWindowsBreakdown(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  m: MessageResolver,
): string | null {
  if (windows.length === 0) return null;
  const parts = windows.map((window) =>
    m(
      msg("{label}: {remaining}% left", {
        label: window.label,
        remaining: remainingPercent(window),
      }),
    ),
  );
  return parts.join(" · ");
}

function withBreakdown(base: string, breakdown: string | null): string {
  return breakdown ? `${base} ${breakdown}` : base;
}

function resolveAntigravityCreditInfo(input: {
  readonly slug: string;
  readonly name: string;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly m: MessageResolver;
}): ModelCreditInfo {
  const { slug, name, windows, m } = input;
  const normalized = `${slug} ${name}`.toLowerCase();
  const isArgon = /\bargon\b/.test(normalized) || normalized.includes("gemini-argon");
  const isCarbon = /\bcarbon\b/.test(normalized) || normalized.includes("gemini-carbon");
  const isThirdParty =
    /\b(claude|gpt|openai|anthropic|o1|o3|o4)\b/.test(normalized) ||
    slug.toLowerCase().startsWith("claude-") ||
    slug.toLowerCase().startsWith("gpt-");

  if (isThirdParty) {
    const matched = windows.filter(
      (window) =>
        window.id.startsWith("3p-") ||
        window.id.startsWith("claude-") ||
        window.id.startsWith("gpt-"),
    );
    const remaining = lowestRemainingPercent(matched);
    return {
      tier: "limited",
      shortLabel:
        remaining !== undefined
          ? m(msg("Limited · {remaining}%", { remaining }))
          : m(msg("Limited pool")),
      detail: withBreakdown(
        m(
          msg(
            "Shared third-party (Claude & GPT) quota pool with more limited credits than main Gemini models.",
          ),
        ),
        formatWindowsBreakdown(matched, m),
      ),
      ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
    };
  }

  if (isArgon) {
    const matched = windows.filter((window) => window.id.startsWith("gemini-argon-"));
    const remaining = lowestRemainingPercent(matched);
    return {
      tier: remaining !== undefined && remaining <= 20 ? "limited" : "separate",
      shortLabel:
        remaining !== undefined
          ? m(msg("Argon · {remaining}%", { remaining }))
          : m(msg("Argon pool")),
      detail: withBreakdown(
        m(msg("Metered in its own Gemini Argon quota pool separate from the main Gemini credits.")),
        formatWindowsBreakdown(matched, m),
      ),
      ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
    };
  }

  if (isCarbon) {
    const matched = windows.filter((window) => window.id.startsWith("gemini-carbon-"));
    const remaining = lowestRemainingPercent(matched);
    return {
      tier: remaining !== undefined && remaining <= 20 ? "limited" : "separate",
      shortLabel:
        remaining !== undefined
          ? m(msg("Carbon · {remaining}%", { remaining }))
          : m(msg("Carbon pool")),
      detail: withBreakdown(
        m(
          msg("Metered in its own Gemini Carbon quota pool separate from the main Gemini credits."),
        ),
        formatWindowsBreakdown(matched, m),
      ),
      ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
    };
  }

  const matched = windows.filter(
    (window) =>
      window.id.startsWith("gemini-") &&
      !window.id.startsWith("gemini-argon-") &&
      !window.id.startsWith("gemini-carbon-"),
  );
  const remaining = lowestRemainingPercent(matched);
  return {
    tier: "main",
    shortLabel:
      remaining !== undefined ? m(msg("Main · {remaining}%", { remaining })) : m(msg("Main pool")),
    detail: withBreakdown(
      m(msg("Main Gemini quota pool with the highest included credit allowance.")),
      formatWindowsBreakdown(matched, m),
    ),
    ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
  };
}

function resolveOpenDesignCloudCreditInfo(input: {
  readonly slug: string;
  readonly name: string;
  readonly m: MessageResolver;
}): ModelCreditInfo {
  const { slug, name, m } = input;
  const normalized = `${slug} ${name}`.toLowerCase();

  if (/\bfree\b/.test(normalized)) {
    return {
      tier: "free",
      shortLabel: m(msg("Free")),
      detail: m(msg("Free model. Does not consume paid credits.")),
    };
  }

  const isThirdParty = /\b(claude|gpt)\b/.test(normalized);
  const isHighAllowance = !isThirdParty && /\b(flash|flashx|eco|mini|lite)\b/.test(normalized);
  if (isHighAllowance) {
    return {
      tier: "main",
      shortLabel: m(msg("High credits")),
      detail: m(msg("High-allowance Open Design Cloud model. Uses minimal credits per turn.")),
    };
  }

  return {
    tier: "limited",
    shortLabel: m(msg("Limited credits")),
    detail: m(msg("Premium Open Design Cloud model. Consumes more credits per turn.")),
  };
}

function resolveCodexCreditInfo(input: {
  readonly slug: string;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly m: MessageResolver;
}): ModelCreditInfo | null {
  const { slug, windows, m } = input;
  if (windows.length === 0) return null;

  const modelSpecific = windows.filter((window) => window.modelIds?.includes(slug));
  if (modelSpecific.length > 0) {
    const remaining = lowestRemainingPercent(modelSpecific);
    return {
      tier: remaining !== undefined && remaining <= 20 ? "limited" : "separate",
      shortLabel:
        remaining !== undefined
          ? m(msg("Separate · {remaining}%", { remaining }))
          : m(msg("Separate pool")),
      detail: withBreakdown(
        m(msg("Uses a model-specific Codex quota window separate from the main plan pool.")),
        formatWindowsBreakdown(modelSpecific, m),
      ),
      ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
    };
  }

  const planWindows = windows.filter(
    (window) => window.id === "primary" || window.id === "secondary",
  );
  const matched = planWindows.length > 0 ? planWindows : windows;
  const remaining = lowestRemainingPercent(matched);
  return {
    tier: "main",
    shortLabel:
      remaining !== undefined ? m(msg("Main · {remaining}%", { remaining })) : m(msg("Main pool")),
    detail: withBreakdown(
      m(msg("Included in your main Codex plan allowance.")),
      formatWindowsBreakdown(matched, m),
    ),
    ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
  };
}

function resolveCursorCreditInfo(input: {
  readonly slug: string;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly m: MessageResolver;
}): ModelCreditInfo {
  const { slug, windows, m } = input;
  const isCursorPool = /^(auto|default|grok|composer)/i.test(slug);
  if (isCursorPool) {
    const matched = windows.filter((window) => window.id === "autoPercentUsed");
    const remaining = lowestRemainingPercent(matched);
    return {
      tier: "main",
      shortLabel:
        remaining !== undefined
          ? m(msg("Main · {remaining}%", { remaining }))
          : m(msg("Main pool")),
      detail: withBreakdown(
        m(msg("Included in Cursor's main model allowance (Auto, Composer, and Grok).")),
        formatWindowsBreakdown(matched, m),
      ),
      ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
    };
  }
  const matched = windows.filter((window) => window.id === "apiPercentUsed");
  const remaining = lowestRemainingPercent(matched);
  return {
    tier: "limited",
    shortLabel:
      remaining !== undefined
        ? m(msg("Limited · {remaining}%", { remaining }))
        : m(msg("API pool")),
    detail: withBreakdown(
      m(msg("Uses Cursor's third-party API model allowance, which has tighter limits.")),
      formatWindowsBreakdown(matched, m),
    ),
    ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
  };
}

export function resolveModelCreditInfo(input: {
  readonly driverKind: ProviderDriverKind;
  readonly slug: string;
  readonly name: string;
  readonly subProvider?: string | undefined;
  readonly usageLimits?: ServerProviderUsageLimits | undefined;
  readonly m: MessageResolver;
}): ModelCreditInfo | null {
  const { driverKind, slug, name, subProvider, usageLimits, m } = input;
  const windows = activeWindows(usageLimits);

  if (
    driverKind === "antigravity" ||
    (driverKind === "openDesign" && subProvider === "Antigravity")
  ) {
    return resolveAntigravityCreditInfo({ slug, name, windows, m });
  }

  if (driverKind === "codex" || (driverKind === "openDesign" && subProvider === "Codex")) {
    return resolveCodexCreditInfo({ slug, windows, m });
  }

  if (
    subProvider === "Open Design Cloud" ||
    (driverKind === "openDesign" && slug.startsWith("amr:"))
  ) {
    return resolveOpenDesignCloudCreditInfo({ slug, name, m });
  }

  if (driverKind === "opencode") {
    const normalized = `${slug} ${name}`.toLowerCase();
    if (
      /\bfree\b/.test(normalized) ||
      normalized.includes("big pickle") ||
      slug.includes("big-pickle")
    ) {
      return {
        tier: "free",
        shortLabel: m(msg("Free")),
        detail: m(msg("Free model. Does not consume paid credits.")),
      };
    }
    if (slug.startsWith("opencode-go/")) {
      const matched = windows.filter((window) => window.id.startsWith("go_"));
      const remaining = lowestRemainingPercent(matched);
      return {
        tier: "main",
        shortLabel:
          remaining !== undefined
            ? m(msg("Main · {remaining}%", { remaining }))
            : m(msg("Main pool")),
        detail: withBreakdown(
          m(msg("Included in your OpenCode Go subscription pool.")),
          formatWindowsBreakdown(matched, m),
        ),
        ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
      };
    }
  }

  if (driverKind === "cursor") {
    return resolveCursorCreditInfo({ slug, windows, m });
  }

  return null;
}

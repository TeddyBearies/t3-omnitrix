import { ProviderDriverKind, type ServerProviderUsageLimits } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { m } from "../../i18n/messages";
import { resolveModelCreditInfo } from "./modelCreditTier";

const identityMessages = m;

const antigravityLimits: ServerProviderUsageLimits = {
  checkedAt: "2026-12-02T10:00:00.000Z",
  windows: [
    { id: "gemini-5h", label: "Gemini · 5-hour", kind: "session", usedPercent: 8 },
    { id: "gemini-weekly", label: "Gemini · Weekly", kind: "weekly", usedPercent: 14 },
    { id: "gemini-carbon-5h", label: "Gemini Carbon · 5-hour", kind: "session", usedPercent: 35 },
    { id: "gemini-argon-5h", label: "Gemini Argon · 5-hour", kind: "session", usedPercent: 85 },
    { id: "3p-5h", label: "Claude & GPT (shared) · 5-hour", kind: "session", usedPercent: 56 },
    { id: "3p-weekly", label: "Claude & GPT (shared) · Weekly", kind: "weekly", usedPercent: 100 },
  ],
};

describe("resolveModelCreditInfo", () => {
  it("classifies Antigravity main Gemini, separate Carbon/Argon, and limited 3P pools with live quotas", () => {
    const main = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("antigravity"),
      slug: "gemini-4-neon",
      name: "Gemini 4 Neon",
      usageLimits: antigravityLimits,
      m: identityMessages,
    });
    expect(main).toMatchObject({
      tier: "main",
      shortLabel: "Main · 86%",
      remainingPercent: 86,
    });
    expect(main?.detail).toContain("Gemini · 5-hour: 92% left");

    const carbon = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("antigravity"),
      slug: "gemini-4-carbon",
      name: "Gemini 4 Carbon",
      usageLimits: antigravityLimits,
      m: identityMessages,
    });
    expect(carbon).toMatchObject({
      tier: "separate",
      shortLabel: "Carbon · 65%",
      remainingPercent: 65,
    });

    const argonLow = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("antigravity"),
      slug: "gemini-4-argon",
      name: "Gemini 4 Argon",
      usageLimits: antigravityLimits,
      m: identityMessages,
    });
    expect(argonLow).toMatchObject({
      tier: "limited",
      shortLabel: "Argon · 15%",
      remainingPercent: 15,
    });

    const thirdParty = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("antigravity"),
      slug: "claude-opus-4-6",
      name: "Claude Opus 4.6",
      usageLimits: antigravityLimits,
      m: identityMessages,
    });
    expect(thirdParty).toMatchObject({
      tier: "limited",
      shortLabel: "Limited · 0%",
      remainingPercent: 0,
    });
  });

  it("classifies Open Design Cloud and OpenCode models into free, high-credit, and limited-credit tiers", () => {
    const flash = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("opencode"),
      slug: "open-design-cloud/deepseek-v4.1-flash",
      name: "DeepSeek V4.1 Flash",
      subProvider: "Open Design Cloud",
      m: identityMessages,
    });
    expect(flash?.tier).toBe("main");
    expect(flash?.shortLabel).toBe("High credits");

    const gpt = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("opencode"),
      slug: "open-design-cloud/gpt-6-luna",
      name: "GPT-6 Luna",
      subProvider: "Open Design Cloud",
      m: identityMessages,
    });
    expect(gpt?.tier).toBe("limited");
    expect(gpt?.shortLabel).toBe("Limited credits");

    const claude = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("opencode"),
      slug: "open-design-cloud/claude-haiku-5.5",
      name: "Claude Haiku 5.5",
      subProvider: "Open Design Cloud",
      m: identityMessages,
    });
    expect(claude?.tier).toBe("limited");

    const freeModel = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("opencode"),
      slug: "opencode/big-pickle",
      name: "Big Pickle",
      m: identityMessages,
    });
    expect(freeModel?.tier).toBe("free");
    expect(freeModel?.shortLabel).toBe("Free");
  });

  it("classifies Codex plan models and Cursor pools accurately", () => {
    const codexMain = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("codex"),
      slug: "gpt-6.2-sol",
      name: "GPT-6.2-Sol",
      usageLimits: {
        checkedAt: "2026-12-02T10:00:00.000Z",
        windows: [{ id: "primary", label: "5-hour", kind: "session", usedPercent: 22 }],
      },
      m: identityMessages,
    });
    expect(codexMain).toMatchObject({
      tier: "main",
      shortLabel: "Main · 78%",
      remainingPercent: 78,
    });

    const cursorAuto = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("cursor"),
      slug: "composer-2",
      name: "Composer 2",
      m: identityMessages,
    });
    expect(cursorAuto?.tier).toBe("main");

    const cursorApi = resolveModelCreditInfo({
      driverKind: ProviderDriverKind.make("cursor"),
      slug: "claude-sonnet-4-5",
      name: "Claude Sonnet 4.5",
      m: identityMessages,
    });
    expect(cursorApi?.tier).toBe("limited");
  });
});

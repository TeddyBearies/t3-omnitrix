import type { ProviderImportCapabilities, ServerProvider } from "@t3tools/contracts";

import { BUILT_IN_DRIVERS } from "../provider/builtInDrivers.ts";

export const LEGACY_IMPORT_CAPABILITIES: Record<string, ProviderImportCapabilities> = {
  claudeAgent: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "native",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },
  codex: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "native",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },
  pi: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "native",
    discoversSkillsInventory: false,
    suggestsModelPreferences: false,
  },
};

/**
 * Resolves static + probed import capabilities for a live ServerProvider snapshot.
 * Used by ProviderRegistry so web/mobile clients read capabilities instead of branching on driverKind.
 */
export function resolveServerProviderImportCapabilities(
  provider: Pick<ServerProvider, "driver" | "nativeSessions">,
): ProviderImportCapabilities | undefined {
  const driver = BUILT_IN_DRIVERS.find((candidate) => candidate.driverKind === provider.driver);
  const staticCaps =
    driver?.importer?.staticCapabilities ?? LEGACY_IMPORT_CAPABILITIES[provider.driver];
  if (staticCaps !== undefined) {
    if (staticCaps.chatResumability !== "probed") return staticCaps;
    const canList = provider.nativeSessions?.canList === true;
    const canResume =
      provider.nativeSessions?.canLoad === true || provider.nativeSessions?.canResume === true;
    if (
      !canList &&
      !canResume &&
      !staticCaps.passiveDiscovery &&
      !staticCaps.discoversSkillsInventory
    ) {
      return undefined;
    }
    return {
      ...staticCaps,
      liveSessionListing: canList,
      chatResumability: canResume ? "native" : "probed",
    };
  }
  if (provider.driver === "acpRegistry") {
    const canList = provider.nativeSessions?.canList === true;
    const canResume =
      provider.nativeSessions?.canLoad === true || provider.nativeSessions?.canResume === true;
    if (!canList && !canResume) return undefined;
    return {
      passiveDiscovery: false,
      liveSessionListing: canList,
      chatResumability: canResume ? "native" : "probed",
      discoversSkillsInventory: false,
      suggestsModelPreferences: false,
    };
  }
  return undefined;
}

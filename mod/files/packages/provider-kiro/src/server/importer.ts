import type { ProviderImporter } from "@t3tools/provider-core/server/importer";
import { discoverAgentFileInventory } from "@t3tools/provider-core/server/importer-utils";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import type { KiroSettings } from "../settings.ts";

/**
 * Passive inventory importer for Kiro (`~/.kiro/agents`).
 * Kiro V3 does not expose on-disk chat transcripts or ACP `session/list` in T3, so chat import is omitted.
 */
export const kiroImporter: ProviderImporter<KiroSettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "none",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },

  resolveHomes: Effect.fn("kiroImporter.resolveHomes")(function* () {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    return [path.join(homeDir, ".kiro")];
  }),

  discover: Effect.fn("kiroImporter.discover")(function* () {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const inventory = yield* discoverAgentFileInventory(
      [path.join(homeDir, ".kiro", "agents")],
      "user",
    );
    return {
      chats: [],
      inventory,
      modelSuggestions: [],
      truncated: false,
    };
  }),

  readChats: () => Stream.empty,
};

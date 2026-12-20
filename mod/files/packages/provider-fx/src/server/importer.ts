import type { ProviderImporter } from "@t3tools/provider-core/server/importer";
import {
  discoverMcpJsonInventory,
  discoverSkillInventory,
} from "@t3tools/provider-core/server/importer-utils";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import type { FxSettings } from "../settings.ts";

function resolveFxHomeSync(
  environment: NodeJS.ProcessEnv,
  homeDir: string,
  path: Path.Path,
): string {
  const configured = environment["FX_HOME"]?.trim();
  return path.resolve(configured ? expandHomePath(configured, homeDir) : path.join(homeDir, ".fx"));
}

/**
 * Passive inventory importer for fx (`$FX_HOME` or `~/.fx`).
 * Discovers skills and MCP server names (never secrets); fx has no ACP `session/list` in T3.
 */
export const fxImporter: ProviderImporter<FxSettings> = {
  staticCapabilities: {
    passiveDiscovery: true,
    liveSessionListing: false,
    chatResumability: "none",
    discoversSkillsInventory: true,
    suggestsModelPreferences: false,
  },

  resolveHomes: Effect.fn("fxImporter.resolveHomes")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    return [resolveFxHomeSync(ctx.environment, homeDir, path)];
  }),

  discover: Effect.fn("fxImporter.discover")(function* (ctx) {
    const path = yield* Path.Path;
    const homeDir = yield* HostProcess.HomeDirectory;
    const fxHome = resolveFxHomeSync(ctx.environment, homeDir, path);
    const skills = yield* discoverSkillInventory([path.join(fxHome, "skills")], "user");
    const mcp = yield* discoverMcpJsonInventory([path.join(fxHome, "mcp.json")], "user");
    return {
      chats: [],
      inventory: [...skills, ...mcp],
      modelSuggestions: [],
      truncated: false,
    };
  }),

  readChats: () => Stream.empty,
};

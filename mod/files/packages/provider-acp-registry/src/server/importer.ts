import type {
  ProviderImportChatRecord,
  ProviderImportDiscoveredChatMeta,
  ProviderImporter,
} from "@t3tools/provider-core/server/importer";
import {
  deriveImportTitle,
  normalizeIsoTimestamp,
} from "@t3tools/provider-core/server/importer-utils";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { AcpRegistrySettings } from "../settings.ts";

/**
 * Live-probed importer for ACP Registry agents.
 * Passive discovery never spawns the agent binary; sessions are listed only when
 * `options.includeLiveProbe` is true across the user's known workspace roots.
 */
export const acpRegistryImporter: ProviderImporter<AcpRegistrySettings> = {
  staticCapabilities: {
    passiveDiscovery: false,
    liveSessionListing: true,
    chatResumability: "probed",
    discoversSkillsInventory: false,
    suggestsModelPreferences: false,
  },

  resolveHomes: () => Effect.succeed([]),

  discover: Effect.fn("acpRegistryImporter.discover")(function* (ctx, options) {
    if (!ctx.enabled || !options.includeLiveProbe || options.liveProbeCwds.length === 0) {
      return {
        chats: [],
        inventory: [],
        modelSuggestions: [],
        truncated: false,
      };
    }
    const instance = yield* ctx.getLiveInstance;
    const manager = instance?.acpSessionManagement;
    if (!manager) {
      return {
        chats: [],
        inventory: [],
        modelSuggestions: [],
        truncated: false,
      };
    }
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const chats: Array<ProviderImportDiscoveredChatMeta> = [];
    const seen = new Set<string>();

    for (const cwd of options.liveProbeCwds) {
      const listed = yield* manager
        .listSessions({ cwd })
        .pipe(Effect.orElseSucceed(() => ({ sessions: [], nextCursor: null })));
      for (const session of listed.sessions) {
        const key = `${cwd}\0${session.sessionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const updatedAt = normalizeIsoTimestamp(session.updatedAt, nowIso);
        chats.push({
          sessionId: session.sessionId,
          cwd: session.cwd || cwd,
          title: deriveImportTitle(session.title, session.sessionId),
          model: null,
          updatedAt,
          resumability: "native",
          worktreeBranch: null,
          sourceFingerprint: `acp:${session.sessionId}:${updatedAt}`,
        });
      }
    }

    return {
      chats,
      inventory: [],
      modelSuggestions: [],
      truncated: false,
    };
  }),

  readChats: (ctx, request) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (!ctx.enabled) return Stream.empty;
        const instance = yield* ctx.getLiveInstance;
        const manager = instance?.acpSessionManagement;
        if (!manager) return Stream.empty;

        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const sessionFilter =
          request.sessionIds !== undefined && request.sessionIds.length > 0
            ? new Set(request.sessionIds)
            : null;
        const listed = yield* manager
          .listSessions({ cwd: request.workspaceRoot })
          .pipe(Effect.orElseSucceed(() => ({ sessions: [], nextCursor: null })));

        const records: Array<ProviderImportChatRecord> = [];
        for (const session of listed.sessions) {
          if (sessionFilter !== null && !sessionFilter.has(session.sessionId)) continue;
          const updatedAt = normalizeIsoTimestamp(session.updatedAt, nowIso);
          records.push({
            sessionId: session.sessionId,
            nativeThreadId: session.sessionId,
            resumability: "native",
            resumeCursor: { threadId: session.sessionId },
            cwd: session.cwd || request.workspaceRoot,
            worktreePath: null,
            worktreeBranch: null,
            title: deriveImportTitle(session.title, session.sessionId),
            model: null,
            createdAt: updatedAt,
            updatedAt,
            messages: [],
            omittedMessageCount: 0,
            filePath: `acp://${ctx.instanceId}/${session.sessionId}`,
            sourceFingerprint: `acp:${session.sessionId}:${updatedAt}`,
            requiresLiveNativeHistoryLoad: true,
          });
        }
        return Stream.fromIterable(records);
      }),
    ),
};

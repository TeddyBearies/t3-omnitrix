import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { grokImporter } from "./importer.ts";

describe("grokImporter", () => {
  it.effect(
    "parses Grok updates.jsonl sessions under GROK_HOME/sessions/<encoded-cwd> and discovers skills",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-grok-import-" });
        const grokHome = path.join(tempRoot, ".grok");
        const repoDir = path.join(tempRoot, "grok-repo");
        const updatesPath = path.join(
          grokHome,
          "sessions",
          encodeURIComponent(repoDir),
          "sess-grok-1",
          "updates.jsonl",
        );

        yield* fs.makeDirectory(path.dirname(updatesPath), { recursive: true });
        yield* fs.makeDirectory(path.join(grokHome, "skills", "docs"), { recursive: true });
        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(grokHome, "skills", "docs", "SKILL.md"),
          "---\nname: docs\ndescription: Writes docs\n---\n",
        );
        yield* fs.writeFileString(
          updatesPath,
          [
            JSON.stringify({
              timestamp: 1789034400,
              params: {
                sessionId: "sess-grok-1",
                update: { sessionUpdate: "user_message_chunk", content: { text: "Explain " } },
              },
            }),
            JSON.stringify({
              timestamp: 1789034401,
              params: {
                sessionId: "sess-grok-1",
                update: { sessionUpdate: "user_message_chunk", content: { text: "auth flow" } },
              },
            }),
            JSON.stringify({
              timestamp: 1789034405,
              params: {
                sessionId: "sess-grok-1",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { text: "Here is how auth works." },
                },
              },
            }),
            JSON.stringify({
              timestamp: 1789034406,
              params: {
                sessionId: "sess-grok-1",
                update: {
                  sessionUpdate: "turn_completed",
                  usage: { modelUsage: { "grok-4.5": { inputTokens: 10, outputTokens: 20 } } },
                },
              },
            }),
          ].join("\n"),
        );

        const ctx = {
          instanceId: ProviderInstanceId.make("grok"),
          driverKind: ProviderDriverKind.make("grok"),
          displayName: "Grok",
          enabled: true,
          config: undefined,
          environment: { GROK_HOME: grokHome },
          getLiveInstance: Effect.undefined,
        };

        const discovery = yield* grokImporter.discover(ctx, {
          includeLiveProbe: false,
          liveProbeCwds: [],
          windowDays: null,
        });
        expect(discovery.chats).toHaveLength(1);
        expect(discovery.chats[0]?.title).toBe("Explain auth flow");
        expect(discovery.chats[0]?.model).toBe("grok-4.5");
        expect(discovery.inventory).toEqual([
          { name: "docs", scope: "user", kind: "skill", detail: "Writes docs" },
        ]);

        const records = yield* grokImporter
          .readChats(ctx, { workspaceRoot: repoDir, windowDays: null })
          .pipe(Stream.runCollect);
        expect(records).toHaveLength(1);
        expect(records[0]?.messages.map((m) => m.text)).toEqual([
          "Explain auth flow",
          "Here is how auth works.",
        ]);
      }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.provideService(HostProcess.HomeDirectory, "/tmp"),
      ),
  );
});

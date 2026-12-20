import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { cursorImporter } from "./importer.ts";

describe("cursorImporter", () => {
  it.effect(
    "discovers Cursor CLI skills, agents, MCP server names (never secrets), and agent transcripts without touching IDE state.vscdb",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cursor-import-" });
        const cursorHome = path.join(tempRoot, ".cursor");
        const repoDir = path.join(tempRoot, "cursor-repo");
        const transcriptFile = path.join(
          cursorHome,
          "projects",
          "cursor-repo",
          "agent-transcripts",
          "sess-1.jsonl",
        );

        yield* fs.makeDirectory(path.dirname(transcriptFile), { recursive: true });
        yield* fs.makeDirectory(path.join(cursorHome, "skills", "lint-fix"), { recursive: true });
        yield* fs.makeDirectory(path.join(cursorHome, "agents"), { recursive: true });
        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(cursorHome, "skills", "lint-fix", "SKILL.md"),
          "---\nname: lint-fix\ndescription: Fixes lint errors\n---\n",
        );
        yield* fs.writeFileString(
          path.join(cursorHome, "agents", "reviewer.md"),
          "---\nname: reviewer\ndescription: Code reviewer\n---\n",
        );
        yield* fs.writeFileString(
          path.join(cursorHome, "mcp.json"),
          JSON.stringify({
            mcpServers: {
              linear: { command: "npx", env: { LINEAR_API_KEY: "secret-never-exposed" } },
            },
          }),
        );
        yield* fs.writeFileString(
          transcriptFile,
          [
            JSON.stringify({
              cwd: repoDir,
              role: "user",
              text: "Fix lint warnings",
              timestamp: "2026-09-10T10:00:00.000Z",
            }),
            JSON.stringify({
              cwd: repoDir,
              role: "assistant",
              text: "Fixed all lint warnings",
              timestamp: "2026-09-10T10:01:00.000Z",
            }),
          ].join("\n"),
        );

        const ctx = {
          instanceId: ProviderInstanceId.make("cursor"),
          driverKind: ProviderDriverKind.make("cursor"),
          displayName: "Cursor",
          enabled: true,
          config: undefined,
          environment: { CURSOR_DATA_DIR: cursorHome },
          getLiveInstance: Effect.undefined,
        };

        const discovery = yield* cursorImporter.discover(ctx, {
          includeLiveProbe: false,
          liveProbeCwds: [],
          windowDays: null,
        });
        expect(discovery.chats).toHaveLength(1);
        expect(discovery.chats[0]?.resumability).toBe("portable_handoff");
        expect(discovery.inventory.map((i) => `${i.kind}:${i.name}`)).toEqual([
          "skill:lint-fix",
          "agent:reviewer",
          "mcp:linear",
        ]);
        expect(JSON.stringify(discovery)).not.toContain("secret-never-exposed");

        const records = yield* cursorImporter
          .readChats(ctx, { workspaceRoot: repoDir, windowDays: null })
          .pipe(Stream.runCollect);
        expect(records).toHaveLength(1);
        expect(records[0]?.messages.map((m) => m.text)).toEqual([
          "Fix lint warnings",
          "Fixed all lint warnings",
        ]);
      }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.provideService(HostProcess.HomeDirectory, "/tmp"),
      ),
  );
});

// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite creates fixture databases for unit tests.
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { openCodeImporter } from "./importer.ts";

describe("openCodeImporter", () => {
  it.effect(
    "reads OpenCode 1.x and 2.x SQLite schemas read-only, discovers skills & opt-in model suggestions, and leaves source files unchanged",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-opencode-import-" });
        const dataDir = path.join(tempRoot, "data");
        const configDir = path.join(tempRoot, "config");
        const repoDir = path.join(tempRoot, "my-repo");
        const dbPath = path.join(dataDir, "opencode.db");

        yield* fs.makeDirectory(dataDir, { recursive: true });
        yield* fs.makeDirectory(path.join(configDir, "skills", "deploy-check"), {
          recursive: true,
        });
        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(configDir, "skills", "deploy-check", "SKILL.md"),
          "---\nname: deploy-check\ndescription: Validates rollout\n---\n",
        );
        yield* fs.writeFileString(
          path.join(configDir, "opencode.json"),
          JSON.stringify({
            model: "anthropic/claude-sonnet-4-5",
            provider: { anthropic: { options: { apiKey: "sk-secret-must-never-be-read" } } },
          }),
        );

        const nowMs = Date.parse("2026-09-10T10:00:00.000Z");
        yield* Effect.sync(() => {
          const db = new NodeSqlite.DatabaseSync(dbPath);
          try {
            db.exec(`
              CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER);
              CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT, time_created INTEGER);
              CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT);
              CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER);
              CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, data TEXT, time_created INTEGER);
            `);
            db.prepare(
              "INSERT INTO session (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)",
            ).run("oc-v1-sess", repoDir, "V1 Refactor", nowMs - 1000, nowMs);
            db.prepare(
              "INSERT INTO message (id, session_id, data, time_created) VALUES (?, ?, ?, ?)",
            ).run("m1", "oc-v1-sess", JSON.stringify({ role: "user" }), nowMs - 1000);
            db.prepare(
              "INSERT INTO part (id, message_id, session_id, data) VALUES (?, ?, ?, ?)",
            ).run(
              "p1",
              "m1",
              "oc-v1-sess",
              JSON.stringify({ type: "text", text: "Clean up types" }),
            );
            db.prepare(
              "INSERT INTO message (id, session_id, data, time_created) VALUES (?, ?, ?, ?)",
            ).run(
              "m2",
              "oc-v1-sess",
              JSON.stringify({ role: "assistant", modelID: "claude-sonnet-4-5" }),
              nowMs,
            );
            db.prepare(
              "INSERT INTO part (id, message_id, session_id, data) VALUES (?, ?, ?, ?)",
            ).run(
              "p2",
              "m2",
              "oc-v1-sess",
              JSON.stringify({ type: "text", text: "Done cleaning types" }),
            );

            db.prepare(
              "INSERT INTO session_v2 (id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?)",
            ).run("oc-v2-sess", repoDir, "V2 Feature", nowMs - 500, nowMs + 500);
            db.prepare(
              "INSERT INTO session_message (id, session_id, type, seq, data, time_created) VALUES (?, ?, ?, ?, ?, ?)",
            ).run(
              "v2m1",
              "oc-v2-sess",
              "user",
              1,
              JSON.stringify({ role: "user", content: "Build feature X" }),
              nowMs - 500,
            );
            db.prepare(
              "INSERT INTO session_message (id, session_id, type, seq, data, time_created) VALUES (?, ?, ?, ?, ?, ?)",
            ).run(
              "v2m2",
              "oc-v2-sess",
              "assistant",
              2,
              JSON.stringify({
                role: "assistant",
                model: { id: "gpt-5" },
                parts: [{ type: "text", text: "Built feature X" }],
              }),
              nowMs + 500,
            );
          } finally {
            db.close();
          }
        });

        const beforeStat = yield* fs.stat(dbPath);
        const ctx = {
          instanceId: ProviderInstanceId.make("opencode"),
          driverKind: ProviderDriverKind.make("opencode"),
          displayName: "OpenCode",
          enabled: true,
          config: undefined,
          environment: { OPENCODE_DATA_DIR: dataDir, OPENCODE_CONFIG_DIR: configDir },
          getLiveInstance: Effect.undefined,
        };

        const discovery = yield* openCodeImporter.discover(ctx, {
          includeLiveProbe: false,
          liveProbeCwds: [],
          windowDays: null,
        });
        expect(discovery.chats.map((c) => c.sessionId).toSorted()).toEqual([
          "oc-v1-sess",
          "oc-v2-sess",
        ]);
        expect(discovery.inventory).toEqual([
          { name: "deploy-check", scope: "user", kind: "skill", detail: "Validates rollout" },
        ]);
        expect(discovery.modelSuggestions).toHaveLength(1);
        expect(discovery.modelSuggestions[0]?.modelSlug).toBe("anthropic/claude-sonnet-4-5");
        expect(JSON.stringify(discovery)).not.toContain("sk-secret-must-never-be-read");

        const records = yield* openCodeImporter
          .readChats(ctx, { workspaceRoot: repoDir, windowDays: null })
          .pipe(Stream.runCollect);
        expect(records).toHaveLength(2);
        const v1 = records.find((r) => r.sessionId === "oc-v1-sess");
        const v2 = records.find((r) => r.sessionId === "oc-v2-sess");
        expect(v1?.messages.map((m) => m.text)).toEqual(["Clean up types", "Done cleaning types"]);
        expect(v2?.messages.map((m) => m.text)).toEqual(["Build feature X", "Built feature X"]);
        expect(v2?.resumability).toBe("native");

        const afterStat = yield* fs.stat(dbPath);
        expect(afterStat.mtime).toEqual(beforeStat.mtime);
        expect(afterStat.size).toEqual(beforeStat.size);
      }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.provideService(HostProcess.HomeDirectory, "/tmp"),
        Effect.provideService(HostProcess.Platform, "darwin"),
      ),
  );
});

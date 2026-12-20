// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite and node:url build fixture conversation DBs.
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { antigravityImporter } from "./AntigravityImporter.ts";

function encodeProtoStringField(fieldNumber: number, value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  const tag = (fieldNumber << 3) | 2;
  const out = new Uint8Array(2 + bytes.length);
  out[0] = tag;
  out[1] = bytes.length;
  out.set(bytes, 2);
  return out;
}

describe("antigravityImporter", () => {
  it.effect(
    "discovers Antigravity transcripts using conversations/*.db workspace URIs and skills without modifying source files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-import-" });
        const agyRoot = path.join(tempRoot, "antigravity");
        const geminiHome = path.join(tempRoot, "gemini");
        const repoDir = path.join(tempRoot, "my-agy-repo");
        const convId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const convDb = path.join(agyRoot, "conversations", `${convId}.db`);
        const transcriptPath = path.join(
          agyRoot,
          "brain",
          convId,
          ".system_generated",
          "logs",
          "transcript.jsonl",
        );

        yield* fs.makeDirectory(path.dirname(convDb), { recursive: true });
        yield* fs.makeDirectory(path.dirname(transcriptPath), { recursive: true });
        yield* fs.makeDirectory(path.join(geminiHome, "config", "skills", "triage"), {
          recursive: true,
        });
        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(geminiHome, "config", "skills", "triage", "SKILL.md"),
          "---\nname: triage\ndescription: Triages issues\n---\n",
        );
        yield* fs.writeFileString(
          transcriptPath,
          // The shape Antigravity writes: typed steps, `created_at`, the prompt wrapped in
          // `<USER_REQUEST>` and followed by a metadata block. Tool output, tool-call-only model
          // steps and scheduler chatter are not conversation.
          [
            JSON.stringify({
              type: "USER_INPUT",
              source: "USER_EXPLICIT",
              step_index: 0,
              status: "DONE",
              created_at: "2026-09-10T10:00:00Z",
              content:
                "<USER_REQUEST>\nAudit performance\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is 10:00.\n</ADDITIONAL_METADATA>",
            }),
            JSON.stringify({
              type: "PLANNER_RESPONSE",
              source: "MODEL",
              step_index: 1,
              status: "DONE",
              created_at: "2026-09-10T10:00:30Z",
              tool_calls: [{ name: "run_command" }],
            }),
            JSON.stringify({
              type: "GENERIC",
              source: "MODEL",
              step_index: 2,
              status: "DONE",
              created_at: "2026-09-10T10:00:40Z",
              content: "tool output that is not conversation",
            }),
            JSON.stringify({
              type: "PLANNER_RESPONSE",
              source: "MODEL",
              step_index: 3,
              status: "DONE",
              created_at: "2026-09-10T10:00:50Z",
              content: "<WAITING_FOR_MESSAGES>\nidle\n</WAITING_FOR_MESSAGES>",
            }),
            JSON.stringify({
              type: "PLANNER_RESPONSE",
              source: "MODEL",
              step_index: 4,
              status: "DONE",
              created_at: "2026-09-10T10:01:00Z",
              content: "Found 2 bottlenecks",
            }),
          ].join("\n"),
        );

        const uriBytes = encodeProtoStringField(7, NodeURL.pathToFileURL(repoDir).href);
        yield* Effect.sync(() => {
          const db = new NodeSqlite.DatabaseSync(convDb);
          try {
            db.exec("CREATE TABLE trajectory_metadata_blob (data BLOB)");
            db.prepare("INSERT INTO trajectory_metadata_blob (data) VALUES (?)").run(uriBytes);
          } finally {
            db.close();
          }
        });

        const beforeStat = yield* fs.stat(transcriptPath);
        const ctx = {
          instanceId: ProviderInstanceId.make("antigravity"),
          driverKind: ProviderDriverKind.make("antigravity"),
          displayName: "Antigravity",
          enabled: true,
          config: undefined,
          environment: { ANTIGRAVITY_DATA_DIR: agyRoot, GEMINI_HOME: geminiHome },
          getLiveInstance: Effect.undefined,
        };

        const discovery = yield* antigravityImporter.discover(ctx, {
          includeLiveProbe: false,
          liveProbeCwds: [],
          windowDays: null,
        });
        expect(discovery.chats).toHaveLength(1);
        expect(discovery.chats[0]?.cwd).toBe(repoDir);
        expect(discovery.chats[0]?.resumability).toBe("portable_handoff");
        expect(discovery.inventory).toEqual([
          { name: "triage", scope: "user", kind: "skill", detail: "Triages issues" },
        ]);

        const records = yield* antigravityImporter
          .readChats(ctx, { workspaceRoot: repoDir, windowDays: null })
          .pipe(Stream.runCollect);
        expect(records).toHaveLength(1);
        expect(records[0]?.messages.map((m) => m.text)).toEqual([
          "Audit performance",
          "Found 2 bottlenecks",
        ]);
        expect(records[0]?.resumability).toBe("portable_handoff");

        const afterStat = yield* fs.stat(transcriptPath);
        expect(afterStat.mtime).toEqual(beforeStat.mtime);
      }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.provideService(HostProcess.HomeDirectory, "/tmp"),
        Effect.provideService(HostProcess.Platform, "darwin"),
      ),
  );
});

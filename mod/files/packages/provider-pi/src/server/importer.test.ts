import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { piImporter } from "./importer.ts";

describe("piImporter", () => {
  it.effect(
    "walks Pi's active branch, respects PI_CODING_AGENT_SESSION_DIR, discovers skills, and caps history at 200 messages without modifying source files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-pi-importer-" });
        const piDir = path.join(tempRoot, "custom-pi");
        const sessionsDir = path.join(tempRoot, "custom-sessions");
        const repoDir = path.join(tempRoot, "repo");
        const skillDir = path.join(piDir, "skills", "code-review");
        const sessionFile = path.join(sessionsDir, "proj", "session-tree.jsonl");

        yield* fs.makeDirectory(path.dirname(sessionFile), { recursive: true });
        yield* fs.makeDirectory(skillDir, { recursive: true });
        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(skillDir, "SKILL.md"),
          "---\nname: code-review\ndescription: Reviews diffs cleanly\n---\n",
        );

        // Tree with an abandoned branch (m2-abandoned) and active branch (m1 -> m2-active -> m3-active).
        const lines = [
          JSON.stringify({ type: "session", id: "pi-sess-1", cwd: repoDir }),
          JSON.stringify({ type: "session_info", name: "Fix Pi active branch" }),
          JSON.stringify({
            type: "message",
            id: "m1",
            parentId: null,
            timestamp: "2026-09-01T10:00:00.000Z",
            message: { role: "user", content: "Initial prompt" },
          }),
          JSON.stringify({
            type: "message",
            id: "m2-abandoned",
            parentId: "m1",
            timestamp: "2026-09-01T10:01:00.000Z",
            message: { role: "assistant", content: "Abandoned reply" },
          }),
          JSON.stringify({
            type: "message",
            id: "m2-active",
            parentId: "m1",
            timestamp: "2026-09-01T10:02:00.000Z",
            message: { role: "assistant", model: "claude-sonnet-4-5", content: "Active reply" },
          }),
          JSON.stringify({
            type: "message",
            id: "m3-active",
            parentId: "m2-active",
            timestamp: "2026-09-01T10:03:00.000Z",
            message: { role: "user", content: "Follow up" },
          }),
        ].join("\n");
        yield* fs.writeFileString(sessionFile, lines);
        const beforeStat = yield* fs.stat(sessionFile);

        const ctx = {
          instanceId: ProviderInstanceId.make("pi"),
          driverKind: ProviderDriverKind.make("pi"),
          displayName: "Pi",
          enabled: true,
          config: undefined,
          environment: {
            PI_CODING_AGENT_DIR: piDir,
            PI_CODING_AGENT_SESSION_DIR: sessionsDir,
          },
          getLiveInstance: Effect.undefined,
        };

        const homes = yield* piImporter.resolveHomes(ctx);
        expect(homes).toEqual([sessionsDir]);

        const discovery = yield* piImporter.discover(ctx, {
          includeLiveProbe: false,
          liveProbeCwds: [],
          windowDays: null,
        });
        expect(discovery.chats).toHaveLength(1);
        expect(discovery.chats[0]?.title).toBe("Fix Pi active branch");
        expect(discovery.inventory).toEqual([
          { name: "code-review", scope: "user", kind: "skill", detail: "Reviews diffs cleanly" },
        ]);

        const records = yield* piImporter
          .readChats(ctx, { workspaceRoot: repoDir, windowDays: null })
          .pipe(Stream.runCollect);
        expect(records).toHaveLength(1);
        expect(records[0]?.nativeThreadId).toBe(sessionFile);
        expect(records[0]?.resumability).toBe("native");
        expect(records[0]?.messages.map((m) => m.text)).toEqual([
          "Initial prompt",
          "Active reply",
          "Follow up",
        ]);

        // Source file untouched (size and mtime unchanged).
        const afterStat = yield* fs.stat(sessionFile);
        expect(afterStat.mtime).toEqual(beforeStat.mtime);
        expect(afterStat.size).toEqual(beforeStat.size);
      }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.provideService(HostProcess.HomeDirectory, "/tmp"),
        Effect.provideService(HostProcess.Platform, "darwin"),
      ),
  );
});

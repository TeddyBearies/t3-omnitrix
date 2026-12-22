import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { updateOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import * as BrainstormTurnNote from "./brainstormTurnNote.ts";

const threadId = ThreadId.make("thread:billing");
const thread = { id: threadId, projectId: ProjectId.make("project:app") };

it.effect("adds the canvas to a connected chat's turn and leaves commands alone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "brainstorm-turn-" });
    const config = yield* ServerConfig.ServerConfig;
    updateOmnitrixServerConfig({ modules: { brainstorm: { enabled: true } } }, config.stateDir);
    yield* BrainstormStore.saveCanvas(root, threadId, {
      boards: [{ id: "a", kind: "magicpath", title: "Paywall", url: "https://magicpath.ai/a" }],
      activeBoardId: "a",
      attached: true,
    });
    const withNote = yield* BrainstormTurnNote.make({
      getById: () => Effect.succeedSome({ workspaceRoot: root } as never),
    } as never);

    expect(yield* withNote(thread, "tighten the yearly card")).toMatch(
      /^tighten the yearly card\n\n<brainstorm_canvas>[\s\S]*https:\/\/magicpath\.ai\/a/,
    );
    expect(yield* withNote(thread, "/compact")).toBe("/compact");
    expect(yield* withNote(thread, "")).toBe("");

    updateOmnitrixServerConfig({ modules: { brainstorm: { enabled: false } } }, config.stateDir);
    expect(yield* withNote(thread, "hello")).toBe("hello");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "brainstorm-config-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

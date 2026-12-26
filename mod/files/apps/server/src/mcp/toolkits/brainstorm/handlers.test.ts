import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as BrainstormStore from "../../../brainstorm/BrainstormStore.ts";
import * as ServerConfig from "../../../config.ts";
import { updateOmnitrixServerConfig } from "../../../omnitrixConfig.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as BrainstormHandlers from "./handlers.ts";
import { BrainstormToolkit } from "./tools.ts";

const parent = ThreadId.make("thread:billing");
const child = ThreadId.make("thread:billing-helper");
const shells = new Map([
  [parent, { ...liveThreadShell(parent), title: "Billing modal" }],
  [
    child,
    {
      ...liveThreadShell(child),
      lineage: {
        rootThreadId: parent,
        parentThreadId: parent,
        relationshipToParent: "subagent" as const,
      },
    },
  ],
]);

it.effect(
  "saves boards and the brief to the calling chat, or its parent's when a subagent calls",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "brainstorm-tools-" });
      const config = yield* ServerConfig.ServerConfig;
      updateOmnitrixServerConfig({ modules: { brainstorm: { enabled: true } } }, config.stateDir);

      const layerDependencies = Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("environment:brainstorm"),
          requestNamespace: "provider:brainstorm",
          thread: {
            threadId: child,
            providerSessionId: "provider:brainstorm",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (threadId) => Effect.succeed(shells.get(threadId) ?? null),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () =>
            Effect.succeedSome({
              id: ProjectId.make("project:mcp-test"),
              workspaceRoot: root,
            } as never),
        }),
      );

      yield* Effect.gen(function* () {
        const toolkit = yield* BrainstormToolkit;
        const run = <
          Name extends "brainstorm_context" | "brainstorm_save_board" | "brainstorm_brief",
        >(
          name: Name,
          params: unknown,
        ) =>
          toolkit.handle(name, params as never).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
          );

        expect(
          yield* run("brainstorm_save_board", { url: "https://magicpath.ai/paywall" }),
        ).toEqual({
          level: "chat",
          title: "magicpath.ai",
        });
        expect(yield* run("brainstorm_save_board", { url: "file:///etc/passwd" })).toMatchObject({
          code: "invalid_request",
        });
        const saved = (yield* BrainstormStore.read(root)).chats;
        expect(saved.map((entry) => [entry.threadId, entry.canvas.title])).toEqual([
          [parent, "Billing modal"],
        ]);
        expect(yield* run("brainstorm_context", {})).toMatchObject({
          onScreen: "https://magicpath.ai/paywall",
          chat: [{ title: "magicpath.ai", url: "https://magicpath.ai/paywall" }],
          project: [],
        });

        expect(yield* run("brainstorm_brief", {})).toMatchObject({ code: "invalid_request" });
        expect(
          yield* run("brainstorm_brief", { what: "Price the paywall", must: "Yearly plan" }),
        ).toEqual({ level: "chat" });
        expect(yield* run("brainstorm_brief", { level: "project", avoid: "Countdowns" })).toEqual({
          level: "project",
        });
        const context = (yield* run("brainstorm_context", {})) as {
          magicpath: unknown;
          brief: { chat: string; project: string };
        };
        expect(context.magicpath).toBeNull();
        expect(context.brief.chat).toContain("Price the paywall");
        expect(context.brief.chat).toContain("Yearly plan");
        expect(context.brief.project).toContain("Countdowns");
        // The brief belongs to the parent chat, not the subagent that wrote it.
        expect(
          (yield* BrainstormStore.read(root)).design.canvases.map((entry) => entry.chats),
        ).toEqual([[parent]]);
      }).pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(BrainstormHandlers.layer).pipe(
            Layer.provideMerge(layerDependencies),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "brainstorm-config-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);

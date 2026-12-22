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

it.effect("saves boards and ideas to the calling chat, or its parent's when a subagent calls", () =>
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
        Name extends "brainstorm_context" | "brainstorm_save_board" | "brainstorm_ideas",
      >(
        name: Name,
        params: unknown,
      ) =>
        toolkit.handle(name, params as never).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );

      expect(yield* run("brainstorm_save_board", { url: "https://magicpath.ai/paywall" })).toEqual({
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

      expect(
        yield* run("brainstorm_ideas", {
          name: "Price the paywall",
          add: [{ group: "Plans", ideas: ["Monthly", "monthly", "Yearly"] }],
        }),
      ).toEqual({ level: "chat", added: 2, total: 2 });
      const [entry] = (yield* BrainstormStore.read(root)).docs ?? [];
      const items = entry?.doc.items ?? [];
      const group = items.find((item) => item.type === "group");
      const [monthly, yearly] = items.filter((item) => item.type === "note");
      // Notes land inside their group, not on top of each other.
      expect(group?.text).toBe("Plans");
      expect(monthly!.y).toBe(yearly!.y);
      expect(monthly!.x).toBeLessThan(yearly!.x);
      expect(monthly!.x).toBeGreaterThan(group!.x);
      yield* BrainstormStore.editDoc(root, parent, [
        { type: "patch", id: monthly!.id, starred: true },
        { type: "put", item: { id: "pic", type: "image", x: 0, y: 0, w: 100, h: 100, text: "", path: ".omnitrix/brainstorm/assets/a.png" } },
      ]);
      expect(
        yield* run("brainstorm_ideas", {
          change: [
            { id: monthly!.id, remove: true },
            { id: "pic", remove: true },
            { id: yearly!.id, text: "Yearly, two months free", group: "Discounts" },
          ],
          connect: [{ from: "Yearly, two months free", to: "Plans", label: "belongs with" }],
        }),
      ).toEqual({ level: "chat", added: 0, total: 2 });
      const { board } = (yield* run("brainstorm_context", {})) as {
        board: { chat: string; project: string | null };
      };
      expect(board.project).toBeNull();
      // The starred note and the picture are still there; the reworded one moved to its new group.
      expect(board.chat).toContain("- Monthly (starred)");
      expect(board.chat).toContain("file .omnitrix/brainstorm/assets/a.png");
      expect(board.chat).toContain("Discounts");
      expect(board.chat).toContain("Yearly, two months free");
      expect(board.chat).toContain("belongs with");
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

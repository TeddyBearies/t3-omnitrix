import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as DesktopControl from "../../../desktop/DesktopControl.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as DesktopHandlers from "./handlers.ts";
import { DesktopToolkit } from "./tools.ts";

const threadId = ThreadId.make("thread:desktop");

const call = (
  shell: ReturnType<typeof liveThreadShell>,
  input: { readonly action: "status" | "apps" | "release" },
) => {
  const performed: Array<string> = [];
  return Effect.gen(function* () {
    const toolkit = yield* DesktopToolkit;
    const result = yield* toolkit.handle("desktop", input).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result),
      // A refusal is the tool's failure, which the MCP server turns into an error result.
      Effect.catch((error) => Effect.succeed(error)),
    );
    return { result, performed };
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(DesktopHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("environment:desktop"),
              requestNamespace: "provider:desktop",
              thread: {
                threadId,
                providerSessionId: "provider:desktop",
                providerInstanceId: ProviderInstanceId.make("codex"),
              },
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(shell),
            }),
            Layer.mock(DesktopControl.DesktopControl)({
              status: () => Effect.succeed({ message: "status" }),
              perform: (_caller, request) =>
                Effect.sync(() => {
                  performed.push(request.action);
                  return { message: "done" };
                }),
            }),
          ),
        ),
      ),
    ),
  );
};

it.effect("drives the desktop from a full-access chat", () =>
  Effect.gen(function* () {
    const { result, performed } = yield* call(liveThreadShell(threadId), { action: "apps" });
    expect(result).toEqual({ message: "done" });
    expect(performed).toEqual(["apps"]);
  }),
);

it.effect("refuses other permission modes, though providers pre-approve T3's tools", () =>
  Effect.gen(function* () {
    for (const modes of [
      { runtimeMode: "approval-required" as const },
      { runtimeMode: "auto-accept-edits" as const },
      { interactionMode: "plan" as const },
    ]) {
      const shell = liveThreadShell(threadId, modes);
      const refused = yield* call(shell, { action: "apps" });
      expect(refused.result).toMatchObject({ code: "capability_denied" });
      expect(refused.performed).toEqual([]);
      // Giving the desktop back and asking about it stay possible.
      expect((yield* call(shell, { action: "release" })).performed).toEqual(["release"]);
      expect((yield* call(shell, { action: "status" })).result).toEqual({ message: "status" });
    }
  }),
);

import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as TesterRuntime from "../../../tester/TesterRuntime.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { TesterToolkit } from "./tools.ts";

const refused = (error: unknown) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: error instanceof Error ? error.message : "Juryrigg couldn't do that.",
  });

export const layer = McpToolAccess.toLayer(TesterToolkit, {
  // A test runs the project's app and build command here, so linked environments may not start one.
  tester: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      const context = yield* loadCaller();
      const scope = yield* McpInvocationContext.requireThreadScope(context.scope, "tester");
      const { threadId } = scope.thread;
      const runtime = yield* TesterRuntime.TesterRuntime;
      const { agentTests } = runtime;
      const waited = (signal: AbortSignal) => agentTests.wait(threadId, signal);
      const host = () =>
        runtime.hostFor(threadId, { managesProviders: false }).pipe(Effect.mapError(refused));
      const perform = (work: (signal: AbortSignal) => Promise<string>) =>
        Effect.tryPromise({ try: work, catch: refused }).pipe(
          Effect.map((message) => ({ message })),
        );

      if (input.action === "results") return { message: agentTests.results(threadId) };
      if (input.action === "wait") return yield* perform(waited);
      const bridge = yield* host();
      if (input.action === "stop") return yield* perform(() => agentTests.stop(threadId, bridge));
      const caller = context.caller;
      if (!caller || context.limits.interactionMode === "plan") {
        return yield* refused(new Error("Tests can't be started while this chat is in plan mode."));
      }
      const spoke = caller.latestUserAuthoredMessageAt ?? caller.latestUserMessageAt;
      return yield* perform(() =>
        agentTests.start({
          threadId,
          host: bridge,
          threadModel: caller.modelSelection,
          userSpokeAt: spoke ? DateTime.toEpochMillis(spoke) : null,
          // Outside Full access the user says yes first, as they do for other actions.
          askFirst: context.limits.runtimeMode !== "full-access",
          checks: input.checks,
        }),
      );
    }),
  ),
});

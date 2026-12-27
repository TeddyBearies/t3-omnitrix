import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DesktopControl from "../../../desktop/DesktopControl.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertFullAccess, loadCaller } from "../../threadAccess.ts";
import { DesktopToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(DesktopToolkit, {
  // Linked environments may not drive this Mac; `writesWithCapability` refuses their work.
  desktop: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      const context = yield* loadCaller();
      const scope = yield* McpInvocationContext.requireThreadScope(context.scope, "desktop");
      const desktop = yield* DesktopControl.DesktopControl;
      const { threadId } = scope.thread;
      const { action, ...request } = input;
      if (action === "status") return yield* desktop.status(threadId);
      // Providers pre-approve T3's tools in other modes too, so this tool checks the mode itself.
      if (action !== "release") {
        yield* assertFullAccess(
          context,
          "Desktop control needs this chat in Full access and outside plan mode. Only the user can change that.",
        );
      }
      return yield* desktop
        .perform(
          { threadId, title: context.caller?.title ?? "another chat" },
          { action, ...request },
        )
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
    }),
  ),
});

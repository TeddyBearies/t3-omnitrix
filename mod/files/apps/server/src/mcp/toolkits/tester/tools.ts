import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TesterRuntime from "../../../tester/TesterRuntime.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const TesterTool = Tool.make("tester", {
  description:
    "Test the app the user set up in Juryrigg and get its bugs back. Use when they ask you to test, or to check your change in the running app. start (optionally with up to 5 checks in plain words) → wait until it is done. It reuses their setup, never fixes anything itself, and asks them first when it costs money. stop cancels a test you started.",
  parameters: Schema.Struct({
    action: Schema.Literals(["start", "wait", "results", "stop"]),
    checks: Schema.optionalKey(
      Schema.Array(Schema.String.check(Schema.isMaxLength(300)))
        .check(Schema.isMaxLength(5))
        .annotate({ description: "start: what should work, one per item." }),
    ),
  }),
  success: Schema.Struct({ message: Schema.String }),
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    TesterRuntime.TesterRuntime,
  ],
})
  .annotate(Tool.Title, "Test the app with Juryrigg")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutTester);

export const TesterToolkit = Toolkit.make(TesterTool);

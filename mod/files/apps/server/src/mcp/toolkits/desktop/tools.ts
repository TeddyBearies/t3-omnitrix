import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as DesktopControl from "../../../desktop/DesktopControl.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const DesktopStep = Schema.Struct({
  do: Schema.Literals(["click", "type", "press", "scroll", "wait"]),
  element: Schema.optionalKey(Schema.Int.annotate({ description: "[N] from the last read." })),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  text: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String.annotate({ description: "return, tab, escape, a…" })),
  modifiers: Schema.optionalKey(
    Schema.Array(Schema.Literals(["cmd", "shift", "option", "ctrl", "fn"])),
  ),
  direction: Schema.optionalKey(Schema.Literals(["up", "down", "left", "right"])),
  amount: Schema.optionalKey(Schema.Int.annotate({ description: "scroll notches, or wait ms." })),
});

const DesktopInput = Schema.Struct({
  action: Schema.Literals([
    "status",
    "apps",
    "screen",
    "open",
    "look",
    "act",
    "preview",
    "release",
  ]),
  app: Schema.optionalKey(Schema.String.annotate({ description: "open: name or bundle id." })),
  window: Schema.optionalKey(Schema.Int.annotate({ description: "Default: the last one used." })),
  steps: Schema.optionalKey(
    Schema.Array(DesktopStep).annotate({ description: "act: done in order, up to 20." }),
  ),
  filter: Schema.optionalKey(Schema.String.annotate({ description: "look: match elements." })),
  image: Schema.optionalKey(Schema.Boolean.annotate({ description: "Add a picture." })),
  foreground: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "act: interrupts the user; ask first." }),
  ),
});

export const DesktopTool = Tool.make("desktop", {
  description:
    "See and control native apps and the screen. Only when the request needs an app or what is on screen: websites use preview_*, simulators device_*, files and commands the shell. Don't use AppleScript or other desktop tools instead. open(app) returns the window's [N] elements → act(steps) does several in one call and returns what changed, so no look is needed between. apps lists windows; look re-reads one. Works in the background, on the agent's own screen on a Mac. preview shows the user a live view: only when they ask to watch. release when done.",
  parameters: DesktopInput,
  success: Schema.Struct({
    message: Schema.String,
    windows: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({ window: Schema.Number, app: Schema.String, title: Schema.String }),
      ),
    ),
    elements: Schema.optionalKey(Schema.String),
    screenshot: Schema.optionalKey(
      Schema.Struct({
        mimeType: Schema.Literal("image/png"),
        data: Schema.String,
        width: Schema.Number,
        height: Schema.Number,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DesktopControl.DesktopControl,
  ],
})
  .annotate(Tool.Title, "Use desktop apps")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutDesktop);

export const DesktopToolkit = Toolkit.make(DesktopTool);

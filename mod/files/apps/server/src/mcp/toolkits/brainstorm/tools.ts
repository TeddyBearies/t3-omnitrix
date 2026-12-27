import { BrainstormDesignCheck, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    ServerConfig.ServerConfig,
    FileSystem.FileSystem,
    Path.Path,
  ],
};

const Board = Schema.Struct({ title: Schema.String, url: Schema.String });

const BriefText = Schema.NullOr(Schema.String);

const BrainstormContextTool = Tool.make("brainstorm_context", {
  ...shared,
  description:
    "Read this chat's Brainstorm canvas: the project's MagicPath project, the design boards and the briefs for this chat and its project. Use when the user mentions the canvas, a design or what is being made.",
  success: Schema.Struct({
    onScreen: Schema.NullOr(Schema.String),
    chat: Schema.Array(Board),
    project: Schema.Array(Board),
    otherChats: Schema.Array(
      Schema.Struct({ threadId: Schema.String, title: Schema.String, boards: Schema.Array(Board) }),
    ),
    magicpath: Schema.NullOr(Schema.Struct({ projectId: Schema.String, url: Schema.String })),
    brief: Schema.Struct({ chat: BriefText, project: BriefText }),
    /** How this chat's board connects to the project, and what is still being discussed. */
    connection: Schema.Struct({
      connected: Schema.Boolean,
      how: Schema.String,
      openComments: Schema.Array(Schema.String),
    }),
    /** Every chat's open comments, only from the project's Brainstorm chat. */
    otherComments: Schema.Array(
      Schema.Struct({ threadId: Schema.String, comments: Schema.Array(Schema.String) }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrainstormSaveBoardTool = Tool.make("brainstorm_save_board", {
  ...shared,
  description:
    "Put a design board link on the user's Brainstorm canvas and show it, such as one you just created.",
  parameters: Schema.Struct({
    url: Schema.String,
    title: Schema.optionalKey(Schema.String),
    level: Schema.optionalKey(
      Schema.Literals(["chat", "project"]).annotate({
        description: "Default: this chat, or the project from its Brainstorm chat.",
      }),
    ),
  }),
  success: Schema.Struct({ level: Schema.Literals(["chat", "project"]), title: Schema.String }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrainstormBriefTool = Tool.make("brainstorm_brief", {
  ...shared,
  description:
    "Write the Brainstorm brief: what is being made, for whom, what it must have and avoid, and what is still open. Only the fields you give are replaced, so read brainstorm_context first and keep what the user wrote. Use it when the user settles something or asks you to note it.",
  parameters: Schema.Struct({
    what: Schema.optionalKey(Schema.String),
    who: Schema.optionalKey(Schema.String),
    must: Schema.optionalKey(Schema.String.annotate({ description: "One per line." })),
    avoid: Schema.optionalKey(Schema.String),
    questions: Schema.optionalKey(Schema.String.annotate({ description: "One per line." })),
    notes: Schema.optionalKey(Schema.String),
    level: Schema.optionalKey(
      Schema.Literals(["chat", "project"]).annotate({
        description: "Default: this chat, or the project from its Brainstorm chat.",
      }),
    ),
  }),
  success: Schema.Struct({ level: Schema.Literals(["chat", "project"]) }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrainstormCommentTool = Tool.make("brainstorm_comment", {
  ...shared,
  description:
    "Reply to a comment on the Brainstorm map, or start one about how this chat's board connects to the project. Comment ids come from brainstorm_context. You cannot mark a comment done; the user does.",
  parameters: Schema.Struct({
    text: Schema.String,
    commentId: Schema.optionalKey(
      Schema.String.annotate({ description: "Leave out to start a new comment." }),
    ),
    threadId: Schema.optionalKey(
      Schema.String.annotate({
        description: "Another chat's board, only from the project's Brainstorm chat.",
      }),
    ),
  }),
  success: Schema.Struct({ commentId: Schema.String }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BrainstormCheckBuildTool = Tool.make("brainstorm_check_build", {
  ...shared,
  description:
    "Check the app against the design files that were handed off, without spending MagicPath calls. Run it after building from a design, with the hand-off folder. Every line should be 'same' or 'formatted'; 'unused' means the file was copied but nothing loads it. A difference you meant goes under 'Changed design files' in HANDOFF.md, with the reason, and is still shown to the user. basis 'read' means only the designs this chat opened could be checked; 'none' means nothing was. Screens in 'outdated' changed on MagicPath after they were saved: do not put the saved files over newer ones, ask the user.",
  parameters: Schema.Struct({
    handoff: Schema.optionalKey(
      Schema.String.annotate({
        description: "The hand-off folder, such as design-handoff/sign-in-1a2b3c4d.",
      }),
    ),
  }),
  success: BrainstormDesignCheck,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BrainstormToolkit = Toolkit.make(
  BrainstormContextTool,
  BrainstormSaveBoardTool,
  BrainstormBriefTool,
  BrainstormCommentTool,
  BrainstormCheckBuildTool,
);

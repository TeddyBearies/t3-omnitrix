import { OrchestratorMcpFailure } from "@t3tools/contracts";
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

const BoardText = Schema.NullOr(Schema.String);

const BrainstormContextTool = Tool.make("brainstorm_context", {
  ...shared,
  description:
    "Read the user's Brainstorm board and design boards for this chat and its project, as text with item ids. Pictures come with a file path you can open. Use when the user mentions the board, a canvas or their ideas.",
  success: Schema.Struct({
    onScreen: Schema.NullOr(Schema.String),
    chat: Schema.Array(Board),
    project: Schema.Array(Board),
    otherChats: Schema.Array(
      Schema.Struct({ threadId: Schema.String, title: Schema.String, boards: Schema.Array(Board) }),
    ),
    board: Schema.Struct({ chat: BoardText, project: BoardText }),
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

const BrainstormIdeasTool = Tool.make("brainstorm_ideas", {
  ...shared,
  description:
    "Put ideas on the user's Brainstorm board as notes inside titled groups, reword or remove your own notes, and connect things. Use it for every idea, option, question or risk you suggest while brainstorming.",
  parameters: Schema.Struct({
    name: Schema.optionalKey(
      Schema.String.annotate({ description: "A short name for the board, if it has none yet." }),
    ),
    add: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          group: Schema.optionalKey(
            Schema.String.annotate({ description: "Group title; made if new. Default: Ideas." }),
          ),
          ideas: Schema.Array(Schema.String).annotate({ description: "One short line each." }),
        }),
      ),
    ),
    change: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          text: Schema.optionalKey(Schema.String),
          group: Schema.optionalKey(Schema.String),
          remove: Schema.optionalKey(Schema.Boolean),
        }),
      ),
    ),
    connect: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          from: Schema.String.annotate({ description: "An item id, or its exact text." }),
          to: Schema.String,
          label: Schema.optionalKey(Schema.String),
        }),
      ),
    ),
    level: Schema.optionalKey(Schema.Literals(["chat", "project"])),
  }),
  success: Schema.Struct({
    level: Schema.Literals(["chat", "project"]),
    added: Schema.Int,
    total: Schema.Int,
  }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BrainstormToolkit = Toolkit.make(
  BrainstormContextTool,
  BrainstormSaveBoardTool,
  BrainstormIdeasTool,
);

import { BrainstormError, type ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { mcpToolData } from "../mcp/ExternalMcpService.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import { recordDesignRead } from "./designSource.ts";
import { madeComponents, recordMade } from "./magicPathPages.ts";

/** The MagicPath tools whose answer holds a design's real files. */
const DESIGN_READ_TOOLS: ReadonlySet<string> = new Set([
  "get_component_code_context",
  "get_component_install_plan",
]);
/** The one that starts a design, so it is known which chat made it. */
const DESIGN_START_TOOL = "start_component_code_session";

/** The calls whose answers are worth reading before they go back to the AI. */
export const isObservedTool = (name: string) =>
  DESIGN_READ_TOOLS.has(name) || name === DESIGN_START_TOOL;

interface DesignRead {
  readonly threadId: ThreadId;
  readonly tool: string;
  readonly args: unknown;
  /** The answer as it came back: JSON, or an event stream holding it. */
  readonly response: string;
}

export interface DesignObserverShape {
  readonly observe: (read: DesignRead) => Effect.Effect<void>;
}

/** Told about each design call that passes through, so its files and its maker are kept. */
export class DesignObserver extends Context.Reference<DesignObserverShape>(
  "t3/brainstorm/DesignObserver",
  { defaultValue: () => ({ observe: () => Effect.void }) },
) {}

const answerIn = (response: string): unknown => {
  const lines = response
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5));
  for (const candidate of [response, ...lines]) {
    try {
      const message = JSON.parse(candidate.trim()) as { result?: unknown };
      if (message?.result !== undefined) return message.result;
    } catch {
      continue;
    }
  }
  return undefined;
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** Which design an answer is about, so reading it again replaces what was kept. */
function designIdentity(args: unknown, data: unknown) {
  const asked = record(args);
  const answered = record(data);
  // MagicPath puts a design's own details under `component`.
  const component = record(answered.component);
  const names = Array.isArray(asked.generatedNames)
    ? asked.generatedNames.filter((name) => typeof name === "string").join("+")
    : "";
  const key = text(asked.componentId) ?? text(names) ?? text(answered.componentId) ?? "design";
  const name = [component.name, answered.name, component.generatedName, answered.generatedName];
  return {
    key,
    name: name.map(text).find((entry) => entry !== null) ?? (names || `Design ${key}`),
    revisionId:
      text(asked.revisionId) ?? text(answered.revisionId) ?? text(component.selectedRevisionId),
  };
}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const config = yield* ServerConfig.ServerConfig;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const observe = Effect.fn("designObserver.observe")(
    function* (read: DesignRead) {
      if (!readOmnitrixServerConfig(config.stateDir).modules.brainstorm.enabled) return;
      let shell = yield* threads.getThreadShell(read.threadId);
      // A subagent reads for its parent, whose build is what gets checked.
      while (
        shell !== null &&
        shell.lineage.relationshipToParent === "subagent" &&
        shell.lineage.parentThreadId !== null
      ) {
        const parent = yield* threads.getThreadShell(shell.lineage.parentThreadId);
        if (parent === null) break;
        shell = parent;
      }
      if (shell === null || shell.projectId === null) return;
      const project = yield* projects.getById(shell.projectId);
      if (Option.isNone(project)) return;
      const result = answerIn(read.response);
      if (result === undefined) return;
      const data = mcpToolData(result);
      const { id } = shell;
      const root = project.value.workspaceRoot;
      if (read.tool === DESIGN_START_TOOL) {
        const asked = record(read.args);
        // Opening a design that already exists does not make it this chat's.
        if (asked.componentId !== undefined) return;
        const { design, projectThreadId } = yield* BrainstormStore.read(root);
        const elsewhere =
          typeof asked.projectId === "string" &&
          design.magicpath !== null &&
          asked.projectId !== design.magicpath.projectId;
        const made = madeComponents(data);
        if (elsewhere || made.length === 0) return;
        yield* recordMade(root, id === projectThreadId ? null : id, made);
        return;
      }
      const readAt = DateTime.formatIso(yield* DateTime.now);
      yield* Effect.tryPromise({
        try: () =>
          recordDesignRead({
            workspaceRoot: root,
            threadId: id,
            ...designIdentity(read.args, data),
            data,
            readAt,
          }),
        catch: (cause) =>
          new BrainstormError({ message: "Could not keep a design's files.", cause }),
      });
    },
    Effect.provide(context),
    // The AI's call has already succeeded; failing to keep a copy must not undo that.
    Effect.catchCause((cause) =>
      Effect.logWarning("Brainstorm could not keep a design's files", cause),
    ),
  );
  return { observe };
});

export const layer = Layer.effect(DesignObserver, make);

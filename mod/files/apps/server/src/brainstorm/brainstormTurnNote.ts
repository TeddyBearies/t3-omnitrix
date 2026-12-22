import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";
import type * as ProjectService from "../project/ProjectService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";

/**
 * Adds a connected chat's canvas to the text its model receives. Turn start is the one
 * place every provider passes through, so no adapter needs to know about Brainstorm.
 * Commands stay verbatim, and an empty turn stays empty so it can still resume.
 */
export const make = Effect.fn("brainstormTurnNote.make")(function* (
  projects: ProjectService.ProjectService["Service"],
) {
  const context = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig
  >();
  const config = yield* ServerConfig.ServerConfig;
  return (
    thread: { readonly id: ThreadId; readonly projectId: ProjectId | null },
    text: string,
  ): Effect.Effect<string> => {
    const { projectId } = thread;
    if (projectId === null || text.trim() === "" || text.trimStart().startsWith("/")) {
      return Effect.succeed(text);
    }
    return Effect.gen(function* () {
      if (!readOmnitrixServerConfig(config.stateDir).modules.brainstorm.enabled) return text;
      const project = yield* projects.getById(projectId);
      if (Option.isNone(project)) return text;
      const note = yield* BrainstormStore.turnNote(project.value.workspaceRoot, thread.id);
      return note === null ? text : `${text}\n\n${note}`;
    }).pipe(
      Effect.provide(context),
      // The canvas is extra context: nothing about it may stop a turn.
      Effect.catchCause(() => Effect.succeed(text)),
    );
  };
});

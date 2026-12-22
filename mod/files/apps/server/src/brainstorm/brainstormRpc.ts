import {
  type BrainstormEditDocInput,
  BrainstormError,
  type BrainstormProjectInput,
  type BrainstormReadAssetInput,
  type BrainstormSaveAssetInput,
  type BrainstormSaveCanvasInput,
  type BrainstormSetProjectThreadInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";

import type * as ProjectService from "../project/ProjectService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";

/** The Brainstorm RPC handlers, which know projects by id and leave the files to the store. */
export const make = Effect.fn("brainstormRpc.make")(function* (
  projects: ProjectService.ProjectService["Service"],
) {
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const workspaceRoot = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.mapError(
        (cause) => new BrainstormError({ message: "Could not read the project.", cause }),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new BrainstormError({ message: "Unknown project." })),
          onSome: (project) => Effect.succeed(project.workspaceRoot),
        }),
      ),
    );
  return {
    subscribe: (input: BrainstormProjectInput) =>
      Stream.unwrap(
        workspaceRoot(input.projectId).pipe(Effect.map(BrainstormStore.subscribe)),
      ).pipe(Stream.provideContext(context)),
    saveCanvas: (input: BrainstormSaveCanvasInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => BrainstormStore.saveCanvas(root, input.threadId, input.canvas)),
        Effect.provide(context),
      ),
    setProjectThread: (input: BrainstormSetProjectThreadInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => BrainstormStore.setProjectThread(root, input.threadId)),
        Effect.provide(context),
      ),
    editDoc: (input: BrainstormEditDocInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => BrainstormStore.editDoc(root, input.threadId, input.ops)),
        Effect.asVoid,
        Effect.provide(context),
      ),
    saveAsset: (input: BrainstormSaveAssetInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) =>
          BrainstormStore.saveAsset(
            root,
            input.mimeType,
            input.data,
            `img-${SecureRandom.uuidV4Unsafe()}`,
          ),
        ),
        Effect.provide(context),
      ),
    readAsset: (input: BrainstormReadAssetInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => BrainstormStore.readAsset(root, input.asset)),
        Effect.provide(context),
      ),
  };
});

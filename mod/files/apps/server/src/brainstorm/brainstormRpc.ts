import {
  type BrainstormCheckBuildInput,
  type BrainstormConnectInput,
  BrainstormError,
  type BrainstormProjectInput,
  type BrainstormSaveAssetInput,
  type BrainstormSaveBriefInput,
  type BrainstormSaveBuildInput,
  type BrainstormSaveCanvasInput,
  type BrainstormSaveConnectionInput,
  type BrainstormScreensInput,
  type BrainstormSetBuildColoursInput,
  type BrainstormSetMapAutoInput,
  type BrainstormSetProjectThreadInput,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";

import type * as ExternalMcpService from "../mcp/ExternalMcpService.ts";
import type * as ProjectService from "../project/ProjectService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import * as BuildRecord from "./buildRecord.ts";
import { checkDesigns, designsOfBuild, hasNewColours } from "./checkBuild.ts";
import * as MagicPathPages from "./magicPathPages.ts";
import * as MagicPathProject from "./magicPathProject.ts";

type ExternalMcp = Option.Option<ExternalMcpService.ExternalMcpService["Service"]>;

/** The Brainstorm RPC handlers, which know projects by id and leave the files to the store. */
export const make = Effect.fn("brainstormRpc.make")(function* (
  projects: ProjectService.ProjectService["Service"],
) {
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const projectOf = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.mapError(
        (cause) => new BrainstormError({ message: "Could not read the project.", cause }),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new BrainstormError({ message: "Unknown project." })),
          onSome: (project) => Effect.succeed(project),
        }),
      ),
    );
  const workspaceRoot = (projectId: ProjectId) =>
    projectOf(projectId).pipe(Effect.map((project) => project.workspaceRoot));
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
    saveBrief: (input: BrainstormSaveBriefInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) =>
          BrainstormStore.saveBrief(root, input.threadId, input.title, input.patch),
        ),
        Effect.asVoid,
        Effect.provide(context),
      ),
    saveConnection: (input: BrainstormSaveConnectionInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) =>
          BrainstormStore.saveConnection(root, input.threadId, input.change, "you"),
        ),
        Effect.asVoid,
        Effect.provide(context),
      ),
    checkBuild: Effect.fn("brainstormRpc.checkBuild")(function* (
      input: BrainstormCheckBuildInput,
      worktreeOf: (threadId: ThreadId) => Effect.Effect<string | null>,
    ) {
      const root = yield* workspaceRoot(input.projectId);
      const worktree = input.threadId === null ? null : yield* worktreeOf(input.threadId);
      return yield* Effect.tryPromise({
        try: () =>
          checkDesigns({
            workspaceRoot: root,
            workRoot: worktree ?? root,
            threadId: input.threadId,
            folder: input.folder,
          }),
        catch: (cause) =>
          new BrainstormError({ message: "Could not check the design files.", cause }),
      });
    }),
    listScreens: (input: BrainstormScreensInput, externalMcp: ExternalMcp) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => BuildRecord.listScreens(root, externalMcp, input.threadId)),
        Effect.provide(context),
      ),
    saveBuild: Effect.fn("brainstormRpc.saveBuild")(function* (
      input: BrainstormSaveBuildInput,
      externalMcp: ExternalMcp,
      worktreeOf: (threadId: ThreadId) => Effect.Effect<string | null>,
    ) {
      const root = yield* workspaceRoot(input.projectId);
      const build = yield* BuildRecord.saveBuild(root, externalMcp, input);
      if (build === null) return { screens: 0, newColours: false };
      const worktree = input.threadId === null ? null : yield* worktreeOf(input.threadId);
      // Not knowing the app's colours is a reason to ask, not to fail the build.
      const newColours = yield* Effect.tryPromise({
        try: () =>
          hasNewColours({
            workspaceRoot: root,
            workRoot: worktree ?? root,
            designs: designsOfBuild(build),
          }),
        catch: (cause) => new BrainstormError({ message: "Could not compare the colours.", cause }),
      }).pipe(Effect.orElseSucceed(() => true));
      return { screens: build.designs.length, newColours };
    }, Effect.provide(context)),
    setBuildColours: (input: BrainstormSetBuildColoursInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => BuildRecord.setBuildColours(root, input.folder, input.colours)),
        Effect.provide(context),
      ),
    connect: (input: BrainstormConnectInput, externalMcp: ExternalMcp) =>
      projectOf(input.projectId).pipe(
        Effect.flatMap((project) =>
          MagicPathProject.connect(project.workspaceRoot, externalMcp, {
            target: input.target,
            projectTitle: project.title,
          }),
        ),
        Effect.asVoid,
        Effect.provide(context),
      ),
    disconnect: (input: BrainstormProjectInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap(MagicPathProject.disconnect),
        Effect.asVoid,
        Effect.provide(context),
      ),
    updateMap: (
      input: BrainstormProjectInput,
      externalMcp: ExternalMcp,
      titleOf: (threadId: ThreadId) => Effect.Effect<string | null>,
    ) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => MagicPathPages.updateMap(root, externalMcp, titleOf)),
        Effect.provide(context),
      ),
    setMapAuto: (input: BrainstormSetMapAutoInput) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => MagicPathPages.setAuto(root, input.auto)),
        Effect.asVoid,
        Effect.provide(context),
      ),
    checkPlan: (input: BrainstormProjectInput, externalMcp: ExternalMcp) =>
      workspaceRoot(input.projectId).pipe(
        Effect.flatMap((root) => MagicPathProject.checkPlan(root, externalMcp)),
        Effect.asVoid,
        Effect.provide(context),
      ),
  };
});

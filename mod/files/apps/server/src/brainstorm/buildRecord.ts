// @effect-diagnostics nodeBuiltinImport:off
/**
 * What the user handed off. On Build it, Omnitrix asks MagicPath for each chosen screen itself,
 * keeps those exact files and writes down the list, so the check has something fixed to test
 * against and the AI cannot skip a screen. It lives in <project>/.omnitrix/brainstorm/builds/.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  BrainstormError,
  type BrainstormBuildColours,
  type BrainstormScreens,
  type BrainstormSaveBuildInput,
  type ThreadId,
} from "@t3tools/contracts";
import { cleanLine } from "@t3tools/shared/brainstormBoard";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import type * as ExternalMcpService from "../mcp/ExternalMcpService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import {
  type DesignManifestFile,
  extractDesignFiles,
  prepareDesignFolder,
  writeDesignFiles,
} from "./designSource.ts";
import { caller } from "./magicPathProject.ts";

type Mcp = Option.Option<ExternalMcpService.ExternalMcpService["Service"]>;

export interface BuildRecord {
  readonly version: 1;
  /** The hand-off folder, such as `design-handoff/sign-in-1a2b3c4d`. */
  readonly folder: string;
  readonly savedAt: string;
  readonly threadId: string | null;
  readonly colours: BrainstormBuildColours | null;
  readonly designs: ReadonlyArray<{
    readonly componentId: string;
    readonly name: string;
    readonly revisionId: string | null;
    readonly files: ReadonlyArray<DesignManifestFile>;
  }>;
}

const PAGE_SIZE = 100;
const MAX_LIST_PAGES = 3;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const digits = (value: unknown) => {
  const id = typeof value === "number" ? String(value) : value;
  return typeof id === "string" && /^\d{1,32}$/.test(id) ? id : null;
};

const handoffId = (folder: string) =>
  /^design-handoff\/([a-z0-9][a-z0-9-]{0,80})$/.exec(folder)?.[1] ?? null;

const BUILDS = ".omnitrix/brainstorm/builds";

/** Where a screen's saved files are, relative to the project. */
export const buildFilesPath = (folder: string, componentId: string) =>
  `${BUILDS}/${handoffId(folder)}/${componentId}/files`;

async function readBuild(workspaceRoot: string, id: string): Promise<BuildRecord | null> {
  try {
    const parsed = JSON.parse(
      await NodeFSP.readFile(NodePath.join(workspaceRoot, BUILDS, id, "record.json"), "utf8"),
    ) as BuildRecord;
    return parsed?.version === 1 && Array.isArray(parsed.designs) ? parsed : null;
  } catch {
    return null;
  }
}

/** The list for this hand-off, or else the newest one saved for this chat. */
export async function findBuild(
  workspaceRoot: string,
  folder: string | null,
  threadId: string | null,
): Promise<BuildRecord | null> {
  if (folder !== null) {
    const id = handoffId(folder);
    return id === null ? null : readBuild(workspaceRoot, id);
  }
  if (threadId === null) return null;
  const names = await NodeFSP.readdir(NodePath.join(workspaceRoot, BUILDS)).catch(
    () => [] as string[],
  );
  const saved = await Promise.all(names.map((name) => readBuild(workspaceRoot, name)));
  return (
    saved
      .filter((entry) => entry !== null && entry.threadId === threadId)
      .toSorted((a, b) => b!.savedAt.localeCompare(a!.savedAt))[0] ?? null
  );
}

/** The screens in a component list, or `null` when the answer holds no list. */
function screensIn(data: unknown) {
  const answer = record(data);
  const list = [data, answer.components, answer.items, answer.data].find(Array.isArray);
  if (list === undefined) return null;
  return (list as ReadonlyArray<unknown>).flatMap((value) => {
    const entry = record(value);
    const componentId = digits(entry.componentId) ?? digits(entry.id);
    if (componentId === null) return [];
    const name = cleanLine(text(entry.name) ?? text(entry.generatedName) ?? "", 100);
    return [{ componentId, name: name || `Screen ${componentId.slice(-4)}` }];
  });
}

/** The project's screens on MagicPath, with the ones this chat made marked. */
export const listScreens = Effect.fn("buildRecord.listScreens")(function* (
  workspaceRoot: string,
  externalMcp: Mcp,
  threadId: ThreadId | null,
) {
  const { design, projectThreadId } = yield* BrainstormStore.read(workspaceRoot);
  if (design.magicpath === null) {
    return yield* new BrainstormError({ message: "Connect this project to MagicPath first." });
  }
  const call = caller(externalMcp, design.quota);
  const screens: Array<{ componentId: string; name: string }> = [];
  let afterId: string | null = null;
  let calls = 0;
  while (calls < MAX_LIST_PAGES) {
    const data: unknown = yield* call("list_components", {
      projectId: design.magicpath.projectId,
      limit: PAGE_SIZE,
      ...(afterId === null ? {} : { afterId }),
    });
    calls += 1;
    const found = screensIn(data);
    if (found === null) {
      return yield* new BrainstormError({ message: "Could not read your screens from MagicPath." });
    }
    screens.push(...found);
    const more = record(data).hasMore === true || found.length === PAGE_SIZE;
    afterId = found.at(-1)?.componentId ?? null;
    if (!more || afterId === null) break;
  }
  // The project's own chat is kept as `null` on the map.
  const own = threadId === projectThreadId ? null : threadId;
  const made = new Set(design.map?.pages.find((page) => page.threadId === own)?.made ?? []);
  return {
    screens: screens.map((screen) => ({ ...screen, mine: made.has(screen.componentId) })),
    calls,
  } satisfies BrainstormScreens;
});

/** One save at a time, so two presses cannot write over each other. */
const saving = Semaphore.makeUnsafe(1);

const onDisk = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (cause) =>
      new BrainstormError({ message: "Could not save the design files in this project.", cause }),
  });

/**
 * Fetches each chosen screen and keeps its files. Either all are saved or none: a half list
 * would let a build pass without the rest. Choosing none forgets an earlier list.
 */
export const saveBuild = Effect.fn("buildRecord.saveBuild")(function* (
  workspaceRoot: string,
  externalMcp: Mcp,
  input: Pick<BrainstormSaveBuildInput, "threadId" | "folder" | "screens">,
  fetchImpl?: typeof fetch,
) {
  const id = handoffId(input.folder);
  if (id === null) {
    return yield* new BrainstormError({ message: "That is not a hand-off folder." });
  }
  const directory = NodePath.join(workspaceRoot, BUILDS, id);
  const partial = `${directory}.partial`;
  const remove = (path: string) => onDisk(() => NodeFSP.rm(path, { recursive: true, force: true }));
  return yield* saving.withPermits(1)(
    Effect.gen(function* () {
      if (input.screens.length === 0) {
        yield* remove(directory);
        return null;
      }
      const { design } = yield* BrainstormStore.read(workspaceRoot);
      if (design.magicpath === null) {
        return yield* new BrainstormError({ message: "Connect this project to MagicPath first." });
      }
      const call = caller(externalMcp, design.quota);
      yield* onDisk(() => prepareDesignFolder(workspaceRoot, "builds"));
      yield* remove(partial);
      const designs: Array<BuildRecord["designs"][number]> = [];
      for (const screen of input.screens) {
        const componentId = digits(screen.componentId);
        const failed = (why: string) =>
          new BrainstormError({
            message: `Saved ${designs.length} of ${input.screens.length} screens, so nothing was started. “${screen.name}”: ${why}`,
          });
        if (componentId === null) return yield* failed("not a MagicPath screen.");
        const data = yield* call("get_component_code_context", { componentId }).pipe(
          Effect.mapError((error) => failed(error.message)),
        );
        const files = extractDesignFiles(data);
        if (files.length === 0) return yield* failed("MagicPath sent no files.");
        const saved = yield* onDisk(() =>
          writeDesignFiles(NodePath.join(partial, componentId), files, fetchImpl),
        );
        const answer = record(data);
        designs.push({
          componentId,
          name: cleanLine(screen.name, 100),
          revisionId:
            digits(answer.revisionId) ?? digits(record(answer.component).selectedRevisionId),
          files: saved,
        });
      }
      const build: BuildRecord = {
        version: 1,
        folder: input.folder,
        savedAt: DateTime.formatIso(yield* DateTime.now),
        threadId: input.threadId,
        colours: null,
        designs,
      };
      yield* onDisk(async () => {
        await NodeFSP.writeFile(
          NodePath.join(partial, "record.json"),
          `${JSON.stringify(build, null, 2)}\n`,
        );
        await NodeFSP.rm(directory, { recursive: true, force: true });
        await NodeFSP.rename(partial, directory);
      });
      return build;
    }).pipe(Effect.ensuring(Effect.ignore(remove(partial)))),
  );
});

/** Notes what the user said about the designs' colours and fonts. */
export const setBuildColours = Effect.fn("buildRecord.setBuildColours")(function* (
  workspaceRoot: string,
  folder: string,
  colours: BrainstormBuildColours,
) {
  const id = handoffId(folder);
  const build = id === null ? null : yield* onDisk(() => readBuild(workspaceRoot, id));
  if (id === null || build === null) {
    return yield* new BrainstormError({ message: "Those screens are no longer saved." });
  }
  yield* onDisk(() =>
    NodeFSP.writeFile(
      NodePath.join(workspaceRoot, BUILDS, id, "record.json"),
      `${JSON.stringify({ ...build, colours } satisfies BuildRecord, null, 2)}\n`,
    ),
  );
});

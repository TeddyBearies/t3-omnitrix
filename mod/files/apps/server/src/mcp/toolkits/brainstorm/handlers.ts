import { type BrainstormBoard, OrchestratorMcpFailure, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { briefText, magicPathProjectUrl } from "@t3tools/shared/brainstormBoard";

import * as BrainstormStore from "../../../brainstorm/BrainstormStore.ts";
import { checkDesigns } from "../../../brainstorm/checkBuild.ts";
import * as ServerConfig from "../../../config.ts";
import { readOmnitrixServerConfig } from "../../../omnitrixConfig.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { BrainstormToolkit } from "./tools.ts";

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** The calling chat's canvas. A subagent works on its parent's, so the tree stays two levels deep. */
const callerCanvas = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  if (!readOmnitrixServerConfig(config.stateDir).modules.brainstorm.enabled) {
    return yield* refused("Brainstorm is turned off in Settings → Omnitrix.");
  }
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const shellOf = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
  let shell = scope.thread === undefined ? null : yield* shellOf(scope.thread.threadId);
  while (
    shell !== null &&
    shell.lineage.relationshipToParent === "subagent" &&
    shell.lineage.parentThreadId !== null
  ) {
    const parent = yield* shellOf(shell.lineage.parentThreadId);
    if (parent === null) break;
    shell = parent;
  }
  if (shell === null || shell.projectId === null) {
    return yield* refused("This chat is not part of a project.");
  }
  const project = yield* projects.getById(shell.projectId).pipe(Effect.mapError(unavailable));
  if (Option.isNone(project)) return yield* refused("This chat's project no longer exists.");
  return {
    threadId: shell.id,
    title: shell.title,
    root: project.value.workspaceRoot,
    /** Where the chat edits files. */
    workRoot: shell.worktreePath ?? project.value.workspaceRoot,
  };
});

const kindOf = (url: URL): BrainstormBoard["kind"] => {
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return "local";
  return url.hostname === "magicpath.ai" || url.hostname.endsWith(".magicpath.ai")
    ? "magicpath"
    : "web";
};

const summaries = (boards: ReadonlyArray<{ readonly title: string; readonly url: string }>) =>
  boards.map(({ title, url }) => ({ title, url }));

export const layer = McpToolAccess.toLayer(BrainstormToolkit, {
  brainstorm_context: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const caller = yield* callerCanvas;
      const snapshot = yield* BrainstormStore.read(caller.root).pipe(
        Effect.mapError((error) => refused(error.message)),
      );
      const own = snapshot.chats.find((chat) => chat.threadId === caller.threadId)?.canvas;
      const shown = own !== undefined && own.boards.length > 0 ? own : snapshot.project;
      const design = snapshot.design;
      const work = design?.canvases.find((entry) => entry.chats.includes(caller.threadId));
      const projectId = design?.magicpath?.projectId;
      const connection = BrainstormStore.connectionOf(design, caller.threadId);
      return {
        connection: {
          connected: connection.connected,
          how: connection.how,
          openComments: BrainstormStore.openCommentLines(connection),
        },
        otherComments:
          snapshot.projectThreadId !== caller.threadId
            ? []
            : (design?.connections ?? [])
                .filter((entry) => entry.threadId !== caller.threadId)
                .map((entry) => ({
                  threadId: entry.threadId,
                  comments: BrainstormStore.openCommentLines(entry),
                }))
                .filter((entry) => entry.comments.length > 0),
        onScreen: shown?.boards.find((board) => board.id === shown.activeBoardId)?.url ?? null,
        chat: summaries(own?.boards ?? []),
        project: summaries(snapshot.project?.boards ?? []),
        otherChats: snapshot.chats
          .filter((chat) => chat.threadId !== caller.threadId && chat.canvas.boards.length > 0)
          .map((chat) => ({
            threadId: chat.threadId,
            title: chat.canvas.title || "Chat",
            boards: summaries(chat.canvas.boards),
          })),
        magicpath:
          projectId === undefined ? null : { projectId, url: magicPathProjectUrl(projectId) },
        brief: {
          chat: work === undefined ? null : briefText(work.brief) || null,
          project: design === undefined ? null : briefText(design.brief) || null,
        },
      };
    }),
  ),
  brainstorm_save_board: McpToolAccess.actsAsCaller(({ url, title, level }) =>
    Effect.gen(function* () {
      const parsed = URL.canParse(url) ? new URL(url) : null;
      if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
        return yield* refused("Give a full http or https link.");
      }
      const caller = yield* callerCanvas;
      const snapshot = yield* BrainstormStore.read(caller.root).pipe(
        Effect.mapError((error) => refused(error.message)),
      );
      const target = level ?? (snapshot.projectThreadId === caller.threadId ? "project" : "chat");
      const kind = kindOf(parsed);
      const newId = `${kind}-${SecureRandom.uuidV4Unsafe()}`;
      const name = BrainstormStore.cleanTitle(title ?? "") || parsed.hostname;
      yield* BrainstormStore.updateCanvas(
        caller.root,
        target === "chat" ? caller.threadId : null,
        (current) => {
          const boards = current?.boards ?? [];
          const existing = boards.find((board) => board.url === parsed.href);
          return {
            boards:
              existing === undefined
                ? [...boards, { id: newId, kind, title: name, url: parsed.href }]
                : boards.map((board) =>
                    board.id === existing.id && title !== undefined
                      ? { ...board, title: name }
                      : board,
                  ),
            activeBoardId: existing?.id ?? newId,
            ...(target === "chat"
              ? { attached: current?.attached ?? true, title: caller.title }
              : {}),
          };
        },
      ).pipe(Effect.mapError((error) => refused(error.message)));
      return { level: target, title: name };
    }),
  ),
  brainstorm_brief: McpToolAccess.actsAsCaller(({ level, ...patch }) =>
    Effect.gen(function* () {
      if (Object.values(patch).every((value) => value === undefined)) {
        return yield* refused("Give at least one part of the brief.");
      }
      const caller = yield* callerCanvas;
      const snapshot = yield* BrainstormStore.read(caller.root).pipe(
        Effect.mapError((error) => refused(error.message)),
      );
      const target = level ?? (snapshot.projectThreadId === caller.threadId ? "project" : "chat");
      yield* BrainstormStore.saveBrief(
        caller.root,
        target === "chat" ? caller.threadId : null,
        caller.title,
        patch,
      ).pipe(Effect.mapError((error) => refused(error.message)));
      return { level: target };
    }),
  ),
  brainstorm_comment: McpToolAccess.actsAsCaller(({ text, commentId, threadId }) =>
    Effect.gen(function* () {
      const caller = yield* callerCanvas;
      const snapshot = yield* BrainstormStore.read(caller.root).pipe(
        Effect.mapError((error) => refused(error.message)),
      );
      if (
        threadId !== undefined &&
        threadId !== caller.threadId &&
        snapshot.projectThreadId !== caller.threadId
      ) {
        return yield* refused("Only the project's Brainstorm chat can answer for another chat.");
      }
      // The project chat may name a comment without saying whose board it is on.
      const owner =
        threadId ??
        snapshot.design?.connections?.find((entry) =>
          entry.comments.some((comment) => comment.id === commentId),
        )?.threadId ??
        caller.threadId;
      if (owner !== caller.threadId && snapshot.projectThreadId !== caller.threadId) {
        return yield* refused("That comment is on another chat's board.");
      }
      const saved = yield* BrainstormStore.saveConnection(
        caller.root,
        ThreadId.make(owner),
        { type: "say", commentId: commentId ?? null, text },
        "ai",
      ).pipe(Effect.mapError((error) => refused(error.message)));
      return { commentId: saved ?? "" };
    }),
  ),
  brainstorm_check_build: McpToolAccess.readsAsCaller(({ handoff }) =>
    Effect.gen(function* () {
      const caller = yield* callerCanvas;
      return yield* Effect.tryPromise({
        try: () =>
          checkDesigns({
            workspaceRoot: caller.root,
            workRoot: caller.workRoot,
            threadId: caller.threadId,
            folder: handoff ?? null,
          }),
        catch: () => refused("Could not check the design files."),
      });
    }),
  ),
});

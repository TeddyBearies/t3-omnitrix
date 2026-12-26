/**
 * What the MagicPath canvas should show of the project's map: one page per chat, how each
 * connects, and the comments still open. The server draws from this and the app reads it to say
 * whether MagicPath is behind, so both work it out the same way.
 */
import type { BrainstormDesign, ThreadId } from "@t3tools/contracts";

import { cleanLine } from "./brainstormBoard.ts";

export interface BrainstormPagePlan {
  /** `null` is the project's page. */
  readonly threadId: ThreadId | null;
  readonly made: ReadonlyArray<string>;
  readonly connected: boolean;
  readonly how: string;
  /** Open comments, one note each. */
  readonly notes: ReadonlyArray<string>;
}

export function pagePlan(
  design: BrainstormDesign,
  projectThreadId: ThreadId | null,
): ReadonlyArray<BrainstormPagePlan> {
  const pages = design.map?.pages ?? [];
  const ofProject = (threadId: ThreadId | null) =>
    threadId === null || threadId === projectThreadId;
  const chats = new Set<ThreadId>();
  for (const entry of design.connections ?? []) chats.add(entry.threadId);
  for (const work of design.canvases) for (const id of work.chats) chats.add(id);
  for (const page of pages) {
    if (page.threadId !== null && page.made.length > 0) chats.add(page.threadId);
  }
  const project: BrainstormPagePlan = {
    threadId: null,
    made: [...new Set(pages.filter((page) => ofProject(page.threadId)).flatMap((p) => p.made))],
    connected: true,
    how: "",
    notes: [],
  };
  return [
    project,
    ...[...chats]
      .filter((id) => id !== projectThreadId)
      .sort()
      .map((threadId) => {
        const connection = design.connections?.find((entry) => entry.threadId === threadId);
        return {
          threadId,
          made: pages.find((page) => page.threadId === threadId)?.made ?? [],
          connected: connection?.connected ?? true,
          how: connection?.how ?? "",
          notes: (connection?.comments ?? [])
            .filter((comment) => !comment.done)
            .map((comment) =>
              comment.messages
                .slice(-3)
                .map((message) => `${message.by === "ai" ? "AI" : "You"}: ${message.text}`)
                .join("\n")
                .slice(0, 1_500),
            ),
        };
      }),
  ];
}

/** A short fingerprint (FNV-1a), enough to tell whether the map changed. */
function pageSignature(plan: ReadonlyArray<BrainstormPagePlan>): string {
  const text = JSON.stringify(plan);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}-${text.length}`;
}

/** Pages holding a design that is not in their frame yet. */
export function loosePages(
  design: BrainstormDesign,
  plan: ReadonlyArray<BrainstormPagePlan>,
): ReadonlyArray<BrainstormPagePlan> {
  const pages = design.map?.pages ?? [];
  return plan.filter((entry) => {
    const framed = pages.find((page) => page.threadId === entry.threadId)?.framed ?? [];
    return entry.made.some((id) => !framed.includes(id));
  });
}

/** A chat's title as its frame is named. */
export const pageTitle = (title: string) => cleanLine(title, 80);

/**
 * Chat pages whose frame still has an older title. Only a title that is actually known counts, so
 * a chat that is not loaded never looks renamed.
 */
const renamedPages = (
  design: BrainstormDesign,
  titleOf: (threadId: ThreadId) => string | null,
) =>
  (design.map?.pages ?? []).filter((page) => {
    if (page.threadId === null || page.frameShapeId === null) return false;
    const title = pageTitle(titleOf(page.threadId) ?? "");
    return title !== "" && title !== page.title;
  });

/** What an update would do, or `null` when MagicPath already shows the map. */
export function mapPending(
  design: BrainstormDesign,
  projectThreadId: ThreadId | null,
  titleOf: (threadId: ThreadId) => string | null = () => null,
) {
  if (design.magicpath === null) return null;
  const plan = pagePlan(design, projectThreadId);
  const drawn = design.map?.drawn.length ?? 0;
  if (plan.length === 1 && plan[0]!.made.length === 0 && drawn === 0) return null;
  const signature = pageSignature(plan);
  const loose = loosePages(design, plan);
  const renamed = renamedPages(design, titleOf).length;
  if (loose.length === 0 && renamed === 0 && signature === design.map?.shown) return null;
  const reframes = loose.some((entry) =>
    design.map?.pages.some((page) => page.threadId === entry.threadId && page.frameShapeId),
  );
  const redraw = loose.length > 0 || signature !== design.map?.shown;
  return {
    /** Changes whenever there is something new to show. */
    key: `${signature}:${renamed}`,
    signature,
    /** One to read the canvas, one a frame or new name; new lines cost a clear and a draw. */
    calls: 1 + loose.length + renamed + (redraw ? (drawn > 0 || reframes ? 2 : 1) : 0),
  };
}

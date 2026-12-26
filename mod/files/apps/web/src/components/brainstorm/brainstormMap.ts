/* oxlint-disable t3code/no-untranslated-copy -- every string here is a message written for the model */
import type {
  BrainstormComment,
  BrainstormConnection,
  BrainstormDesign,
  ThreadId,
} from "@t3tools/contracts";

/** A board nobody has said anything about counts as connected. */
export const connectionFor = (design: BrainstormDesign, threadId: ThreadId): BrainstormConnection =>
  design.connections?.find((entry) => entry.threadId === threadId) ?? {
    threadId,
    connected: true,
    how: "",
    comments: [],
  };

export const openCommentCount = (design: BrainstormDesign) =>
  (design.connections ?? []).flatMap((entry) => entry.comments).filter((comment) => !comment.done)
    .length;

const said = (comment: BrainstormComment) =>
  comment.messages
    .map((message) => `${message.by === "ai" ? "AI" : "Me"}: ${message.text}`)
    .join("\n");

/** Asks the board's chat to answer one comment in its thread. */
export function answerCommentPrompt(comment: BrainstormComment): string {
  return `Answer the comment on my Brainstorm map with brainstorm_comment, commentId ${comment.id}. It is about how this chat's board connects to the project board. Reply there in a sentence or two, and change no files.\n\n${said(comment)}`;
}

/** What the hand-off says about a board's connection, or "" when there is nothing to say. */
export function connectionSummary(connection: BrainstormConnection): string {
  const open = connection.comments.filter((comment) => !comment.done);
  return [
    connection.connected
      ? connection.how
      : `Not connected to the project board, so it keeps to its own screens and brief. ${connection.how}`.trim(),
    ...(open.length === 0 ? [] : ["Still open:", ...open.map(said)]),
  ]
    .filter((line) => line !== "")
    .join("\n\n");
}

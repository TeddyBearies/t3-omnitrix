import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const BrainstormBoardKindSchema = Schema.Literals(["magicpath", "local", "web"]);

export const BrainstormBoard = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: BrainstormBoardKindSchema,
  title: Schema.String.check(Schema.isMaxLength(200)),
  url: Schema.String.check(Schema.isMaxLength(4_096)),
});
export type BrainstormBoard = typeof BrainstormBoard.Type;

/** The boards of one level: the project itself, or one chat under it. */
export const BrainstormCanvas = Schema.Struct({
  boards: Schema.Array(BrainstormBoard).check(Schema.isMaxLength(50)),
  activeBoardId: Schema.String.check(Schema.isMaxLength(128)),
  /** Chats only: whether the chat's agent is told about this canvas. */
  attached: Schema.optionalKey(Schema.Boolean),
  /** Chats only: the chat's title when saved, shown once the chat is gone. */
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type BrainstormCanvas = typeof BrainstormCanvas.Type;

const ItemId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

export const BrainstormItemType = Schema.Literals([
  "note",
  "text",
  "group",
  "image",
  "link",
  "file",
  "design",
  "draw",
]);
export type BrainstormItemType = typeof BrainstormItemType.Type;

export const BrainstormColor = Schema.Literals(["yellow", "pink", "blue", "green", "purple", "gray"]);
export type BrainstormColor = typeof BrainstormColor.Type;

/** One thing on a brainstorm board, placed freely. Which fields matter depends on its type. */
export const BrainstormItem = Schema.Struct({
  id: ItemId,
  type: BrainstormItemType,
  x: Schema.Finite,
  y: Schema.Finite,
  w: Schema.Finite,
  h: Schema.Finite,
  /** A note's or text's words, a group's title, a link's or file's name, an image's caption. */
  text: Schema.String.check(Schema.isMaxLength(4_000)),
  color: Schema.optionalKey(BrainstormColor),
  starred: Schema.optionalKey(Schema.Boolean),
  fromAi: Schema.optionalKey(Schema.Boolean),
  /** Links and design boards. */
  url: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_096))),
  /** Files and images that live in the project, relative to its folder. */
  path: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
  /** Images dropped or pasted in: the saved copy's name. */
  asset: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  /** Design boards: the id of the board on the design canvas. */
  ref: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  /** Drawings: x, y pairs relative to the item. */
  points: Schema.optionalKey(Schema.Array(Schema.Finite).check(Schema.isMaxLength(6_000))),
});
export type BrainstormItem = typeof BrainstormItem.Type;

export const BrainstormLink = Schema.Struct({
  id: ItemId,
  from: ItemId,
  to: ItemId,
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type BrainstormLink = typeof BrainstormLink.Type;

/** One level's free-form board: what is on it and how it is connected. */
export const BrainstormDoc = Schema.Struct({
  /** Its name, once the user or an agent gave it one. */
  name: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  items: Schema.Array(BrainstormItem).check(Schema.isMaxLength(800)),
  links: Schema.Array(BrainstormLink).check(Schema.isMaxLength(800)),
});
export type BrainstormDoc = typeof BrainstormDoc.Type;

/** Boards change by operation, so the user and the model never overwrite each other. */
export const BrainstormOp = Schema.Union([
  Schema.Struct({ type: Schema.Literal("put"), item: BrainstormItem }),
  Schema.Struct({
    type: Schema.Literal("patch"),
    id: ItemId,
    x: Schema.optionalKey(Schema.Finite),
    y: Schema.optionalKey(Schema.Finite),
    w: Schema.optionalKey(Schema.Finite),
    h: Schema.optionalKey(Schema.Finite),
    text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000))),
    color: Schema.optionalKey(BrainstormColor),
    starred: Schema.optionalKey(Schema.Boolean),
    url: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_096))),
  }),
  /** Items or connections, by id; an item's connections go with it. */
  Schema.Struct({ type: Schema.Literal("remove"), ids: Schema.Array(ItemId).check(Schema.isMaxLength(800)) }),
  Schema.Struct({ type: Schema.Literal("link"), link: BrainstormLink }),
  Schema.Struct({ type: Schema.Literal("name"), name: Schema.String.check(Schema.isMaxLength(200)) }),
  Schema.Struct({ type: Schema.Literal("clear") }),
]);
export type BrainstormOp = typeof BrainstormOp.Type;

export const BrainstormEditDocInput = Schema.Struct({
  projectId: ProjectId,
  /** `null` edits the project board. */
  threadId: Schema.NullOr(ThreadId),
  ops: Schema.Array(BrainstormOp).check(Schema.isMaxLength(800)),
});
export type BrainstormEditDocInput = typeof BrainstormEditDocInput.Type;

export const BrainstormSaveAssetInput = Schema.Struct({
  projectId: ProjectId,
  mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  /** Base64 of the picture, already shrunk. */
  data: Schema.String.check(Schema.isMaxLength(6_000_000)),
});
export type BrainstormSaveAssetInput = typeof BrainstormSaveAssetInput.Type;

export const BrainstormSavedAsset = Schema.Struct({
  asset: Schema.String,
  /** The picture's place in the project folder, which an agent can open. */
  path: Schema.String,
});
export type BrainstormSavedAsset = typeof BrainstormSavedAsset.Type;

export const BrainstormReadAssetInput = Schema.Struct({
  projectId: ProjectId,
  asset: Schema.String.check(Schema.isMaxLength(128)),
});
export type BrainstormReadAssetInput = typeof BrainstormReadAssetInput.Type;

export const BrainstormAssetData = Schema.Struct({ dataUrl: Schema.String });
export type BrainstormAssetData = typeof BrainstormAssetData.Type;

export const BrainstormSnapshot = Schema.Struct({
  project: Schema.NullOr(BrainstormCanvas),
  chats: Schema.Array(Schema.Struct({ threadId: ThreadId, canvas: BrainstormCanvas })),
  /** The chat that answers questions about the project canvas, once one exists. */
  projectThreadId: Schema.NullOr(ThreadId),
  /** Free-form boards; `threadId: null` is the project's. */
  docs: Schema.optionalKey(
    Schema.Array(Schema.Struct({ threadId: Schema.NullOr(ThreadId), doc: BrainstormDoc })),
  ),
});
export type BrainstormSnapshot = typeof BrainstormSnapshot.Type;

export const BrainstormProjectInput = Schema.Struct({ projectId: ProjectId });
export type BrainstormProjectInput = typeof BrainstormProjectInput.Type;

export const BrainstormSaveCanvasInput = Schema.Struct({
  projectId: ProjectId,
  /** `null` saves the project canvas. */
  threadId: Schema.NullOr(ThreadId),
  /** `null` removes a chat's canvas. */
  canvas: Schema.NullOr(BrainstormCanvas),
});
export type BrainstormSaveCanvasInput = typeof BrainstormSaveCanvasInput.Type;

export const BrainstormSetProjectThreadInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
});
export type BrainstormSetProjectThreadInput = typeof BrainstormSetProjectThreadInput.Type;

export class BrainstormError extends Schema.TaggedError<BrainstormError>()("BrainstormError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

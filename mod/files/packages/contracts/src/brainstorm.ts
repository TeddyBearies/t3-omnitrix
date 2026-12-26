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

export const BrainstormColor = Schema.Literals([
  "yellow",
  "pink",
  "blue",
  "green",
  "purple",
  "gray",
]);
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

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/** What is being made, in the user's words. Every field may be empty. */
export const BrainstormBrief = Schema.Struct({
  what: Text(4_000),
  who: Text(1_000),
  must: Text(4_000),
  avoid: Text(4_000),
  questions: Text(4_000),
  /** Anything else, such as what was carried over from the old Notes board. */
  notes: Text(16_000),
  /** Project-relative or absolute paths of files that go with it. */
  files: Schema.Array(Text(1_024)).check(Schema.isMaxLength(60)),
});
export type BrainstormBrief = typeof BrainstormBrief.Type;

/** A MagicPath project id: digits, as MagicPath writes them. */
export const BrainstormMagicPathProject = Schema.Struct({
  projectId: Schema.String.check(Schema.isMaxLength(32)),
  name: Text(200),
  connectedAt: Text(40),
});
export type BrainstormMagicPathProject = typeof BrainstormMagicPathProject.Type;

/** What MagicPath last said about the account's calls. `unlimited` means a paid plan. */
export const BrainstormQuota = Schema.Struct({
  remaining: Schema.Int,
  limit: Schema.NullOr(Schema.Int),
  unlimited: Schema.Boolean,
  resetsAt: Schema.NullOr(Text(40)),
  readAt: Text(40),
});
export type BrainstormQuota = typeof BrainstormQuota.Type;

/** One piece of work: its brief and the chats on it. */
export const BrainstormWork = Schema.Struct({
  id: ItemId,
  title: Text(200),
  chats: Schema.Array(ThreadId).check(Schema.isMaxLength(100)),
  brief: BrainstormBrief,
});
export type BrainstormWork = typeof BrainstormWork.Type;

export const BrainstormMessage = Schema.Struct({
  by: Schema.Literals(["you", "ai"]),
  text: Text(2_000),
  at: Text(40),
});
export type BrainstormMessage = typeof BrainstormMessage.Type;

/** A short thread about how a chat's board connects to the project. Only the user closes it. */
export const BrainstormComment = Schema.Struct({
  id: ItemId,
  done: Schema.Boolean,
  messages: Schema.Array(BrainstormMessage).check(Schema.isMaxLength(100)),
});
export type BrainstormComment = typeof BrainstormComment.Type;

/** How one chat's board relates to the project board. */
export const BrainstormConnection = Schema.Struct({
  threadId: ThreadId,
  connected: Schema.Boolean,
  /** In the user's words, such as "adds sign-in before Home". */
  how: Text(300),
  comments: Schema.Array(BrainstormComment).check(Schema.isMaxLength(100)),
});
export type BrainstormConnection = typeof BrainstormConnection.Type;

/** A chat's page on MagicPath: the frame its designs sit in. A `null` chat is the project's. */
export const BrainstormPage = Schema.Struct({
  threadId: Schema.NullOr(ThreadId),
  /** Designs this chat made, by MagicPath component id. */
  made: Schema.Array(Text(32)).check(Schema.isMaxLength(200)),
  /** The ones already dealt with: put in a frame, or gone from the canvas. */
  framed: Schema.Array(Text(32)).check(Schema.isMaxLength(200)),
  frameShapeId: Schema.NullOr(Text(128)),
  /** What the frame was last called, so it can follow the chat's title. */
  title: Schema.optionalKey(Text(200)),
});
export type BrainstormPage = typeof BrainstormPage.Type;

/** How the map is kept on the MagicPath canvas. */
export const BrainstormMapSync = Schema.Struct({
  /** The MagicPath project these shapes are on. Another one starts with none of them. */
  projectId: Schema.optionalKey(Text(32)),
  /** A paid plan updates MagicPath after every change unless this is off. A free one never does. */
  auto: Schema.Boolean,
  pages: Schema.Array(BrainstormPage).check(Schema.isMaxLength(500)),
  /** Lines and notes Omnitrix drew: besides its frames, the only shapes it removes. */
  drawn: Schema.Array(Text(128)).check(Schema.isMaxLength(1_000)),
  /** A fingerprint of what MagicPath was last shown, so an unchanged map costs nothing. */
  shown: Text(40),
});
export type BrainstormMapSync = typeof BrainstormMapSync.Type;

/** The project's design record: its MagicPath project, briefs and pieces of work. */
export const BrainstormDesign = Schema.Struct({
  magicpath: Schema.NullOr(BrainstormMagicPathProject),
  quota: Schema.NullOr(BrainstormQuota),
  brief: BrainstormBrief,
  canvases: Schema.Array(BrainstormWork).check(Schema.isMaxLength(500)),
  /** Only boards the user has said something about. The rest count as connected. */
  connections: Schema.optionalKey(
    Schema.Array(BrainstormConnection).check(Schema.isMaxLength(500)),
  ),
  map: Schema.optionalKey(BrainstormMapSync),
});
export type BrainstormDesign = typeof BrainstormDesign.Type;

export const BrainstormSaveConnectionInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("describe"),
      connected: Schema.Boolean,
      how: Text(300),
    }),
    /** A new comment, or a reply when `commentId` is given. */
    Schema.Struct({
      type: Schema.Literal("say"),
      commentId: Schema.NullOr(ItemId),
      text: Text(2_000),
    }),
    Schema.Struct({ type: Schema.Literal("done"), commentId: ItemId, done: Schema.Boolean }),
  ]),
});
export type BrainstormSaveConnectionInput = typeof BrainstormSaveConnectionInput.Type;
export type BrainstormConnectionChange = BrainstormSaveConnectionInput["change"];

export const BrainstormSetMapAutoInput = Schema.Struct({
  projectId: ProjectId,
  auto: Schema.Boolean,
});
export type BrainstormSetMapAutoInput = typeof BrainstormSetMapAutoInput.Type;

/** How many of the account's calls an update used. Zero when MagicPath already showed the map. */
export const BrainstormUpdateMapResult = Schema.Struct({ calls: Schema.Int });
export type BrainstormUpdateMapResult = typeof BrainstormUpdateMapResult.Type;

export const BrainstormCheckBuildInput = Schema.Struct({
  projectId: ProjectId,
  /** `null` checks against the project folder. */
  threadId: Schema.NullOr(ThreadId),
  /** The hand-off being checked, such as `design-handoff/sign-in-1a2b3c4d`. */
  folder: Schema.NullOr(Text(200)),
});
export type BrainstormCheckBuildInput = typeof BrainstormCheckBuildInput.Type;

/** What the user wants done with a design's colours and fonts when the app's are different. */
export const BrainstormBuildColours = Schema.Literals(["design", "app-wide", "app"]);
export type BrainstormBuildColours = typeof BrainstormBuildColours.Type;

/**
 * `formatted` differs only as a formatter would leave it; `linked` is a picture still loaded
 * from the web; `unused` was copied but nothing in the app loads it.
 */
export const BrainstormDesignFile = Schema.Struct({
  design: Schema.String,
  path: Schema.String,
  state: Schema.Literals(["same", "formatted", "linked", "changed", "missing", "unused"]),
  appPath: Schema.NullOr(Schema.String),
  /** The hand-off says this one was changed on purpose. */
  declared: Schema.Boolean,
  /** Where Omnitrix keeps MagicPath's own copy, relative to the project. */
  savedAt: Schema.NullOr(Schema.String),
});
export type BrainstormDesignFile = typeof BrainstormDesignFile.Type;

export const BrainstormDesignCheck = Schema.Struct({
  designs: Schema.Array(Schema.String),
  files: Schema.Array(BrainstormDesignFile),
  /**
   * What it was checked against: the list saved at Build it; only what the chat itself read
   * from MagicPath; or nothing at all.
   */
  basis: Schema.Literals(["handoff", "read", "none"]),
  colours: Schema.NullOr(BrainstormBuildColours),
  /** Saved screens the chat has since read a different version of. */
  outdated: Schema.Array(Schema.String),
});
export type BrainstormDesignCheck = typeof BrainstormDesignCheck.Type;

const ScreenId = Text(32).check(Schema.isPattern(/^\d+$/));

export const BrainstormScreensInput = Schema.Struct({
  projectId: ProjectId,
  threadId: Schema.NullOr(ThreadId),
});
export type BrainstormScreensInput = typeof BrainstormScreensInput.Type;

/** The screens on MagicPath that can be handed off, and what listing them cost. */
export const BrainstormScreens = Schema.Struct({
  screens: Schema.Array(
    Schema.Struct({
      componentId: Schema.String,
      name: Schema.String,
      /** This chat made it. */
      mine: Schema.Boolean,
    }),
  ),
  calls: Schema.Int,
});
export type BrainstormScreens = typeof BrainstormScreens.Type;

export const BrainstormSaveBuildInput = Schema.Struct({
  projectId: ProjectId,
  /** The chat that will build. */
  threadId: Schema.NullOr(ThreadId),
  folder: Text(200),
  /** None forgets an earlier list, for a hand-off that goes without one. */
  screens: Schema.Array(Schema.Struct({ componentId: ScreenId, name: Text(200) })).check(
    Schema.isMaxLength(50),
  ),
});
export type BrainstormSaveBuildInput = typeof BrainstormSaveBuildInput.Type;

export const BrainstormSavedBuild = Schema.Struct({
  screens: Schema.Int,
  /** The app lacks colours or fonts these screens use, so the user is asked about them. */
  newColours: Schema.Boolean,
});
export type BrainstormSavedBuild = typeof BrainstormSavedBuild.Type;

export const BrainstormSetBuildColoursInput = Schema.Struct({
  projectId: ProjectId,
  folder: Text(200),
  colours: BrainstormBuildColours,
});
export type BrainstormSetBuildColoursInput = typeof BrainstormSetBuildColoursInput.Type;

export const BrainstormSaveBriefInput = Schema.Struct({
  projectId: ProjectId,
  /** `null` saves the project's brief. */
  threadId: Schema.NullOr(ThreadId),
  /** Names the chat's piece of work if it has none yet. */
  title: Text(200),
  patch: Schema.Struct({
    what: Schema.optionalKey(Text(4_000)),
    who: Schema.optionalKey(Text(1_000)),
    must: Schema.optionalKey(Text(4_000)),
    avoid: Schema.optionalKey(Text(4_000)),
    questions: Schema.optionalKey(Text(4_000)),
    notes: Schema.optionalKey(Text(16_000)),
    files: Schema.optionalKey(Schema.Array(Text(1_024)).check(Schema.isMaxLength(60))),
    /** Appended on the server, so two additions in a row never drop one another. */
    addFiles: Schema.optionalKey(Schema.Array(Text(1_024)).check(Schema.isMaxLength(60))),
    addNote: Schema.optionalKey(Text(4_000)),
  }),
});
export type BrainstormBriefPatch = BrainstormSaveBriefInput["patch"];
export type BrainstormSaveBriefInput = typeof BrainstormSaveBriefInput.Type;

export const BrainstormConnectInput = Schema.Struct({
  projectId: ProjectId,
  target: Schema.Union([
    /** A MagicPath project's page link, or its id. */
    Schema.Struct({ type: Schema.Literal("existing"), link: Text(4_096) }),
    Schema.Struct({ type: Schema.Literal("create"), name: Text(200) }),
  ]),
});
export type BrainstormConnectInput = typeof BrainstormConnectInput.Type;

export const BrainstormSnapshot = Schema.Struct({
  project: Schema.NullOr(BrainstormCanvas),
  chats: Schema.Array(Schema.Struct({ threadId: ThreadId, canvas: BrainstormCanvas })),
  /** The chat that answers questions about the project canvas, once one exists. */
  projectThreadId: Schema.NullOr(ThreadId),
  design: Schema.optionalKey(BrainstormDesign),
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

import * as Schema from "effect/Schema";

/**
 * What the Omnitrix updater can be asked to do. `status` reads local files only, so it is cheap to
 * poll; `check` asks GitHub; `update` also updates official T3 Code when safe; `update-omnitrix`
 * updates Omnitrix alone; `rollback` puts back the app the last update replaced.
 */
export const ServerCustomUpdateAction = Schema.Literals([
  "status",
  "check",
  "update",
  "update-omnitrix",
  "rollback",
]);
export type ServerCustomUpdateAction = typeof ServerCustomUpdateAction.Type;

export const ServerCustomUpdateInput = Schema.Struct({
  action: ServerCustomUpdateAction,
});
export type ServerCustomUpdateInput = typeof ServerCustomUpdateInput.Type;

/** The last update or restore the updater ran, as `last-update.json` records it. */
export const ServerCustomUpdateLastUpdate = Schema.Struct({
  /** `running`, `done`, `failed`, or `interrupted` when a running update's process died. */
  state: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  steps: Schema.Array(Schema.String),
  kind: Schema.optional(Schema.Literals(["update", "restore"])),
  /** The release being installed or restored, when known. */
  targetTag: Schema.optional(Schema.NullOr(Schema.String)),
  startedAt: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ServerCustomUpdateLastUpdate = typeof ServerCustomUpdateLastUpdate.Type;

export const ServerCustomUpdateResult = Schema.Struct({
  officialInstalled: Schema.NullOr(Schema.String),
  officialLatest: Schema.NullOr(Schema.String),
  omnitrixInstalledTag: Schema.NullOr(Schema.String),
  omnitrixInstalledBase: Schema.NullOr(Schema.String),
  omnitrixLatestTag: Schema.NullOr(Schema.String),
  omnitrixBuiltFor: Schema.NullOr(Schema.String),
  releaseRepo: Schema.String,
  officialRunning: Schema.Boolean,
  isolatedIdentity: Schema.optional(Schema.Boolean),
  updateRunning: Schema.Boolean,
  started: Schema.Boolean,
  lastUpdate: Schema.NullOr(ServerCustomUpdateLastUpdate),
  summary: Schema.String,
  /** The installed build's short commit, when it recorded one. */
  omnitrixInstalledCommit: Schema.optional(Schema.NullOr(Schema.String)),
  omnitrixReleaseName: Schema.optional(Schema.NullOr(Schema.String)),
  /** The latest release's description from GitHub, cut to a safe size. */
  omnitrixReleaseNotes: Schema.optional(Schema.NullOr(Schema.String)),
  omnitrixPublishedAt: Schema.optional(Schema.NullOr(Schema.String)),
  omnitrixReleaseUrl: Schema.optional(Schema.NullOr(Schema.String)),
  /** A newer published Omnitrix release than the installed one exists. */
  hasUpdate: Schema.optional(Schema.Boolean),
  /**
   * The installed build is not a known published release (a local build, or one from before builds
   * recorded their release), so it never claims to be behind one.
   */
  localBuild: Schema.optional(Schema.Boolean),
  /** Official T3 Code is newer than the T3 Code version Omnitrix is built on, so Omnitrix stays put. */
  officialAheadHold: Schema.optional(Schema.Boolean),
  /** Official T3 Code is installed here and has a newer release. */
  officialUpdateAvailable: Schema.optional(Schema.Boolean),
  /** A previous Omnitrix app is kept and can be restored. */
  hasBackup: Schema.optional(Schema.Boolean),
  backupReleaseTag: Schema.optional(Schema.NullOr(Schema.String)),
  /** GitHub refused the lookup for rate limits; the answer is the last good one. */
  rateLimited: Schema.optional(Schema.Boolean),
  /** The answer came from the saved copy because GitHub could not be reached. */
  stale: Schema.optional(Schema.Boolean),
  /** When GitHub last confirmed the latest release (ISO time), if it ever did. */
  checkedAt: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ServerCustomUpdateResult = typeof ServerCustomUpdateResult.Type;

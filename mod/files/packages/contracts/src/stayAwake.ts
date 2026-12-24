/**
 * Omnitrix Stay Awake: why this computer is being kept awake, and what a client can ask of it.
 */
import * as Schema from "effect/Schema";

export const STAY_AWAKE_BATTERY_FLOORS = [0, 10, 15, 20, 30, 50] as const;

export const StayAwakePrefs = Schema.Struct({
  enabled: Schema.Boolean,
  onPower: Schema.Boolean,
  externalDisplay: Schema.Boolean,
  remoteSession: Schema.Boolean,
  calls: Schema.Boolean,
  /** Pause at or below this charge while unplugged. 0 turns the pause off. */
  batteryFloor: Schema.Number,
  pauseWhenHot: Schema.Boolean,
  lidClosed: Schema.Boolean,
});
export type StayAwakePrefs = typeof StayAwakePrefs.Type;

/** Off until chosen. "While agents work" is the General setting, not repeated here. */
export const DEFAULT_STAY_AWAKE_PREFS: StayAwakePrefs = {
  enabled: false,
  onPower: true,
  externalDisplay: true,
  remoteSession: true,
  calls: true,
  batteryFloor: 20,
  pauseWhenHot: true,
  lidClosed: false,
};

export const StayAwakePrefsPatch = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  onPower: Schema.optional(Schema.Boolean),
  externalDisplay: Schema.optional(Schema.Boolean),
  remoteSession: Schema.optional(Schema.Boolean),
  calls: Schema.optional(Schema.Boolean),
  batteryFloor: Schema.optional(Schema.Number),
  pauseWhenHot: Schema.optional(Schema.Boolean),
  lidClosed: Schema.optional(Schema.Boolean),
});

export const StayAwakeReason = Schema.Literals([
  "timer",
  "manual",
  "agents",
  "power",
  "display",
  "remote",
  "call",
]);
export type StayAwakeReason = typeof StayAwakeReason.Type;

/** Why it is letting the computer sleep although something asks it to stay awake. */
export const StayAwakePause = Schema.Literals(["battery", "heat", "you"]);
export type StayAwakePause = typeof StayAwakePause.Type;

export const StayAwakeStatus = Schema.Struct({
  /** `null` on hosts where only the plain "while agents work" hold exists, such as Linux or WSL. */
  platform: Schema.NullOr(Schema.Literals(["mac", "windows"])),
  enabled: Schema.Boolean,
  awake: Schema.Boolean,
  reasons: Schema.Array(StayAwakeReason),
  paused: Schema.NullOr(StayAwakePause),
  /** A session started by hand. `endsAt` is epoch milliseconds, `null` for until stopped. */
  session: Schema.NullOr(Schema.Struct({ endsAt: Schema.NullOr(Schema.Number) })),
  batteryPercent: Schema.NullOr(Schema.Number),
  onPower: Schema.Boolean,
  lid: Schema.Struct({
    /** Lid sleep can be switched without asking. On a Mac that takes a one-time permission. */
    ready: Schema.Boolean,
    /** Lid sleep is off right now because of Stay Awake. */
    active: Schema.Boolean,
    /** Keepresso is running and owns the same system setting. */
    conflict: Schema.Boolean,
    /** Windows refused to change what closing the lid does, for example under a work policy. */
    blocked: Schema.Boolean,
  }),
});
export type StayAwakeStatus = typeof StayAwakeStatus.Type;

export const StayAwakeAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("start"),
    minutes: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 * 60 }))),
  }),
  /** End the manual session and ignore the automatic reasons until they clear. */
  Schema.Struct({ type: Schema.Literal("sleep") }),
  Schema.Struct({ type: Schema.Literal("resume") }),
  Schema.Struct({ type: Schema.Literal("set-up-lid") }),
  Schema.Struct({ type: Schema.Literal("remove-lid") }),
]);
export type StayAwakeAction = typeof StayAwakeAction.Type;

export class StayAwakeError extends Schema.TaggedError<StayAwakeError>()("StayAwakeError", {
  message: Schema.String,
}) {}

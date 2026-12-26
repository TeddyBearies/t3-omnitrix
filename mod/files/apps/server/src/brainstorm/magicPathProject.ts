/**
 * The project's MagicPath project: connecting it, and what MagicPath says about the account's
 * calls. Each call here is one of the account's outside-AI calls on a free plan, so nothing
 * polls and nothing runs unless the user asked for it.
 */
import {
  BrainstormError,
  type BrainstormConnectInput,
  type BrainstormQuota,
} from "@t3tools/contracts";
import { cleanLine, magicPathProjectId } from "@t3tools/shared/brainstormBoard";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as ExternalMcpService from "../mcp/ExternalMcpService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";

type Mcp = Option.Option<ExternalMcpService.ExternalMcpService["Service"]>;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** What the usage report says, or `null` when it does not say. */
export function quotaFrom(data: unknown, readAt: string): BrainstormQuota | null {
  const report = record(data);
  const unlimited = report.unlimited === true;
  const remaining = Number.isInteger(report.remaining) ? (report.remaining as number) : null;
  if (!unlimited && remaining === null) return null;
  return {
    remaining: remaining ?? 0,
    limit: Number.isInteger(report.limit) ? (report.limit as number) : null,
    unlimited,
    resetsAt: typeof report.resetAt === "string" ? report.resetAt.slice(0, 40) : null,
    readAt,
  };
}

/** Whether the last report leaves nothing to spend until it resets. */
const outOfCalls = (quota: BrainstormQuota | null, now: string) =>
  quota !== null &&
  !quota.unlimited &&
  quota.remaining <= 0 &&
  quota.resetsAt !== null &&
  quota.resetsAt > now;

const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

/** One MagicPath call, refused when the last report left none to spend. */
export const caller = (externalMcp: Mcp, quota: BrainstormQuota | null) =>
  Effect.fn("magicPathProject.call")(function* (
    name: string,
    args: Readonly<Record<string, unknown>> = {},
  ) {
    if (Option.isNone(externalMcp)) {
      return yield* new BrainstormError({ message: "MagicPath is not available on this server." });
    }
    if (outOfCalls(quota, yield* nowIso)) {
      return yield* new BrainstormError({
        message: `No MagicPath calls left until ${quota!.resetsAt!.slice(0, 10)}.`,
      });
    }
    return yield* externalMcp.value
      .callTool("magicpath", name, args)
      .pipe(Effect.mapError((cause) => new BrainstormError({ message: cause.message, cause })));
  });

/** Connects the project to a MagicPath project the signed-in account can see, or a new one. */
export const connect = Effect.fn("magicPathProject.connect")(function* (
  workspaceRoot: string,
  externalMcp: Mcp,
  input: { readonly target: BrainstormConnectInput["target"]; readonly projectTitle: string },
) {
  const current = (yield* BrainstormStore.read(workspaceRoot)).design;
  const call = caller(externalMcp, current.quota);
  const { target } = input;
  let projectId: string | null;
  let data: unknown;
  if (target.type === "create") {
    const name = cleanLine(target.name, 50) || cleanLine(input.projectTitle, 50) || "New project";
    data = yield* call("create_project", { name });
    const id = record(data).id;
    projectId = typeof id === "string" ? magicPathProjectId(id) : null;
    if (projectId === null) {
      return yield* new BrainstormError({
        message: "MagicPath did not say which project it made. Check your projects there.",
      });
    }
  } else {
    projectId = magicPathProjectId(target.link);
    if (projectId === null) {
      return yield* new BrainstormError({
        message: "Paste a MagicPath project link, like magicpath.ai/projects/123456.",
      });
    }
    data = yield* call("get_project", { projectId }).pipe(
      Effect.mapError((error) =>
        /not found/i.test(error.message)
          ? new BrainstormError({
              message:
                "Your AI's MagicPath sign-in cannot see that project. Use the same account on the page and for the AI, or pick another project.",
              cause: error,
            })
          : error,
      ),
    );
  }
  const name = record(data).name;
  const connectedAt = yield* nowIso;
  // The plan is read once here. Not knowing it is no reason to refuse the connection.
  const quota = yield* call("get_api_quota").pipe(
    Effect.map((report) => quotaFrom(report, connectedAt)),
    Effect.orElseSucceed(() => null),
  );
  return yield* BrainstormStore.updateDesign(workspaceRoot, (design) => {
    // What was drawn and made is on the other project; kept, it would look already shown here.
    const moved = design.map?.projectId !== undefined && design.map.projectId !== projectId;
    return {
      ...design,
      magicpath: {
        projectId: projectId!,
        name: typeof name === "string" ? cleanLine(name, 200) : "",
        connectedAt,
      },
      quota: quota ?? design.quota,
      ...(moved ? { map: { auto: design.map!.auto, pages: [], drawn: [], shown: "" } } : {}),
    };
  });
});

export const disconnect = (workspaceRoot: string) =>
  BrainstormStore.updateDesign(workspaceRoot, (design) => ({ ...design, magicpath: null }));

/** Asks MagicPath again which plan the account is on and how many calls are left. */
export const checkPlan = Effect.fn("magicPathProject.checkPlan")(function* (
  workspaceRoot: string,
  externalMcp: Mcp,
) {
  // Always allowed to try: this is how an exhausted count gets corrected.
  const report = yield* caller(externalMcp, null)("get_api_quota");
  const quota = quotaFrom(report, yield* nowIso);
  if (quota === null) {
    return yield* new BrainstormError({ message: "MagicPath did not say which plan you are on." });
  }
  return yield* BrainstormStore.updateDesign(workspaceRoot, (design) => ({ ...design, quota }));
});

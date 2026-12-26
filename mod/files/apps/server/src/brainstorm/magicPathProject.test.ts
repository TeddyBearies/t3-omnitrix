import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as ExternalMcpService from "../mcp/ExternalMcpService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import * as MagicPathProject from "./magicPathProject.ts";

/** A MagicPath that answers from a table and remembers what it was asked. */
const fakeMagicPath = (answers: Readonly<Record<string, unknown>>) => {
  const asked: Array<string> = [];
  const service = Option.some({
    callTool: (_id: string, name: string) =>
      Effect.suspend(() => {
        asked.push(name);
        const answer = answers[name];
        return typeof answer === "string"
          ? Effect.fail(new ExternalMcpService.ExternalMcpError({ detail: answer }))
          : Effect.succeed(answer);
      }),
  } as unknown as ExternalMcpService.ExternalMcpService["Service"]);
  return { asked, service };
};

const project = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: "brainstorm-magic-" }),
);
const spent = { remaining: 0, limit: 50, unlimited: false, resetAt: "2999-01-04T00:00:00Z" };

describe("magicPathProject", () => {
  it("reads a usage report, and says nothing when the report does not", () => {
    assert.deepEqual(MagicPathProject.quotaFrom({ unlimited: true }, "now"), {
      remaining: 0,
      limit: null,
      unlimited: true,
      resetsAt: null,
      readAt: "now",
    });
    assert.equal(MagicPathProject.quotaFrom(spent, "now")?.limit, 50);
    assert.isNull(MagicPathProject.quotaFrom("busy", "now"));
  });

  it.effect("connects a pasted link and remembers the plan", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const magic = fakeMagicPath({
        get_project: { id: "123456789", name: "My app" },
        get_api_quota: { unlimited: false, remaining: 41, limit: 50 },
      });
      const design = yield* MagicPathProject.connect(root, magic.service, {
        target: { type: "existing", link: "https://www.magicpath.ai/files/123456789" },
        projectTitle: "Billing",
      });
      assert.deepEqual(magic.asked, ["get_project", "get_api_quota"]);
      assert.deepEqual(
        [design.magicpath?.projectId, design.magicpath?.name, design.quota?.remaining],
        ["123456789", "My app", 41],
      );
      assert.isNull((yield* MagicPathProject.disconnect(root)).magicpath);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("spends nothing on a link that is not a project, and explains a hidden one", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const magic = fakeMagicPath({ get_project: "Project not found" });
      const wrong = yield* Effect.flip(
        MagicPathProject.connect(root, magic.service, {
          target: { type: "existing", link: "https://example.com/1" },
          projectTitle: "Billing",
        }),
      );
      assert.include(wrong.message, "Paste a MagicPath project link");
      assert.deepEqual(magic.asked, []);
      const hidden = yield* Effect.flip(
        MagicPathProject.connect(root, magic.service, {
          target: { type: "existing", link: "123456789" },
          projectTitle: "Billing",
        }),
      );
      assert.include(hidden.message, "same account");
      assert.isNull((yield* BrainstormStore.read(root)).design.magicpath);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("stops asking once the calls are spent, but can still check again", () =>
    Effect.gen(function* () {
      const root = yield* project;
      const magic = fakeMagicPath({ get_api_quota: spent });
      yield* MagicPathProject.checkPlan(root, magic.service);
      const refused = yield* Effect.flip(
        MagicPathProject.connect(root, magic.service, {
          target: { type: "create", name: "My app" },
          projectTitle: "Billing",
        }),
      );
      assert.include(refused.message, "2999-01-04");
      yield* MagicPathProject.checkPlan(root, magic.service);
      assert.deepEqual(magic.asked, ["get_api_quota", "get_api_quota"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

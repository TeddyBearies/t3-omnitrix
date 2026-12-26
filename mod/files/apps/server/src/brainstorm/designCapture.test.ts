// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalFetch:off
// @effect-diagnostics globalFetchInEffect:off
/**
 * A chat's MagicPath calls go through Omnitrix's proxy. This runs the real proxy route and the
 * real observer against a stand-in MagicPath, so what lands on disk is what a chat would get.
 */
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import { NodeHttpServer } from "@effect/platform-node";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import { assert, describe, it } from "@effect/vitest";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ExternalMcpHttp from "../mcp/ExternalMcpHttp.ts";
import { ExternalMcpService, makeWithOptions } from "../mcp/ExternalMcpService.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as BrainstormStore from "./BrainstormStore.ts";
import { checkDesigns } from "./checkBuild.ts";
import * as DesignObserver from "./designObserver.ts";
import { listDesigns } from "./designSource.ts";

const CODE = 'export const Waving = () => <div className="animate-wave">hi</div>;\n';
const answers: Readonly<Record<string, unknown>> = {
  get_component_code_context: {
    componentId: "555",
    name: "Waving character",
    revisionId: "9",
    editableFiles: [{ path: "src/components/generated/Waving.tsx", content: CODE }],
  },
  start_component_code_session: { componentId: "777", codeSessionId: "s-1" },
  get_context: { user: "someone" },
};

async function fakeMagicPath() {
  const server = NodeHttp.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const call = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      id: number;
      params: { name: string };
    };
    const message = JSON.stringify({
      jsonrpc: "2.0",
      id: call.id,
      result: { content: [{ type: "text", text: JSON.stringify(answers[call.params.name]) }] },
    });
    // The real server answers with an event stream, so half of these do too.
    if (call.params.name === "get_component_code_context") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`event: message\ndata: ${message}\n\n`);
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(message);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const signedIn = Layer.succeed(
  ServerSecretStore.ServerSecretStore,
  ServerSecretStore.ServerSecretStore.of({
    get: () =>
      Effect.succeedSome(
        new TextEncoder().encode(
          JSON.stringify({
            accessToken: "fake",
            tokenType: "Bearer",
            connectedAt: "2026-01-01T00:00:00Z",
            clientId: "test",
            tokenEndpoint: "http://127.0.0.1:1/token",
          }),
        ),
      ),
    set: () => Effect.void,
    create: () => Effect.void,
    getOrCreateRandom: () => Effect.succeed(new Uint8Array(32)),
    remove: () => Effect.void,
  }),
);

describe("design capture through the MagicPath proxy", () => {
  it.live("keeps the files a chat reads and the designs it starts, then checks the app", () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireRelease(
        Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "design-capture-"))),
        (folder) => Effect.sync(() => NodeFS.rmSync(folder, { recursive: true, force: true })),
      );
      const root = NodePath.join(tmp, "project");
      NodeFS.mkdirSync(root);
      const upstream = yield* Effect.acquireRelease(Effect.promise(fakeMagicPath), (server) =>
        Effect.promise(server.close),
      );
      const configLayer = Layer.succeed(ServerConfig.ServerConfig, {
        stateDir: tmp,
      } as ServerConfig.ServerConfig["Service"]);
      const threadsLayer = Layer.succeed(ThreadManagementService.ThreadManagementService, {
        getThreadShell: (id: ThreadId) =>
          Effect.succeed({
            id,
            projectId: "project-1",
            lineage: { relationshipToParent: null, parentThreadId: null },
          }),
      } as unknown as ThreadManagementService.ThreadManagementService["Service"]);
      const projectsLayer = Layer.succeed(ProjectService.ProjectService, {
        getById: () => Effect.succeedSome({ workspaceRoot: root }),
      } as unknown as ProjectService.ProjectService["Service"]);
      const httpServerLayer = NodeHttpServer.layer(NodeHttp.createServer, {
        host: "127.0.0.1",
        port: 0,
      });
      const externalMcpLayer = Layer.effect(ExternalMcpService, makeWithOptions({})).pipe(
        Layer.provide(signedIn),
        Layer.provide(configLayer),
      );
      const registryLayer = McpSessionRegistry.layer.pipe(
        Layer.provide(externalMcpLayer),
        Layer.provide(
          Layer.succeed(ServerEnvironment.ServerEnvironment, {
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-test")),
          } as ServerEnvironment.ServerEnvironment["Service"]),
        ),
        Layer.provide(httpServerLayer),
        Layer.provide(PlatformCrypto.layer),
      );
      // Wired the way server.ts wires it: the observer is provided to the route alone.
      const appLayer = HttpRouter.serve(
        ExternalMcpHttp.makeRouteLayer({ upstreamUrlOverride: { magicpath: upstream.url } }).pipe(
          Layer.provide(DesignObserver.layer),
        ),
      ).pipe(
        Layer.provideMerge(externalMcpLayer),
        Layer.provideMerge(registryLayer),
        Layer.provideMerge(httpServerLayer),
        Layer.provide(threadsLayer),
        Layer.provide(projectsLayer),
        Layer.provide(configLayer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const address = (yield* HttpServer.HttpServer).address;
        if (!NetAddress.isInetAddress(address)) return yield* Effect.die("Expected inet address");
        const registry = yield* McpSessionRegistry.McpSessionRegistry;
        const issued = yield* registry.issue({
          threadId: ThreadId.make("thread-1"),
          providerInstanceId: ProviderInstanceId.make("claude"),
        });
        const proxy = issued.config.extraMcpServers!.find((entry) => entry.id === "magicpath")!;
        const call = (name: string, args: unknown) =>
          Effect.promise(async () => {
            const response = await fetch(proxy.endpoint, {
              method: "POST",
              headers: {
                Authorization: proxy.authorizationHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: { name, arguments: args },
              }),
            });
            return { status: response.status, body: await response.text() };
          });

        const read = yield* call("get_component_code_context", { componentId: "555" });
        // The chat still gets the whole answer.
        assert.equal(read.status, 200);
        assert.include(read.body, "animate-wave");
        yield* call("start_component_code_session", { name: "New screen" });
        yield* call("get_context", {});
      }).pipe(Effect.provide(appLayer), Effect.scoped);

      const [kept] = yield* Effect.promise(() => listDesigns(root));
      assert.deepEqual([kept?.name, kept?.threads], ["Waving character", ["thread-1"]]);
      const saved = NodePath.join(
        root,
        ".omnitrix/brainstorm/source/555/files/src/components/generated/Waving.tsx",
      );
      assert.equal(NodeFS.readFileSync(saved, "utf8"), CODE);
      const snapshot = yield* BrainstormStore.read(root);
      assert.deepEqual(snapshot.design.map?.pages, [
        { threadId: ThreadId.make("thread-1"), made: ["777"], framed: [], frameShapeId: null },
      ]);

      // The build: copied exactly passes, one changed word does not.
      const app = NodePath.join(root, "src/Waving.tsx");
      NodeFS.mkdirSync(NodePath.dirname(app), { recursive: true });
      const check = Effect.promise(() =>
        checkDesigns({
          workspaceRoot: root,
          workRoot: root,
          threadId: "thread-1",
          folder: null,
        }),
      );
      NodeFS.writeFileSync(NodePath.join(root, "src/main.tsx"), 'import "./Waving";\n');
      NodeFS.copyFileSync(saved, app);
      assert.deepEqual(
        (yield* check).files.map((file) => file.state),
        ["same"],
      );
      NodeFS.writeFileSync(app, CODE.replace("animate-wave", "animate-spin"));
      assert.deepEqual(
        (yield* check).files.map((file) => file.state),
        ["changed"],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

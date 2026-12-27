// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalFetch:off
// @effect-diagnostics globalFetchInEffect:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import { NodeHttpServer } from "@effect/platform-node";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import { describe, expect, it } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import * as ExternalMcpHttp from "./ExternalMcpHttp.ts";
import {
  EXTERNAL_MCP_CALLBACK_PATH,
  ExternalMcpService,
  makeWithOptions,
} from "./ExternalMcpService.ts";

function makeMemorySecretStore() {
  const store = new Map<string, Uint8Array>();
  return Layer.succeed(
    ServerSecretStore.ServerSecretStore,
    ServerSecretStore.ServerSecretStore.of({
      get: (name) => {
        const found = store.get(name);
        return Effect.succeed(found !== undefined ? Option.some(found) : Option.none());
      },
      set: (name, value) =>
        Effect.sync(() => {
          store.set(name, value);
        }),
      create: (name, value) =>
        Effect.sync(() => {
          store.set(name, value);
        }),
      getOrCreateRandom: (name, bytes) =>
        Effect.sync(() => {
          const existing = store.get(name);
          if (existing) return existing;
          const created = new Uint8Array(bytes);
          store.set(name, created);
          return created;
        }),
      remove: (name) =>
        Effect.sync(() => {
          store.delete(name);
        }),
    }),
  );
}

async function startMockMagicPathServer() {
  let activeAccessToken = "mp-live-v1";
  let force401Once = true;
  let lastChallenge = "";
  let revoked = false;
  let releaseSseToolCall: (() => void) | null = null;
  const sseInFlight = new Promise<void>((resolve) => {
    releaseSseToolCall = resolve;
  });
  let notifySseStarted: (() => void) | null = null;
  const sseStarted = new Promise<void>((resolve) => {
    notifySseStarted = resolve;
  });
  const seenCookies: string[] = [];

  const server = NodeHttp.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (url.pathname === "/.well-known/oauth-authorization-server") {
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: `${origin}/`,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          revocation_endpoint: `${origin}/revoke`,
        }),
      );
      return;
    }

    if (url.pathname === "/register" && req.method === "POST") {
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ client_id: "mock-dcr-client" }));
      return;
    }

    if (url.pathname === "/token" && req.method === "POST") {
      const form = new URLSearchParams(bodyText);
      if (form.get("grant_type") === "authorization_code") {
        const verifier = form.get("code_verifier") ?? "";
        const computed = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
        if (lastChallenge && computed !== lastChallenge) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_grant", error_description: "PKCE mismatch" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: activeAccessToken,
            refresh_token: "mp-refresh-live-1",
            token_type: "Bearer",
            expires_in: 3600,
          }),
        );
        return;
      }
      if (form.get("grant_type") === "refresh_token") {
        activeAccessToken = "mp-live-v2";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: activeAccessToken,
            refresh_token: "mp-refresh-live-2",
            token_type: "Bearer",
            expires_in: 3600,
          }),
        );
        return;
      }
    }

    if (url.pathname === "/revoke" && req.method === "POST") {
      revoked = true;
      res.writeHead(200);
      res.end();
      return;
    }

    if (url.pathname === "/mcp") {
      if (req.headers.authorization !== `Bearer ${activeAccessToken}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_token" }));
        return;
      }
      const accept = String(req.headers.accept ?? "").toLowerCase();
      if (
        req.method === "POST" &&
        (!accept.includes("application/json") || !accept.includes("text/event-stream"))
      ) {
        res.writeHead(406, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Not Acceptable: missing Streamable HTTP Accept" }));
        return;
      }
      if (req.headers.cookie) {
        seenCookies.push(String(req.headers.cookie));
      }

      if (req.method === "DELETE") {
        res.writeHead(204);
        res.end();
        return;
      }

      const payload = bodyText ? (JSON.parse(bodyText) as { id?: number; method?: string }) : {};
      if (payload.method === "initialize") {
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "mp-sess-42",
          "set-cookie": "heroku-session-affinity=dyno-web-2; Path=/; HttpOnly; Secure",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: { protocolVersion: "2025-03-26" },
          }),
        );
        return;
      }

      if (payload.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }

      if (payload.method === "tools/list") {
        if (req.headers.cookie !== "heroku-session-affinity=dyno-web-2") {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Wrong dyno: sticky session cookie missing" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "mp-sess-42" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: { tools: [{ name: "get_context" }, { name: "create_design" }] },
          }),
        );
        return;
      }

      if (payload.method === "tools/call") {
        if (force401Once) {
          force401Once = false;
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "expired" }));
          return;
        }
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          "mcp-session-id": "mp-sess-42",
        });
        res.write('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n');
        notifySseStarted?.();
        await sseInFlight;
        res.write(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: { content: [{ type: "text", text: "frame drawn" }] } })}\n\n`,
        );
        res.end();
        return;
      }
    }

    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    setExpectedChallenge: (challenge: string) => {
      lastChallenge = challenge;
    },
    waitForSseStarted: () => sseStarted,
    releaseSse: () => releaseSseToolCall?.(),
    wasRevoked: () => revoked,
    seenCookies,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("ExternalMcpHttp live end-to-end integration", () => {
  it("completes browser OAuth callback, replays sticky affinity cookies, refreshes on 401, streams SSE with live activity tracking, and enforces origin/auth isolation", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-mcp-http-"));
    const upstream = await startMockMagicPathServer();

    // Redirect discovery/MCP calls targeting https://api.magicpath.ai to our local mock server.
    const routedFetch: typeof fetch = (input, init) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const rewritten = rawUrl.replace("https://api.magicpath.ai", upstream.origin);
      return globalThis.fetch(rewritten, init);
    };

    try {
      const secretLayer = makeMemorySecretStore();
      const configLayer = Layer.succeed(ServerConfig.ServerConfig, {
        stateDir: tmpDir,
      } as ServerConfig.ServerConfig["Service"]);
      const envLayer = Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("env-live-test")),
      } as ServerEnvironment.ServerEnvironment["Service"]);
      const httpServerLayer = NodeHttpServer.layer(NodeHttp.createServer, {
        host: "127.0.0.1",
        port: 0,
      });
      const externalMcpLayer = Layer.effect(
        ExternalMcpService,
        makeWithOptions({ fetchImpl: routedFetch }),
      ).pipe(Layer.provide(secretLayer), Layer.provide(configLayer));
      const sessionRegistryLayer = McpSessionRegistry.layer.pipe(
        Layer.provide(externalMcpLayer),
        Layer.provide(envLayer),
        Layer.provide(httpServerLayer),
        Layer.provide(PlatformCrypto.layer),
      );
      const appLayer = HttpRouter.serve(
        ExternalMcpHttp.makeRouteLayer({
          fetchImpl: routedFetch,
          upstreamUrlOverride: { magicpath: `${upstream.origin}/mcp` },
        }),
      ).pipe(
        Layer.provideMerge(externalMcpLayer),
        Layer.provideMerge(sessionRegistryLayer),
        Layer.provideMerge(httpServerLayer),
      );

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const httpServer = yield* HttpServer.HttpServer;
            const addr = httpServer.address;
            if (!NetAddress.isInetAddress(addr)) throw new Error("Expected inet address");
            const localOrigin = `http://127.0.0.1:${addr.port}`;

            const externalMcp = yield* ExternalMcpService;
            const registry = yield* McpSessionRegistry.McpSessionRegistry;

            // 1. Start OAuth 2.1 + PKCE and simulate unauthenticated browser redirect callback
            const started = yield* externalMcp.startAuth({
              id: "magicpath",
              callbackOrigin: localOrigin,
            });
            const authUrl = new URL(started.authorizationUrl);
            upstream.setExpectedChallenge(authUrl.searchParams.get("code_challenge")!);
            const state = authUrl.searchParams.get("state")!;

            const callbackRes = yield* Effect.promise(() =>
              globalThis.fetch(
                `${localOrigin}${EXTERNAL_MCP_CALLBACK_PATH}?code=live-code-1&state=${encodeURIComponent(state)}&iss=${encodeURIComponent(`${upstream.origin}/`)}`,
              ),
            );
            expect(callbackRes.status).toBe(200);
            expect(yield* Effect.promise(() => callbackRes.text())).toContain("Connected");

            // 2. Issue a thread MCP session and verify MagicPath proxy config is wired automatically
            const issued = yield* registry.issue({
              threadId: ThreadId.make("thread-live-1"),
              providerInstanceId: ProviderInstanceId.make("antigravity"),
            });
            const mpServer = issued.config.extraMcpServers?.find((s) => s.id === "magicpath");
            expect(mpServer).toBeDefined();
            expect(mpServer!.endpoint).toBe(`${localOrigin}/mcp/external/magicpath`);
            expect(mpServer!.instructions).toContain("MagicPath Brainstorm");

            // 3. Security invariants: browser Origin rejected (403), missing auth (401), extra subpath (404)
            const crossOrigin = yield* Effect.promise(() =>
              globalThis.fetch(mpServer!.endpoint, {
                method: "POST",
                headers: {
                  Origin: "https://evil.example",
                  Authorization: mpServer!.authorizationHeader,
                  "Content-Type": "application/json",
                },
                body: "{}",
              }),
            );
            expect(crossOrigin.status).toBe(403);

            const unauth = yield* Effect.promise(() =>
              globalThis.fetch(mpServer!.endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{}",
              }),
            );
            expect(unauth.status).toBe(401);

            const badSubpath = yield* Effect.promise(() =>
              globalThis.fetch(`${mpServer!.endpoint}/extra`, {
                method: "POST",
                headers: {
                  Authorization: mpServer!.authorizationHeader,
                  "Content-Type": "application/json",
                },
                body: "{}",
              }),
            );
            expect(badSubpath.status).toBe(404);

            // 4. Initialize with narrow Accept header -> proxy normalizes Accept & captures Heroku affinity cookie
            const initRes = yield* Effect.promise(() =>
              globalThis.fetch(mpServer!.endpoint, {
                method: "POST",
                headers: {
                  Authorization: mpServer!.authorizationHeader,
                  "Content-Type": "application/json",
                  Accept: "application/json",
                },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
              }),
            );
            expect(initRes.status).toBe(200);
            const sessionId = initRes.headers.get("mcp-session-id");
            expect(sessionId).toBe("mp-sess-42");

            // 5. tools/list succeeds ONLY because proxy replayed heroku-session-affinity cookie
            const listRes = yield* Effect.promise(() =>
              globalThis.fetch(mpServer!.endpoint, {
                method: "POST",
                headers: {
                  Authorization: mpServer!.authorizationHeader,
                  "Content-Type": "application/json",
                  "Mcp-Session-Id": sessionId!,
                },
                body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
              }),
            );
            expect(listRes.status).toBe(200);
            const toolsPayload = (yield* Effect.promise(() => listRes.json())) as {
              result: { tools: Array<{ name: string }> };
            };
            expect(toolsPayload.result.tools.map((t) => t.name)).toEqual([
              "get_context",
              "create_design",
            ]);
            expect(upstream.seenCookies).toContain("heroku-session-affinity=dyno-web-2");

            // 6. tools/call hits upstream 401 -> proxy auto-refreshes token, retries, streams SSE, and tracks live activity!
            const toolCallPromise = globalThis.fetch(mpServer!.endpoint, {
              method: "POST",
              headers: {
                Authorization: mpServer!.authorizationHeader,
                "Content-Type": "application/json",
                "Mcp-Session-Id": sessionId!,
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 3,
                method: "tools/call",
                params: { name: "create_design", arguments: {} },
              }),
            });

            yield* Effect.promise(() => upstream.waitForSseStarted());
            const activeMidCall = yield* externalMcp.list();
            expect(activeMidCall.providers[0]?.activeThreads).toHaveLength(1);
            expect(activeMidCall.providers[0]?.activeThreads[0]?.threadId).toBe("thread-live-1");
            expect(activeMidCall.providers[0]?.activeThreads[0]?.lastTool).toBe("create_design");

            upstream.releaseSse();
            const toolCallRes = yield* Effect.promise(() => toolCallPromise);
            expect(toolCallRes.status).toBe(200);
            const sseText = yield* Effect.promise(() => toolCallRes.text());
            expect(sseText).toContain("frame drawn");

            // Allow Stream.ensuring finalizer tick to clear activity
            yield* Effect.sleep("20 millis");
            const activeAfter = yield* externalMcp.list();
            expect(activeAfter.providers[0]?.activeThreads).toHaveLength(0);

            // 7. Disconnect revokes upstream token and blocks subsequent proxy calls
            yield* externalMcp.disconnect("magicpath");
            expect(upstream.wasRevoked()).toBe(true);
            const afterDisconnect = yield* Effect.promise(() =>
              globalThis.fetch(mpServer!.endpoint, {
                method: "POST",
                headers: {
                  Authorization: mpServer!.authorizationHeader,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
              }),
            );
            expect(afterDisconnect.status).toBe(401);
          }).pipe(Effect.provide(appLayer)),
        ),
      );
    } finally {
      await upstream.close();
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

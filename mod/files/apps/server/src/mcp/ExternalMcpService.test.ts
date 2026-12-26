// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { updateOmnitrixServerConfig } from "../omnitrixConfig.ts";
import {
  createPkcePair,
  describeOAuthHttpFailure,
  ExternalMcpService,
  makeWithOptions,
  parseMcpJsonOrSsePayload,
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

describe("ExternalMcpService", () => {
  it("parses both plain JSON and SSE Streamable HTTP MCP payloads", () => {
    expect(parseMcpJsonOrSsePayload('{"result":{"tools":[{"name":"get_context"}]}}')).toEqual({
      result: { tools: [{ name: "get_context" }] },
    });
    expect(
      parseMcpJsonOrSsePayload(
        'event: message\ndata: {"result":{"tools":[{"name":"draw_frame"}]}}\n\n',
      ),
    ).toEqual({
      result: { tools: [{ name: "draw_frame" }] },
    });
    const pkce = createPkcePair();
    expect(pkce.verifier.length).toBeGreaterThan(20);
    expect(pkce.challenge.length).toBeGreaterThan(20);
    expect(pkce.challenge).not.toBe(pkce.verifier);
  });

  it("runs full OAuth PKCE flow, token refresh, per-provider filtering, activity, and disconnect", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-mcp-test-"));
    let nowMs = 1_700_000_000_000;
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, ...(body !== undefined ? { body } : {}) });

      if (url.endsWith("/.well-known/oauth-authorization-server")) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://api.magicpath.ai/authorize",
            token_endpoint: "https://api.magicpath.ai/token",
            registration_endpoint: "https://api.magicpath.ai/register",
            revocation_endpoint: "https://api.magicpath.ai/revoke",
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/register")) {
        return new Response(JSON.stringify({ client_id: "dyn-client-123" }), { status: 201 });
      }
      if (url.endsWith("/token") && body?.includes("grant_type=authorization_code")) {
        return new Response(
          JSON.stringify({
            access_token: "mp-access-v1",
            refresh_token: "mp-refresh-v1",
            token_type: "Bearer",
            expires_in: 120,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/token") && body?.includes("grant_type=refresh_token")) {
        return new Response(
          JSON.stringify({
            access_token: "mp-access-v2",
            refresh_token: "mp-refresh-v2",
            token_type: "Bearer",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/revoke")) {
        return new Response("", { status: 200 });
      }
      if (url.endsWith("/mcp")) {
        const parsed = body ? (JSON.parse(body) as { method?: string }) : {};
        if (parsed.method === "initialize") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), {
            status: 200,
            headers: { "mcp-session-id": "sess-1" },
          });
        }
        if (parsed.method === "tools/list") {
          return new Response(
            'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"get_context"},{"name":"create_design"}]}}\n\n',
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        }
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      const layer = Layer.effect(
        ExternalMcpService,
        makeWithOptions({ fetchImpl: mockFetch, now: () => nowMs }),
      ).pipe(
        Layer.provide(makeMemorySecretStore()),
        Layer.provide(
          Layer.succeed(ServerConfig.ServerConfig, {
            stateDir: tmpDir,
          } as ServerConfig.ServerConfig["Service"]),
        ),
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* ExternalMcpService;

          // Initially disconnected
          const initial = yield* svc.list();
          expect(initial.providers[0]?.state).toBe("disconnected");

          // Start OAuth + complete callback
          const auth = yield* svc.startAuth({
            id: "magicpath",
            callbackOrigin: "http://127.0.0.1:3773",
          });
          const authUrl = new URL(auth.authorizationUrl);
          expect(authUrl.origin).toBe("https://api.magicpath.ai");
          expect(authUrl.searchParams.get("client_id")).toBe("dyn-client-123");
          expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");

          const stateParam = authUrl.searchParams.get("state")!;
          const callbackResult = yield* svc.completeAuthCallback({
            state: stateParam,
            code: "auth-code-xyz",
          });
          expect(callbackResult.ok).toBe(true);

          // Single-use CSRF state cannot be replayed
          const replay = yield* svc.completeAuthCallback({
            state: stateParam,
            code: "auth-code-xyz",
          });
          expect(replay.ok).toBe(false);

          // Access token is live & resolves for enabled providers (including Antigravity)
          expect(yield* svc.getAccessToken("magicpath")).toBe("mp-access-v1");
          const serversForAntigravity = yield* svc.resolveSessionServers({
            providerInstanceId: "antigravity:default",
            proxyOrigin: "http://127.0.0.1:3773",
            authorizationHeader: "Bearer thread-tok",
          });
          expect(serversForAntigravity).toHaveLength(1);
          expect(serversForAntigravity[0]?.endpoint).toBe(
            "http://127.0.0.1:3773/mcp/external/magicpath",
          );

          // Per-instance disable hides MagicPath only from that provider instance
          yield* svc.setProviderAccess({
            id: "magicpath",
            providerInstanceId: "codex:work",
            enabled: false,
          });
          expect(
            yield* svc.resolveSessionServers({
              providerInstanceId: "codex:work",
              proxyOrigin: "http://127.0.0.1:3773",
              authorizationHeader: "Bearer thread-tok",
            }),
          ).toHaveLength(0);
          expect(
            yield* svc.resolveSessionServers({
              providerInstanceId: "codex:personal",
              proxyOrigin: "http://127.0.0.1:3773",
              authorizationHeader: "Bearer thread-tok",
            }),
          ).toHaveLength(1);

          // Disabling the Brainstorm module gates all sessions without deleting tokens
          updateOmnitrixServerConfig({ modules: { brainstorm: { enabled: false } } }, tmpDir);
          expect(
            yield* svc.resolveSessionServers({
              providerInstanceId: "antigravity:default",
              proxyOrigin: "http://127.0.0.1:3773",
              authorizationHeader: "Bearer thread-tok",
            }),
          ).toHaveLength(0);
          updateOmnitrixServerConfig({ modules: { brainstorm: { enabled: true } } }, tmpDir);

          // Token auto-refreshes when approaching expiry
          nowMs += 90_000;
          expect(yield* svc.getAccessToken("magicpath")).toBe("mp-access-v2");

          // Live probe sends notifications/initialized, preserves sticky cookies, and cleans up session
          const probe = yield* svc.testConnection("magicpath");
          expect(probe.ok).toBe(true);
          expect(probe.tools).toEqual(["get_context", "create_design"]);
          expect(
            calls.some(
              (c) => c.url.endsWith("/mcp") && c.body?.includes("notifications/initialized"),
            ),
          ).toBe(true);
          expect(calls.some((c) => c.url.endsWith("/mcp") && c.method === "DELETE")).toBe(true);

          // Activity tracking records and clears in-flight calls
          yield* svc.recordToolStart("magicpath", "thread-1", "create_design");
          const during = yield* svc.list();
          expect(during.providers[0]?.activeThreads).toHaveLength(1);
          expect(during.providers[0]?.activeThreads[0]?.lastTool).toBe("create_design");
          yield* svc.recordToolEnd("magicpath", "thread-1");
          expect((yield* svc.list()).providers[0]?.activeThreads).toHaveLength(0);

          // Disconnect revokes token and clears stored credentials
          const afterDisconnect = yield* svc.disconnect("magicpath");
          expect(afterDisconnect.providers[0]?.state).toBe("disconnected");
          expect(yield* svc.getAccessToken("magicpath")).toBeNull();
          expect(calls.some((c) => c.url.endsWith("/revoke"))).toBe(true);
        }).pipe(Effect.provide(layer)),
      );
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects mismatched RFC 9207 issuer and transitions to expired when refresh fails", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-mcp-err-"));
    let nowMs = 1_700_000_000_000;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.endsWith("/.well-known/oauth-authorization-server")) {
        return new Response(
          JSON.stringify({
            issuer: "https://api.magicpath.ai/",
            authorization_endpoint: "https://api.magicpath.ai/authorize",
            token_endpoint: "https://api.magicpath.ai/token",
            registration_endpoint: "https://api.magicpath.ai/register",
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/register")) {
        return new Response(JSON.stringify({ client_id: "dyn-err-client" }), { status: 201 });
      }
      if (url.endsWith("/token") && body.includes("grant_type=authorization_code")) {
        return new Response(
          JSON.stringify({
            access_token: "mp-expiring",
            refresh_token: "mp-revoked-refresh",
            expires_in: 30,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/token") && body.includes("grant_type=refresh_token")) {
        return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      const layer = Layer.effect(
        ExternalMcpService,
        makeWithOptions({ fetchImpl: mockFetch, now: () => nowMs }),
      ).pipe(
        Layer.provide(makeMemorySecretStore()),
        Layer.provide(
          Layer.succeed(ServerConfig.ServerConfig, {
            stateDir: tmpDir,
          } as ServerConfig.ServerConfig["Service"]),
        ),
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* ExternalMcpService;
          const badAuth = yield* svc.startAuth({
            id: "magicpath",
            callbackOrigin: "http://127.0.0.1:3773",
          });
          const badState = new URL(badAuth.authorizationUrl).searchParams.get("state")!;
          const badIss = yield* svc.completeAuthCallback({
            state: badState,
            code: "c1",
            iss: "https://evil.example/",
          });
          expect(badIss.ok).toBe(false);

          const goodAuth = yield* svc.startAuth({
            id: "magicpath",
            callbackOrigin: "http://127.0.0.1:3773",
          });
          const goodState = new URL(goodAuth.authorizationUrl).searchParams.get("state")!;
          const ok = yield* svc.completeAuthCallback({
            state: goodState,
            code: "c2",
            iss: "https://api.magicpath.ai/",
          });
          expect(ok.ok).toBe(true);

          // Advance past expiry and trigger refresh failure -> list() must report "expired"
          nowMs += 40_000;
          const failed = yield* svc.getAccessToken("magicpath").pipe(Effect.exit);
          expect(failed._tag).toBe("Failure");
          const status = yield* svc.list();
          expect(status.providers[0]?.state).toBe("expired");
        }).pipe(Effect.provide(layer)),
      );
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("ExternalMcpService.callTool", () => {
  effectIt.effect("asks for a sign-in, calls a tool, and retries once on a stale token", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-mcp-call-"));
    const toolCalls: Array<{ token: string; params: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.endsWith("/.well-known/oauth-authorization-server")) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://api.magicpath.ai/authorize",
            token_endpoint: "https://api.magicpath.ai/token",
            registration_endpoint: "https://api.magicpath.ai/register",
          }),
        );
      }
      if (url.endsWith("/register")) {
        return new Response(JSON.stringify({ client_id: "dyn-call-client" }), { status: 201 });
      }
      if (url.endsWith("/token")) {
        const stale = body.includes("grant_type=authorization_code");
        return new Response(
          JSON.stringify({
            access_token: stale ? "mp-stale" : "mp-fresh",
            refresh_token: "mp-refresh",
            expires_in: 3600,
          }),
        );
      }
      if (!url.endsWith("/mcp") || init?.method === "DELETE") return new Response("");
      const token = new Headers(init?.headers).get("authorization") ?? "";
      const request = JSON.parse(body) as { method: string; params?: { name?: string } };
      if (request.method !== "tools/call") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
      }
      if (token.endsWith("mp-stale")) return new Response("", { status: 401 });
      toolCalls.push({ token, params: request.params });
      const failed = request.params?.name === "get_project";
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: {
            isError: failed,
            content: [
              {
                type: "text",
                text: failed ? "Project not found" : '{"result":{"unlimited":true}}',
              },
            ],
          },
        }),
      );
    };

    const layer = Layer.effect(
      ExternalMcpService,
      makeWithOptions({ fetchImpl: mockFetch, now: () => 1_700_000_000_000 }),
    ).pipe(
      Layer.provide(makeMemorySecretStore()),
      Layer.provide(
        Layer.succeed(ServerConfig.ServerConfig, {
          stateDir: tmpDir,
        } as ServerConfig.ServerConfig["Service"]),
      ),
    );

    return Effect.gen(function* () {
      const svc = yield* ExternalMcpService;
      const early = yield* Effect.result(svc.callTool("magicpath", "get_api_quota", {}));
      expect(early).toMatchObject({ failure: { detail: "Sign in to MagicPath first." } });

      const auth = yield* svc.startAuth({
        id: "magicpath",
        callbackOrigin: "http://127.0.0.1:3773",
      });
      const state = new URL(auth.authorizationUrl).searchParams.get("state")!;
      expect((yield* svc.completeAuthCallback({ state, code: "c" })).ok).toBe(true);

      expect(yield* svc.callTool("magicpath", "get_api_quota", {})).toEqual({
        unlimited: true,
      });
      expect(toolCalls).toEqual([
        { token: "Bearer mp-fresh", params: { name: "get_api_quota", arguments: {} } },
      ]);
      const missing = yield* Effect.result(
        svc.callTool("magicpath", "get_project", { projectId: "1234567" }),
      );
      expect(missing).toMatchObject({ failure: { detail: "Project not found" } });
    }).pipe(
      Effect.provide(layer),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tmpDir, { recursive: true, force: true }))),
    );
  });
});

describe("describeOAuthHttpFailure", () => {
  it("reports a server outage without echoing the maintenance page", () => {
    const html = "<!DOCTYPE html><html><head><title>Offline for Maintenance</title></head></html>";
    const message = describeOAuthHttpFailure("OAuth client registration failed", 503, html);
    expect(message).toContain("unavailable right now (HTTP 503)");
    expect(message).not.toContain("<");
  });

  it("keeps a short plain-text reason for client errors", () => {
    expect(describeOAuthHttpFailure("Token request failed", 400, '{"error":"invalid_grant"}')).toBe(
      'Token request failed (400): {"error":"invalid_grant"}',
    );
  });

  it("drops an HTML body on a client error", () => {
    expect(describeOAuthHttpFailure("Token request failed", 404, "<html>nope</html>")).toBe(
      "Token request failed (404).",
    );
  });
});

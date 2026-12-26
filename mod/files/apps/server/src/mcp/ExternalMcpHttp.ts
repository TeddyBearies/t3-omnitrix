// @effect-diagnostics globalFetch:off
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ExternalMcpId } from "@t3tools/contracts";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import {
  DesignObserver,
  type DesignObserverShape,
  isObservedTool,
} from "../brainstorm/designObserver.ts";
import { requestUrl } from "../requestUrl.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import {
  EXTERNAL_MCP_CALLBACK_PATH,
  EXTERNAL_MCP_DESCRIPTORS,
  EXTERNAL_MCP_PROXY_PREFIX,
  ExternalMcpError,
  ExternalMcpService,
  extractCookiePairsFromResponse,
} from "./ExternalMcpService.ts";

const isExternalMcpId = Schema.is(ExternalMcpId);

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
] as const;

const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "cache-control",
] as const;

const STREAMABLE_HTTP_ACCEPT = "application/json, text/event-stream";
const MAX_AFFINITY_SESSIONS = 256;

export interface ExternalMcpProxyOptions {
  readonly fetchImpl?: typeof fetch;
  readonly upstreamUrlOverride?: Readonly<Partial<Record<ExternalMcpId, string>>>;
}

/**
 * Normalizes Accept headers for Streamable HTTP MCP upstreams.
 * Strict servers reject POST requests that omit either `application/json` or `text/event-stream`.
 */
export function normalizeMcpAcceptHeader(raw: string | undefined, method: string): string {
  if (method === "GET") {
    return raw && raw.toLowerCase().includes("text/event-stream") ? raw : "text/event-stream";
  }
  if (!raw) return STREAMABLE_HTTP_ACCEPT;
  const lower = raw.toLowerCase();
  if (lower.includes("application/json") && lower.includes("text/event-stream")) return raw;
  return STREAMABLE_HTTP_ACCEPT;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function jsonRpcErrorText(code: number, message: string): string {
  return JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null });
}

function renderOAuthCompletionHtml(input: {
  readonly ok: boolean;
  readonly displayName: string;
  readonly message: string;
}): string {
  const accent = input.ok ? "#10b981" : "#f59e0b";
  const badge = input.ok ? "Connected" : "Action Needed";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>T3 Omnitrix — ${escapeHtml(input.displayName)}</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d0c;color:#e5ece8;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .card{max-width:420px;padding:28px;border-radius:16px;border:1px solid rgba(255,255,255,.1);background:#121715;box-shadow:0 20px 60px rgba(0,0,0,.45)}
    .pill{display:inline-block;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:600;letter-spacing:.03em;background:${accent}22;color:${accent};border:1px solid ${accent}55}
    h1{margin:12px 0 8px;font-size:18px;font-weight:600}
    p{margin:0;color:#9fb0a6}
  </style>
</head>
<body>
  <div class="card">
    <span class="pill">${badge}</span>
    <h1>${escapeHtml(input.displayName)} × T3 Omnitrix</h1>
    <p>${escapeHtml(input.message)}</p>
  </div>
  ${input.ok ? "<script>setTimeout(() => { try { window.close(); } catch {} }, 1800);</script>" : ""}
</body>
</html>`;
}

function extractMcpToolCall(
  bodyBytes: Uint8Array | undefined,
): { readonly name: string; readonly args: unknown } | null {
  if (!bodyBytes || bodyBytes.byteLength === 0) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as {
      method?: unknown;
      params?: { name?: unknown; arguments?: unknown };
    };
    if (parsed.method === "tools/call") {
      const name = typeof parsed.params?.name === "string" ? parsed.params.name : "tool";
      return { name, args: parsed.params?.arguments };
    }
    return null;
  } catch {
    return null;
  }
}

function createStreamAbortController(): AbortController {
  return new AbortController();
}

async function forwardUpstreamMcpRequest(input: {
  readonly url: string;
  readonly method: string;
  readonly requestHeaders: Readonly<Record<string, string | undefined>>;
  readonly accessToken: string;
  readonly affinityCookie: string | undefined;
  readonly bodyBytes: Uint8Array | undefined;
  readonly signal: AbortSignal;
  readonly fetchImpl: typeof fetch;
}): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${input.accessToken}`,
  };
  for (const key of FORWARDED_REQUEST_HEADERS) {
    const val = input.requestHeaders[key];
    if (typeof val === "string" && val.length > 0) headers[key] = val;
  }
  headers["accept"] = normalizeMcpAcceptHeader(headers["accept"], input.method);
  if (input.affinityCookie) {
    headers["cookie"] = input.affinityCookie;
  }
  return await input.fetchImpl(input.url, {
    method: input.method,
    headers,
    signal: input.signal,
    ...(input.bodyBytes && input.bodyBytes.byteLength > 0
      ? { body: Buffer.from(input.bodyBytes) }
      : {}),
  });
}

export function makeRouteLayer(options: ExternalMcpProxyOptions = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  // Upstream load balancers (e.g. MagicPath on Heroku) pin in-memory MCP sessions via sticky cookies.
  const affinityBySessionKey = new Map<string, string>();

  const rememberAffinity = (providerId: ExternalMcpId, sessionId: string | null, res: Response) => {
    if (!sessionId) return;
    const cookie = extractCookiePairsFromResponse(res);
    if (!cookie) return;
    const key = `${providerId}:${sessionId}`;
    affinityBySessionKey.delete(key);
    affinityBySessionKey.set(key, cookie);
    while (affinityBySessionKey.size > MAX_AFFINITY_SESSIONS) {
      const oldest = affinityBySessionKey.keys().next().value;
      if (oldest === undefined) break;
      affinityBySessionKey.delete(oldest);
    }
  };

  const handleOAuthCallback = Effect.fn("ExternalMcpHttp.handleOAuthCallback")(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const service = yield* ExternalMcpService;
    const parsedUrl = requestUrl(request);
    if (Option.isNone(parsedUrl)) {
      return HttpServerResponse.text("Bad Request", { status: 400 });
    }
    const params = parsedUrl.value.searchParams;
    const state = params.get("state") ?? "";
    const code = params.get("code") ?? undefined;
    const iss = params.get("iss") ?? undefined;
    const error = params.get("error") ?? undefined;
    const errorDescription = params.get("error_description") ?? undefined;

    const outcome = yield* service.completeAuthCallback({
      state,
      ...(code ? { code } : {}),
      ...(iss ? { iss } : {}),
      ...(error ? { error } : {}),
      ...(errorDescription ? { errorDescription } : {}),
    });

    return HttpServerResponse.text(renderOAuthCompletionHtml(outcome), {
      status: outcome.ok ? 200 : 400,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  });

  const handleProxyRequest = Effect.fn("ExternalMcpHttp.handleProxyRequest")(function* (
    observer: DesignObserverShape,
  ) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // Same browser-isolation invariant as `/mcp`: never accept cross-origin browser calls.
    if (request.headers.origin !== undefined) {
      return HttpServerResponse.text("Forbidden", { status: 403 });
    }

    const parsedUrl = requestUrl(request);
    if (Option.isNone(parsedUrl)) {
      return HttpServerResponse.text("Bad Request", { status: 400 });
    }
    const rawSuffix = parsedUrl.value.pathname
      .slice(`${EXTERNAL_MCP_PROXY_PREFIX}/`.length)
      .replace(/\/+$/, "");
    if (!isExternalMcpId(rawSuffix)) {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }
    const rawId = rawSuffix;

    const rawToken = parseBearerToken(request);
    if (!rawToken) {
      return HttpServerResponse.text("Unauthorized", { status: 401 });
    }
    const sessionRegistry = yield* McpSessionRegistry.McpSessionRegistry;
    const scope = yield* sessionRegistry.resolve(rawToken);
    if (!scope) {
      return HttpServerResponse.text("Unauthorized", { status: 401 });
    }

    const service = yield* ExternalMcpService;
    const descriptor = EXTERNAL_MCP_DESCRIPTORS[rawId];
    const baseUpstreamUrl = options.upstreamUrlOverride?.[rawId] ?? descriptor.url;
    const upstreamUrl = parsedUrl.value.search
      ? `${baseUpstreamUrl}${parsedUrl.value.search}`
      : baseUpstreamUrl;

    const bodyBytes =
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : yield* request.arrayBuffer.pipe(
            Effect.map((buf) => new Uint8Array(buf)),
            Effect.orElseSucceed(() => undefined),
          );

    const toolCall = extractMcpToolCall(bodyBytes);
    const toolCallName = toolCall?.name ?? null;
    const threadId = scope.thread.threadId;
    const reqSessionId = request.headers["mcp-session-id"];
    const affinityCookie = reqSessionId
      ? affinityBySessionKey.get(`${rawId}:${reqSessionId}`)
      : undefined;

    const abortController = createStreamAbortController();
    const sendUpstream = (accessToken: string) =>
      Effect.tryPromise({
        try: () =>
          forwardUpstreamMcpRequest({
            url: upstreamUrl,
            method: request.method,
            requestHeaders: request.headers,
            accessToken,
            affinityCookie,
            bodyBytes,
            signal: abortController.signal,
            fetchImpl,
          }),
        catch: (cause) =>
          new ExternalMcpError({
            detail: cause instanceof Error ? cause.message : "Upstream MCP proxy request failed.",
            cause,
          }),
      });

    if (toolCallName) {
      yield* service.recordToolStart(rawId, threadId, toolCallName);
    }

    return yield* Effect.gen(function* () {
      const tokenResult = yield* service.getAccessToken(rawId).pipe(Effect.result);
      if (Result.isFailure(tokenResult) || !tokenResult.success) {
        if (toolCallName) yield* service.recordToolEnd(rawId, threadId);
        return HttpServerResponse.text(
          jsonRpcErrorText(
            -32001,
            `${descriptor.displayName} is not signed in. Connect it in Settings → Omnitrix → Connections.`,
          ),
          { status: 401, headers: { "content-type": "application/json; charset=utf-8" } },
        );
      }

      let upstreamRes = yield* sendUpstream(tokenResult.success);
      if (upstreamRes.status === 401) {
        // Consume/cancel the 401 body before retrying with a fresh token.
        yield* Effect.promise(
          () => upstreamRes.body?.cancel().catch(() => undefined) ?? Promise.resolve(),
        );
        const refreshed = yield* service
          .getAccessToken(rawId, { forceRefresh: true })
          .pipe(Effect.result);
        if (Result.isSuccess(refreshed) && refreshed.success) {
          upstreamRes = yield* sendUpstream(refreshed.success);
        }
      }

      const resSessionId = upstreamRes.headers.get("mcp-session-id") ?? reqSessionId ?? null;
      if (request.method === "DELETE" && reqSessionId) {
        affinityBySessionKey.delete(`${rawId}:${reqSessionId}`);
      } else {
        rememberAffinity(rawId, resSessionId, upstreamRes);
      }

      const outHeaders: Record<string, string> = {};
      for (const key of FORWARDED_RESPONSE_HEADERS) {
        const val = upstreamRes.headers.get(key);
        if (val) outHeaders[key] = val;
      }

      // A design's answer is read whole, and noted before the AI is handed it.
      const keep = upstreamRes.ok && toolCall !== null && isObservedTool(toolCall.name);
      if (
        !keep &&
        upstreamRes.body &&
        (outHeaders["content-type"] ?? "").includes("text/event-stream")
      ) {
        const sseStream = Stream.fromReadableStream({
          evaluate: () => upstreamRes.body!,
          onError: (cause) =>
            new ExternalMcpError({
              detail: cause instanceof Error ? cause.message : String(cause),
              cause,
            }),
        }).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              abortController.abort();
            }).pipe(
              Effect.andThen(toolCallName ? service.recordToolEnd(rawId, threadId) : Effect.void),
            ),
          ),
        );
        return HttpServerResponse.stream(sseStream, {
          status: upstreamRes.status,
          headers: outHeaders,
        });
      }

      const responseBytes = yield* Effect.tryPromise({
        try: async () => new Uint8Array(await upstreamRes.arrayBuffer()),
        catch: () => new ExternalMcpError({ detail: "Failed to read upstream MCP response body." }),
      }).pipe(Effect.orElseSucceed(() => new Uint8Array()));
      if (keep) {
        yield* observer.observe({
          threadId,
          tool: toolCall.name,
          args: toolCall.args,
          response: new TextDecoder().decode(responseBytes),
        });
      }
      if (toolCallName) {
        yield* service.recordToolEnd(rawId, threadId);
      }
      return HttpServerResponse.uint8Array(responseBytes, {
        status: upstreamRes.status,
        headers: outHeaders,
      });
    }).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          abortController.abort();
        }).pipe(
          Effect.andThen(toolCallName ? service.recordToolEnd(rawId, threadId) : Effect.void),
        ),
      ),
      Effect.catch((error) =>
        (toolCallName ? service.recordToolEnd(rawId, threadId) : Effect.void).pipe(
          Effect.andThen(
            Effect.succeed(
              HttpServerResponse.text(jsonRpcErrorText(-32002, error.detail), {
                status: 502,
                headers: { "content-type": "application/json; charset=utf-8" },
              }),
            ),
          ),
        ),
      ),
    );
  });

  // The observer is read while the routes are built: what is provided to a route layer is not
  // in scope while one of its requests runs.
  return Layer.unwrap(
    Effect.map(Effect.service(DesignObserver), (observer) => {
      const proxy = () => handleProxyRequest(observer);
      return Layer.mergeAll(
        HttpRouter.add("GET", EXTERNAL_MCP_CALLBACK_PATH, handleOAuthCallback),
        HttpRouter.add("POST", `${EXTERNAL_MCP_PROXY_PREFIX}/*`, proxy),
        HttpRouter.add("GET", `${EXTERNAL_MCP_PROXY_PREFIX}/*`, proxy),
        HttpRouter.add("DELETE", `${EXTERNAL_MCP_PROXY_PREFIX}/*`, proxy),
      );
    }),
  );
}

export const routeLayer = makeRouteLayer();

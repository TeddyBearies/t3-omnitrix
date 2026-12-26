// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SynchronizedRef from "effect/SynchronizedRef";
import {
  type ExternalMcpActivityEntry,
  type ExternalMcpConnectionState,
  type ExternalMcpId,
  type ExternalMcpListResult,
  type ExternalMcpStartAuthResult,
  type ExternalMcpStatusSnapshot,
  type ExternalMcpTestResult,
} from "@t3tools/contracts";
import type { ExternalMcpServerSessionConfig } from "@t3tools/provider-core/server/mcpSession";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";

export class ExternalMcpError extends Schema.TaggedError<ExternalMcpError>()("ExternalMcpError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export interface ExternalMcpDescriptor {
  readonly id: ExternalMcpId;
  readonly displayName: string;
  readonly mcpServerName: string;
  readonly url: string;
  readonly docsUrl: string;
  readonly defaultScopes: string;
  readonly fallbackAuthServer: {
    readonly issuer: string;
    readonly authorizationEndpoint: string;
    readonly tokenEndpoint: string;
    readonly registrationEndpoint: string;
    readonly revocationEndpoint?: string;
  };
  readonly instructions: string;
}

const MAGICPATH_INSTRUCTIONS = `## MagicPath Brainstorm (connected via \`magicpath\` MCP)

- Use the \`magicpath\` MCP tools when the user asks to ideate, mood board, sketch flows, draw wireframes, create UI screens, or turn designs into code.
- Before generating or editing designs, call \`get_context\` (or read \`magicpath://guide\`) so you respect live canvas selection, active project state, and existing design tokens.
- When the user mentions a selected frame or sketch on the Brainstorm canvas, inspect the active selection first rather than guessing.
- When building from a design, read the component's real source with the \`magicpath\` tools and start from that code, with its assets and animations. Never recreate a design from a screenshot or a description; if the source cannot be read, say so.`;

export const EXTERNAL_MCP_DESCRIPTORS: Readonly<Record<ExternalMcpId, ExternalMcpDescriptor>> = {
  magicpath: {
    id: "magicpath",
    displayName: "MagicPath",
    mcpServerName: "magicpath",
    url: "https://api.magicpath.ai/mcp",
    docsUrl: "https://www.magicpath.ai/documentation/features/external-agents",
    defaultScopes: "magicpath:read magicpath:write",
    fallbackAuthServer: {
      issuer: "https://api.magicpath.ai/",
      authorizationEndpoint: "https://api.magicpath.ai/authorize",
      tokenEndpoint: "https://api.magicpath.ai/token",
      registrationEndpoint: "https://api.magicpath.ai/register",
      revocationEndpoint: "https://api.magicpath.ai/revoke",
    },
    instructions: MAGICPATH_INSTRUCTIONS,
  },
};

export const EXTERNAL_MCP_CALLBACK_PATH = "/oauth/external-mcp/callback";
export const EXTERNAL_MCP_PROXY_PREFIX = "/mcp/external";

const PENDING_AUTH_TTL_MS = 10 * 60 * 1_000;
const TOKEN_REFRESH_LEAD_MS = 60 * 1_000;
const ACTIVITY_STALE_MS = 60 * 1_000;

interface StoredOAuthTokenRecord {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly tokenType: string;
  readonly scope?: string;
  readonly expiresAtMs?: number;
  readonly connectedAt: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly tokenEndpoint: string;
  readonly revocationEndpoint?: string;
}

interface PersistedPreferences {
  readonly disabledProviderInstanceIds: Readonly<Record<string, ReadonlyArray<string>>>;
}

interface PendingAuthSession {
  readonly id: ExternalMcpId;
  readonly state: string;
  readonly codeVerifier: string;
  readonly callbackUrl: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly authorizationUrl: string;
  readonly tokenEndpoint: string;
  readonly revocationEndpoint?: string;
  readonly expiresAtMs: number;
}

interface ActivityTrack {
  readonly inFlightCount: number;
  readonly lastTool: string | null;
  readonly updatedAtMs: number;
}

interface ServiceState {
  readonly pendingByState: ReadonlyMap<string, PendingAuthSession>;
  readonly lastErrorById: ReadonlyMap<ExternalMcpId, string>;
  readonly expiredIds: ReadonlySet<ExternalMcpId>;
  readonly activityByProvider: ReadonlyMap<ExternalMcpId, ReadonlyMap<string, ActivityTrack>>;
}

export interface ExternalMcpServiceShape {
  readonly list: () => Effect.Effect<ExternalMcpListResult>;
  readonly startAuth: (input: {
    readonly id: ExternalMcpId;
    readonly callbackOrigin: string;
  }) => Effect.Effect<ExternalMcpStartAuthResult, ExternalMcpError>;
  readonly completeAuthCallback: (input: {
    readonly state: string;
    readonly code?: string;
    readonly iss?: string;
    readonly error?: string;
    readonly errorDescription?: string;
  }) => Effect.Effect<{
    readonly ok: boolean;
    readonly displayName: string;
    readonly message: string;
  }>;
  readonly disconnect: (id: ExternalMcpId) => Effect.Effect<ExternalMcpListResult>;
  readonly setProviderAccess: (input: {
    readonly id: ExternalMcpId;
    readonly providerInstanceId: string;
    readonly enabled: boolean;
  }) => Effect.Effect<ExternalMcpListResult>;
  readonly getAccessToken: (
    id: ExternalMcpId,
    options?: { readonly forceRefresh?: boolean },
  ) => Effect.Effect<string | null, ExternalMcpError>;
  readonly testConnection: (id: ExternalMcpId) => Effect.Effect<ExternalMcpTestResult>;
  /** Runs one tool as the signed-in account, with no model turn. Calls run one at a time. */
  readonly callTool: (
    id: ExternalMcpId,
    name: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, ExternalMcpError>;
  readonly resolveSessionServers: (input: {
    readonly providerInstanceId: string;
    readonly proxyOrigin: string;
    readonly authorizationHeader: string;
  }) => Effect.Effect<ReadonlyArray<ExternalMcpServerSessionConfig>>;
  readonly recordToolStart: (
    id: ExternalMcpId,
    threadId: string,
    toolName: string | null,
  ) => Effect.Effect<void>;
  readonly recordToolEnd: (id: ExternalMcpId, threadId: string) => Effect.Effect<void>;
}

export class ExternalMcpService extends Context.Service<
  ExternalMcpService,
  ExternalMcpServiceShape
>()("t3/mcp/ExternalMcpService") {}

export interface ExternalMcpServiceOptions {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}

export function createPkcePair(): { readonly verifier: string; readonly challenge: string } {
  const verifier = NodeCrypto.randomBytes(32).toString("base64url");
  const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function parseMcpJsonOrSsePayload(rawBody: string): unknown {
  const trimmed = rawBody.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const dataLines: string[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (payload && payload !== "[DONE]") dataLines.push(payload);
    }
  }
  for (let i = dataLines.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(dataLines[i]!);
    } catch {
      continue;
    }
  }
  return null;
}

function isoFromMs(ms: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(ms));
}

function decodeStoredToken(bytes: Uint8Array): StoredOAuthTokenRecord | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as StoredOAuthTokenRecord;
    return typeof parsed.accessToken === "string" && parsed.accessToken.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function encodeStoredToken(record: StoredOAuthTokenRecord): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(record));
}

function secretKeyFor(id: ExternalMcpId): string {
  return `external-mcp-${id}`;
}

function prefsPathFor(stateDir: string): string {
  return NodePath.join(stateDir, "omnitrix-external-mcp.json");
}

function readPrefs(stateDir: string): PersistedPreferences {
  const file = prefsPathFor(stateDir);
  if (!NodeFS.existsSync(file)) return { disabledProviderInstanceIds: {} };
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Partial<PersistedPreferences>;
    const rawMap = parsed.disabledProviderInstanceIds;
    if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
      return { disabledProviderInstanceIds: {} };
    }
    const clean: Record<string, ReadonlyArray<string>> = {};
    for (const [k, v] of Object.entries(rawMap)) {
      if (Array.isArray(v)) {
        clean[k] = [...new Set(v.filter((entry): entry is string => typeof entry === "string"))];
      }
    }
    return { disabledProviderInstanceIds: clean };
  } catch {
    return { disabledProviderInstanceIds: {} };
  }
}

function writePrefs(stateDir: string, prefs: PersistedPreferences, nowMs: number): void {
  const file = prefsPathFor(stateDir);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${nowMs}.tmp`;
  NodeFS.writeFileSync(tmp, `${JSON.stringify(prefs, null, 2)}\n`, { mode: 0o600 });
  NodeFS.renameSync(tmp, file);
}

function sanitizeOrigin(rawOrigin: string): string {
  const parsed = new URL(rawOrigin);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported callback origin protocol: ${parsed.protocol}`);
  }
  return parsed.origin;
}

interface DiscoveredAuthServer {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string;
  readonly revocationEndpoint?: string;
}

async function discoverAuthServer(
  descriptor: ExternalMcpDescriptor,
  fetchImpl: typeof fetch,
): Promise<DiscoveredAuthServer> {
  const fallback = descriptor.fallbackAuthServer;
  try {
    const mcpOrigin = new URL(descriptor.url).origin;
    const res = await fetchImpl(`${mcpOrigin}/.well-known/oauth-authorization-server`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as Record<string, unknown>;
    const issuer = typeof data["issuer"] === "string" ? data["issuer"] : fallback.issuer;
    const authorizationEndpoint =
      typeof data["authorization_endpoint"] === "string"
        ? data["authorization_endpoint"]
        : fallback.authorizationEndpoint;
    const tokenEndpoint =
      typeof data["token_endpoint"] === "string" ? data["token_endpoint"] : fallback.tokenEndpoint;
    const registrationEndpoint =
      typeof data["registration_endpoint"] === "string"
        ? data["registration_endpoint"]
        : fallback.registrationEndpoint;
    const revocationEndpoint =
      typeof data["revocation_endpoint"] === "string"
        ? data["revocation_endpoint"]
        : fallback.revocationEndpoint;
    return {
      issuer,
      authorizationEndpoint,
      tokenEndpoint,
      registrationEndpoint,
      ...(revocationEndpoint ? { revocationEndpoint } : {}),
    };
  } catch {
    return fallback;
  }
}

/**
 * Short, user-facing text for a failed OAuth call. A server outage answers with a whole HTML
 * maintenance page, which must never reach the UI.
 */
export function describeOAuthHttpFailure(step: string, status: number, body: string): string {
  if (status >= 500) {
    return `The MCP sign-in service is unavailable right now (HTTP ${status}). It may be down for maintenance, so try again in a few minutes.`;
  }
  const text = /<\s*(?:!doctype|html|head|body)/i.test(body) ? "" : body.trim().slice(0, 200);
  return text.length > 0 ? `${step} (${status}): ${text}` : `${step} (${status}).`;
}

async function registerOAuthClient(input: {
  readonly registrationEndpoint: string;
  readonly callbackUrl: string;
  readonly fetchImpl: typeof fetch;
}): Promise<{ readonly clientId: string; readonly clientSecret?: string }> {
  const res = await input.fetchImpl(input.registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "T3 Omnitrix Brainstorm",
      redirect_uris: [input.callbackUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(describeOAuthHttpFailure("OAuth client registration failed", res.status, body));
  }
  const data = (await res.json()) as Record<string, unknown>;
  const clientId = typeof data["client_id"] === "string" ? data["client_id"].trim() : "";
  if (!clientId) {
    throw new Error("OAuth registration response did not include client_id.");
  }
  const clientSecret =
    typeof data["client_secret"] === "string" && data["client_secret"].trim().length > 0
      ? data["client_secret"].trim()
      : undefined;
  return { clientId, ...(clientSecret ? { clientSecret } : {}) };
}

async function postTokenForm(input: {
  readonly tokenEndpoint: string;
  readonly params: Record<string, string>;
  readonly fetchImpl: typeof fetch;
}): Promise<Record<string, unknown>> {
  const res = await input.fetchImpl(input.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(input.params).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeOAuthHttpFailure("Token request failed", res.status, text));
  }
  return (await res.json()) as Record<string, unknown>;
}

async function revokeOAuthToken(input: {
  readonly revocationEndpoint: string;
  readonly token: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly fetchImpl: typeof fetch;
}): Promise<void> {
  const body = new URLSearchParams({
    token: input.token,
    client_id: input.clientId,
  });
  if (input.clientSecret) body.set("client_secret", input.clientSecret);
  await input.fetchImpl(input.revocationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(6_000),
  });
}

export function extractCookiePairsFromResponse(res: Response): string | null {
  const rawList: string[] =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (() => {
          const single = res.headers.get("set-cookie");
          return single ? [single] : [];
        })();
  const pairs = rawList
    .map((header) => header.split(";", 1)[0]?.trim() ?? "")
    .filter((pair) => pair.includes("="));
  return pairs.length > 0 ? pairs.join("; ") : null;
}

class McpHttpError extends Schema.TaggedError<McpHttpError>()("McpHttpError", {
  status: Schema.Number,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const isMcpHttpError = Schema.is(McpHttpError);

type McpSend = (id: number, method: string, params: unknown) => Promise<unknown>;

/** One MCP session: initialize, run the requests, and always close it. */
async function withMcpSession<A>(
  input: {
    readonly descriptor: ExternalMcpDescriptor;
    readonly token: string;
    readonly fetchImpl: typeof fetch;
    readonly timeoutMs: number;
  },
  run: (send: McpSend) => Promise<A>,
): Promise<A> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${input.token}`,
  };
  const initRes = await input.fetchImpl(input.descriptor.url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "t3-omnitrix", version: "0.3.1" },
      },
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!initRes.ok) {
    throw new McpHttpError({
      status: initRes.status,
      detail: `HTTP ${initRes.status} from ${input.descriptor.displayName}`,
    });
  }
  const sessionId = initRes.headers.get("mcp-session-id");
  const affinityCookie = extractCookiePairsFromResponse(initRes);
  const sessionHeaders: Record<string, string> = {
    ...headers,
    ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    ...(affinityCookie ? { Cookie: affinityCookie } : {}),
  };

  // Streamable HTTP MCP servers expect notifications/initialized before anything else.
  await input
    .fetchImpl(input.descriptor.url, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      signal: AbortSignal.timeout(8_000),
    })
    .catch(() => undefined);

  const send: McpSend = async (id, method, params) => {
    const response = await input.fetchImpl(input.descriptor.url, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    if (!response.ok) {
      throw new McpHttpError({
        status: response.status,
        detail: `${method} failed with HTTP ${response.status}`,
      });
    }
    const parsed = parseMcpJsonOrSsePayload(await response.text()) as {
      result?: unknown;
      error?: { message?: unknown };
    } | null;
    if (parsed?.error) {
      throw new Error(
        typeof parsed.error.message === "string" ? parsed.error.message : `${method} failed`,
      );
    }
    return parsed?.result;
  };

  try {
    return await run(send);
  } finally {
    if (sessionId) {
      await input
        .fetchImpl(input.descriptor.url, {
          method: "DELETE",
          headers: sessionHeaders,
          signal: AbortSignal.timeout(4_000),
        })
        .catch(() => undefined);
    }
  }
}

/** A tool's answer as data: structured content, else the JSON in its text, out of `result`. */
export function mcpToolData(result: unknown): unknown {
  const answer = (result ?? {}) as {
    isError?: boolean;
    structuredContent?: unknown;
    content?: ReadonlyArray<{ type?: unknown; text?: unknown }>;
  };
  const text = (answer.content ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
  if (answer.isError === true) throw new Error(text.trim().slice(0, 500) || "The tool failed.");
  let data: unknown = answer.structuredContent;
  if (data === undefined) {
    try {
      data = JSON.parse(text);
    } catch {
      return text;
    }
  }
  return data !== null && typeof data === "object" && "result" in data
    ? (data as { result: unknown }).result
    : data;
}

async function probeMcpTools(input: {
  readonly descriptor: ExternalMcpDescriptor;
  readonly token: string;
  readonly fetchImpl: typeof fetch;
}): Promise<ReadonlyArray<string>> {
  return withMcpSession({ ...input, timeoutMs: 12_000 }, async (send) => {
    const result = (await send(2, "tools/list", {})) as
      | { tools?: ReadonlyArray<{ name?: unknown }> }
      | undefined;
    return (result?.tools ?? [])
      .map((tool) => (typeof tool.name === "string" ? tool.name : ""))
      .filter((name) => name.length > 0);
  });
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

export const makeWithOptions = Effect.fn("ExternalMcpService.make")(function* (
  options: ExternalMcpServiceOptions = {},
) {
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => DateTime.toEpochMillis(DateTime.nowUnsafe()));
  const stateRef = yield* SynchronizedRef.make<ServiceState>({
    pendingByState: new Map(),
    lastErrorById: new Map(),
    expiredIds: new Set(),
    activityByProvider: new Map(),
  });
  const tokenLock = yield* Semaphore.make(1);
  const callLock = yield* Semaphore.make(1);

  const readToken = Effect.fn("ExternalMcpService.readToken")(function* (id: ExternalMcpId) {
    const raw = yield* secretStore.get(secretKeyFor(id)).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(raw)) return null;
    return decodeStoredToken(raw.value);
  });

  const writeToken = Effect.fn("ExternalMcpService.writeToken")(function* (
    id: ExternalMcpId,
    record: StoredOAuthTokenRecord,
  ) {
    yield* secretStore.set(secretKeyFor(id), encodeStoredToken(record)).pipe(
      Effect.mapError(
        (cause) =>
          new ExternalMcpError({
            detail: `Could not persist ${id} credentials: ${cause.message}`,
            cause,
          }),
      ),
    );
  });

  const setLastError = (id: ExternalMcpId, message: string | null, expired?: boolean) =>
    SynchronizedRef.update(stateRef, (current) => {
      const nextErrors = new Map(current.lastErrorById);
      if (message === null) nextErrors.delete(id);
      else nextErrors.set(id, message);
      const nextExpired = new Set(current.expiredIds);
      if (expired === true) nextExpired.add(id);
      else if (expired === false || message === null) nextExpired.delete(id);
      return { ...current, lastErrorById: nextErrors, expiredIds: nextExpired };
    });

  const list: ExternalMcpServiceShape["list"] = Effect.fn("ExternalMcpService.list")(function* () {
    const currentNow = now();
    const state = yield* SynchronizedRef.get(stateRef);
    const prefs = readPrefs(serverConfig.stateDir);
    const providers: ExternalMcpStatusSnapshot[] = [];

    for (const descriptor of Object.values(EXTERNAL_MCP_DESCRIPTORS)) {
      const token = yield* readToken(descriptor.id);
      const pending = [...state.pendingByState.values()].find(
        (entry) => entry.id === descriptor.id && entry.expiresAtMs > currentNow,
      );
      const lastError = state.lastErrorById.get(descriptor.id) ?? null;

      let connectionState: ExternalMcpConnectionState = "disconnected";
      if (pending) {
        connectionState = "pending_auth";
      } else if (token) {
        const expired =
          state.expiredIds.has(descriptor.id) ||
          (token.expiresAtMs !== undefined &&
            token.expiresAtMs <= currentNow &&
            !token.refreshToken);
        connectionState = expired ? "expired" : "connected";
      } else if (lastError) {
        connectionState = "error";
      }

      const rawActivity = state.activityByProvider.get(descriptor.id);
      const activeThreads: ExternalMcpActivityEntry[] = [];
      if (rawActivity) {
        for (const [threadId, entry] of rawActivity.entries()) {
          if (entry.inFlightCount > 0 && currentNow - entry.updatedAtMs <= ACTIVITY_STALE_MS) {
            activeThreads.push({
              threadId,
              inFlightCount: entry.inFlightCount,
              lastTool: entry.lastTool,
              updatedAt: isoFromMs(entry.updatedAtMs),
            });
          }
        }
      }

      providers.push({
        id: descriptor.id,
        displayName: descriptor.displayName,
        url: descriptor.url,
        docsUrl: descriptor.docsUrl,
        state: connectionState,
        connectedAt: token?.connectedAt ?? null,
        expiresAt: token?.expiresAtMs !== undefined ? isoFromMs(token.expiresAtMs) : null,
        disabledProviderInstanceIds: [...(prefs.disabledProviderInstanceIds[descriptor.id] ?? [])],
        lastError,
        pendingAuthUrl: pending?.authorizationUrl ?? null,
        activeThreads,
      });
    }

    return { providers };
  });

  const startAuth: ExternalMcpServiceShape["startAuth"] = Effect.fn("ExternalMcpService.startAuth")(
    function* ({ id, callbackOrigin }) {
      const descriptor = EXTERNAL_MCP_DESCRIPTORS[id];
      const origin = yield* Effect.try({
        try: () => sanitizeOrigin(callbackOrigin),
        catch: (cause) =>
          new ExternalMcpError({
            detail: errorMessage(cause, "Invalid callback origin."),
            cause,
          }),
      });
      const callbackUrl = `${origin}${EXTERNAL_MCP_CALLBACK_PATH}`;
      const discovered = yield* Effect.tryPromise({
        try: () => discoverAuthServer(descriptor, fetchImpl),
        catch: (cause) =>
          new ExternalMcpError({
            detail: errorMessage(cause, "OAuth server discovery failed."),
            cause,
          }),
      });
      const registered = yield* Effect.tryPromise({
        try: () =>
          registerOAuthClient({
            registrationEndpoint: discovered.registrationEndpoint,
            callbackUrl,
            fetchImpl,
          }),
        catch: (cause) =>
          new ExternalMcpError({
            detail: errorMessage(cause, "OAuth client registration failed."),
            cause,
          }),
      });

      const { verifier, challenge } = createPkcePair();
      const oauthState = NodeCrypto.randomBytes(24).toString("base64url");
      const authUrl = new URL(discovered.authorizationEndpoint);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", registered.clientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("scope", descriptor.defaultScopes);
      authUrl.searchParams.set("state", oauthState);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("resource", descriptor.url);

      const expiresAtMs = now() + PENDING_AUTH_TTL_MS;
      const pending: PendingAuthSession = {
        id,
        state: oauthState,
        codeVerifier: verifier,
        callbackUrl,
        issuer: discovered.issuer,
        clientId: registered.clientId,
        ...(registered.clientSecret ? { clientSecret: registered.clientSecret } : {}),
        authorizationUrl: authUrl.toString(),
        tokenEndpoint: discovered.tokenEndpoint,
        ...(discovered.revocationEndpoint
          ? { revocationEndpoint: discovered.revocationEndpoint }
          : {}),
        expiresAtMs,
      };

      yield* SynchronizedRef.update(stateRef, (current) => {
        const nextPending = new Map<string, PendingAuthSession>();
        const currentNow = now();
        for (const [k, v] of current.pendingByState.entries()) {
          if (v.id !== id && v.expiresAtMs > currentNow) nextPending.set(k, v);
        }
        nextPending.set(oauthState, pending);
        const nextErrors = new Map(current.lastErrorById);
        nextErrors.delete(id);
        return { ...current, pendingByState: nextPending, lastErrorById: nextErrors };
      });

      return {
        id,
        authorizationUrl: pending.authorizationUrl,
        callbackUrl,
        expiresAt: isoFromMs(expiresAtMs),
      };
    },
  );

  const completeAuthCallback: ExternalMcpServiceShape["completeAuthCallback"] = Effect.fn(
    "ExternalMcpService.completeAuthCallback",
  )(function* ({ state, code, iss, error, errorDescription }) {
    const pending = yield* SynchronizedRef.modify(stateRef, (current) => {
      const found = current.pendingByState.get(state) ?? null;
      if (!found) return [null, current] as const;
      const nextPending = new Map(current.pendingByState);
      nextPending.delete(state);
      return [found, { ...current, pendingByState: nextPending }] as const;
    });

    if (!pending || pending.expiresAtMs <= now()) {
      return {
        ok: false,
        displayName: "Brainstorm",
        message:
          "This sign-in link has expired or was already used. Start sign-in again from T3 Omnitrix.",
      };
    }

    const descriptor = EXTERNAL_MCP_DESCRIPTORS[pending.id];
    if (
      iss !== undefined &&
      iss.trim().length > 0 &&
      iss.replace(/\/+$/, "") !== pending.issuer.replace(/\/+$/, "")
    ) {
      const msg = "OAuth issuer mismatch. Start sign-in again from T3 Omnitrix.";
      yield* setLastError(pending.id, msg);
      return { ok: false, displayName: descriptor.displayName, message: msg };
    }
    if (error || !code) {
      const msg = errorDescription || error || "Sign-in was canceled.";
      yield* setLastError(pending.id, msg);
      return { ok: false, displayName: descriptor.displayName, message: msg };
    }

    const exchanged = yield* Effect.tryPromise({
      try: () =>
        postTokenForm({
          tokenEndpoint: pending.tokenEndpoint,
          params: {
            grant_type: "authorization_code",
            code,
            redirect_uri: pending.callbackUrl,
            client_id: pending.clientId,
            code_verifier: pending.codeVerifier,
            resource: descriptor.url,
            ...(pending.clientSecret ? { client_secret: pending.clientSecret } : {}),
          },
          fetchImpl,
        }),
      catch: (cause) =>
        new ExternalMcpError({
          detail: errorMessage(cause, "OAuth token exchange failed."),
          cause,
        }),
    }).pipe(Effect.result);

    if (Result.isFailure(exchanged)) {
      yield* setLastError(pending.id, exchanged.failure.detail);
      return { ok: false, displayName: descriptor.displayName, message: exchanged.failure.detail };
    }

    const data = exchanged.success;
    const accessToken = typeof data["access_token"] === "string" ? data["access_token"].trim() : "";
    if (!accessToken) {
      const msg = "Token response did not contain an access token.";
      yield* setLastError(pending.id, msg);
      return { ok: false, displayName: descriptor.displayName, message: msg };
    }
    const refreshToken =
      typeof data["refresh_token"] === "string" && data["refresh_token"].trim().length > 0
        ? data["refresh_token"].trim()
        : undefined;
    const expiresInSec =
      typeof data["expires_in"] === "number" && Number.isFinite(data["expires_in"])
        ? data["expires_in"]
        : undefined;

    const record: StoredOAuthTokenRecord = {
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      tokenType: typeof data["token_type"] === "string" ? data["token_type"] : "Bearer",
      ...(typeof data["scope"] === "string" ? { scope: data["scope"] } : {}),
      ...(expiresInSec !== undefined ? { expiresAtMs: now() + expiresInSec * 1_000 } : {}),
      connectedAt: isoFromMs(now()),
      clientId: pending.clientId,
      ...(pending.clientSecret ? { clientSecret: pending.clientSecret } : {}),
      tokenEndpoint: pending.tokenEndpoint,
      ...(pending.revocationEndpoint ? { revocationEndpoint: pending.revocationEndpoint } : {}),
    };

    const saved = yield* writeToken(pending.id, record).pipe(Effect.result);
    if (Result.isFailure(saved)) {
      yield* setLastError(pending.id, saved.failure.detail);
      return { ok: false, displayName: descriptor.displayName, message: saved.failure.detail };
    }

    yield* setLastError(pending.id, null);
    return {
      ok: true,
      displayName: descriptor.displayName,
      message: `${descriptor.displayName} is now connected to T3 Omnitrix. You can close this tab.`,
    };
  });

  const getAccessToken: ExternalMcpServiceShape["getAccessToken"] = Effect.fn(
    "ExternalMcpService.getAccessToken",
  )(function* (id, opts) {
    return yield* tokenLock.withPermits(1)(
      Effect.gen(function* () {
        const record = yield* readToken(id);
        if (!record) return null;
        const currentNow = now();
        const needsRefresh =
          opts?.forceRefresh === true ||
          (record.expiresAtMs !== undefined &&
            record.expiresAtMs - currentNow <= TOKEN_REFRESH_LEAD_MS);
        if (!needsRefresh) return record.accessToken;
        if (!record.refreshToken) {
          return record.expiresAtMs !== undefined && record.expiresAtMs <= currentNow
            ? null
            : record.accessToken;
        }

        const descriptor = EXTERNAL_MCP_DESCRIPTORS[id];
        const refreshed = yield* Effect.tryPromise({
          try: () =>
            postTokenForm({
              tokenEndpoint: record.tokenEndpoint,
              params: {
                grant_type: "refresh_token",
                refresh_token: record.refreshToken!,
                client_id: record.clientId,
                resource: descriptor.url,
                ...(record.clientSecret ? { client_secret: record.clientSecret } : {}),
              },
              fetchImpl,
            }),
          catch: (cause) =>
            new ExternalMcpError({
              detail: errorMessage(cause, "OAuth token refresh failed."),
              cause,
            }),
        }).pipe(Effect.result);

        if (Result.isFailure(refreshed)) {
          yield* setLastError(
            id,
            `${descriptor.displayName} sign-in expired. Reconnect in Settings.`,
            true,
          );
          return yield* refreshed.failure;
        }

        const data = refreshed.success;
        const nextAccess =
          typeof data["access_token"] === "string" ? data["access_token"].trim() : "";
        if (!nextAccess) {
          return yield* new ExternalMcpError({
            detail: "Refresh response did not contain access_token.",
          });
        }
        const nextRefresh =
          typeof data["refresh_token"] === "string" && data["refresh_token"].trim().length > 0
            ? data["refresh_token"].trim()
            : record.refreshToken;
        const expiresInSec =
          typeof data["expires_in"] === "number" && Number.isFinite(data["expires_in"])
            ? data["expires_in"]
            : undefined;
        const updated: StoredOAuthTokenRecord = {
          ...record,
          accessToken: nextAccess,
          ...(nextRefresh ? { refreshToken: nextRefresh } : {}),
          ...(expiresInSec !== undefined ? { expiresAtMs: now() + expiresInSec * 1_000 } : {}),
        };
        yield* writeToken(id, updated);
        yield* setLastError(id, null);
        return updated.accessToken;
      }),
    );
  });

  const disconnect: ExternalMcpServiceShape["disconnect"] = Effect.fn(
    "ExternalMcpService.disconnect",
  )(function* (id) {
    const existing = yield* readToken(id);
    if (existing?.revocationEndpoint) {
      yield* Effect.tryPromise({
        try: () =>
          revokeOAuthToken({
            revocationEndpoint: existing.revocationEndpoint!,
            token: existing.refreshToken ?? existing.accessToken,
            clientId: existing.clientId,
            ...(existing.clientSecret ? { clientSecret: existing.clientSecret } : {}),
            fetchImpl,
          }),
        catch: (cause) => new ExternalMcpError({ detail: "Token revocation failed.", cause }),
      }).pipe(Effect.ignore);
    }
    yield* secretStore.remove(secretKeyFor(id)).pipe(Effect.ignore);
    yield* SynchronizedRef.update(stateRef, (current) => {
      const nextPending = new Map<string, PendingAuthSession>();
      for (const [k, v] of current.pendingByState.entries()) {
        if (v.id !== id) nextPending.set(k, v);
      }
      const nextErrors = new Map(current.lastErrorById);
      nextErrors.delete(id);
      const nextExpired = new Set(current.expiredIds);
      nextExpired.delete(id);
      const nextActivity = new Map(current.activityByProvider);
      nextActivity.delete(id);
      return {
        pendingByState: nextPending,
        lastErrorById: nextErrors,
        expiredIds: nextExpired,
        activityByProvider: nextActivity,
      };
    });
    return yield* list();
  });

  const setProviderAccess: ExternalMcpServiceShape["setProviderAccess"] = Effect.fn(
    "ExternalMcpService.setProviderAccess",
  )(function* ({ id, providerInstanceId, enabled }) {
    const prefs = readPrefs(serverConfig.stateDir);
    const currentSet = new Set(prefs.disabledProviderInstanceIds[id] ?? []);
    if (enabled) currentSet.delete(providerInstanceId);
    else currentSet.add(providerInstanceId);
    writePrefs(
      serverConfig.stateDir,
      {
        disabledProviderInstanceIds: {
          ...prefs.disabledProviderInstanceIds,
          [id]: [...currentSet].sort(),
        },
      },
      now(),
    );
    return yield* list();
  });

  const testConnection: ExternalMcpServiceShape["testConnection"] = Effect.fn(
    "ExternalMcpService.testConnection",
  )(function* (id) {
    const descriptor = EXTERNAL_MCP_DESCRIPTORS[id];
    const tokenResult = yield* getAccessToken(id).pipe(Effect.result);
    if (Result.isFailure(tokenResult)) {
      return { id, ok: false, toolCount: 0, tools: [], error: tokenResult.failure.detail };
    }
    const token = tokenResult.success;
    if (!token) {
      return {
        id,
        ok: false,
        toolCount: 0,
        tools: [],
        error: `Sign in to ${descriptor.displayName} first.`,
      };
    }

    const probe = yield* Effect.tryPromise({
      try: () => probeMcpTools({ descriptor, token, fetchImpl }),
      catch: (cause) =>
        new ExternalMcpError({
          detail: errorMessage(cause, `Failed to reach ${descriptor.displayName}.`),
          cause,
        }),
    }).pipe(Effect.result);

    if (Result.isFailure(probe)) {
      yield* setLastError(id, probe.failure.detail);
      return { id, ok: false, toolCount: 0, tools: [], error: probe.failure.detail };
    }
    yield* setLastError(id, null);
    return { id, ok: true, toolCount: probe.success.length, tools: [...probe.success] };
  });

  const resolveSessionServers: ExternalMcpServiceShape["resolveSessionServers"] = Effect.fn(
    "ExternalMcpService.resolveSessionServers",
  )(function* ({ providerInstanceId, proxyOrigin, authorizationHeader }) {
    const omnitrixCfg = readOmnitrixServerConfig(serverConfig.stateDir);
    if (!omnitrixCfg.modules.brainstorm.enabled) return [];
    const prefs = readPrefs(serverConfig.stateDir);
    const out: ExternalMcpServerSessionConfig[] = [];
    for (const descriptor of Object.values(EXTERNAL_MCP_DESCRIPTORS)) {
      const disabled = new Set(prefs.disabledProviderInstanceIds[descriptor.id] ?? []);
      if (disabled.has(providerInstanceId)) continue;
      const token = yield* readToken(descriptor.id);
      if (!token) continue;
      out.push({
        id: descriptor.id,
        name: descriptor.mcpServerName,
        endpoint: `${proxyOrigin}${EXTERNAL_MCP_PROXY_PREFIX}/${descriptor.id}`,
        authorizationHeader,
        instructions: descriptor.instructions,
      });
    }
    return out;
  });

  const recordToolStart: ExternalMcpServiceShape["recordToolStart"] = Effect.fn(
    "ExternalMcpService.recordToolStart",
  )(function* (id, threadId, toolName) {
    yield* SynchronizedRef.update(stateRef, (current) => {
      const nextByProvider = new Map(current.activityByProvider);
      const nextForId = new Map(nextByProvider.get(id) ?? []);
      const existing = nextForId.get(threadId);
      nextForId.set(threadId, {
        inFlightCount: (existing?.inFlightCount ?? 0) + 1,
        lastTool: toolName ?? existing?.lastTool ?? null,
        updatedAtMs: now(),
      });
      nextByProvider.set(id, nextForId);
      return { ...current, activityByProvider: nextByProvider };
    });
  });

  const recordToolEnd: ExternalMcpServiceShape["recordToolEnd"] = Effect.fn(
    "ExternalMcpService.recordToolEnd",
  )(function* (id, threadId) {
    yield* SynchronizedRef.update(stateRef, (current) => {
      const nextByProvider = new Map(current.activityByProvider);
      const nextForId = new Map(nextByProvider.get(id) ?? []);
      const existing = nextForId.get(threadId);
      if (!existing) return current;
      const nextCount = Math.max(0, existing.inFlightCount - 1);
      if (nextCount === 0) nextForId.delete(threadId);
      else nextForId.set(threadId, { ...existing, inFlightCount: nextCount, updatedAtMs: now() });
      nextByProvider.set(id, nextForId);
      return { ...current, activityByProvider: nextByProvider };
    });
  });

  const callTool: ExternalMcpServiceShape["callTool"] = Effect.fn("ExternalMcpService.callTool")(
    function* (id, name, args) {
      const descriptor = EXTERNAL_MCP_DESCRIPTORS[id];
      const signedOut = new ExternalMcpError({
        detail: `Sign in to ${descriptor.displayName} first.`,
      });
      const attempt = (token: string) =>
        Effect.tryPromise({
          try: () =>
            withMcpSession({ descriptor, token, fetchImpl, timeoutMs: 45_000 }, async (send) =>
              mcpToolData(await send(2, "tools/call", { name, arguments: args })),
            ),
          catch: (cause) =>
            new ExternalMcpError({
              detail: errorMessage(cause, `${descriptor.displayName} did not answer.`),
              cause,
            }),
        });
      return yield* callLock.withPermits(1)(
        Effect.gen(function* () {
          const token = yield* getAccessToken(id);
          if (token === null) return yield* signedOut;
          return yield* attempt(token).pipe(
            // Refused before the tool ran, so trying once more cannot repeat a change.
            Effect.catchIf(
              (error) => isMcpHttpError(error.cause) && error.cause.status === 401,
              () =>
                getAccessToken(id, { forceRefresh: true }).pipe(
                  Effect.flatMap((fresh) =>
                    fresh === null ? Effect.fail(signedOut) : attempt(fresh),
                  ),
                ),
            ),
          );
        }),
      );
    },
  );

  return ExternalMcpService.of({
    list,
    startAuth,
    completeAuthCallback,
    disconnect,
    setProviderAccess,
    getAccessToken,
    testConnection,
    callTool,
    resolveSessionServers,
    recordToolStart,
    recordToolEnd,
  });
});

export const layer = Layer.effect(ExternalMcpService, makeWithOptions());

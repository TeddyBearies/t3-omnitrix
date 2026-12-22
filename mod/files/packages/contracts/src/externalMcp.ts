import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const EXTERNAL_MCP_IDS = ["magicpath"] as const;
export const ExternalMcpId = Schema.Literals(EXTERNAL_MCP_IDS);
export type ExternalMcpId = typeof ExternalMcpId.Type;

export const ExternalMcpConnectionState = Schema.Literals([
  "disconnected",
  "pending_auth",
  "connected",
  "expired",
  "error",
]);
export type ExternalMcpConnectionState = typeof ExternalMcpConnectionState.Type;

export const ExternalMcpActivityEntry = Schema.Struct({
  threadId: TrimmedNonEmptyString,
  inFlightCount: Schema.Int,
  lastTool: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type ExternalMcpActivityEntry = typeof ExternalMcpActivityEntry.Type;

export const ExternalMcpStatusSnapshot = Schema.Struct({
  id: ExternalMcpId,
  displayName: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  docsUrl: TrimmedNonEmptyString,
  state: ExternalMcpConnectionState,
  connectedAt: Schema.NullOr(Schema.String),
  expiresAt: Schema.NullOr(Schema.String),
  disabledProviderInstanceIds: Schema.Array(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  pendingAuthUrl: Schema.NullOr(Schema.String),
  activeThreads: Schema.Array(ExternalMcpActivityEntry),
});
export type ExternalMcpStatusSnapshot = typeof ExternalMcpStatusSnapshot.Type;

export const ExternalMcpListResult = Schema.Struct({
  providers: Schema.Array(ExternalMcpStatusSnapshot),
});
export type ExternalMcpListResult = typeof ExternalMcpListResult.Type;

export const ExternalMcpStartAuthInput = Schema.Struct({
  id: ExternalMcpId,
  callbackOrigin: Schema.optional(TrimmedNonEmptyString),
});
export type ExternalMcpStartAuthInput = typeof ExternalMcpStartAuthInput.Type;

export const ExternalMcpStartAuthResult = Schema.Struct({
  id: ExternalMcpId,
  authorizationUrl: TrimmedNonEmptyString,
  callbackUrl: TrimmedNonEmptyString,
  expiresAt: Schema.String,
});
export type ExternalMcpStartAuthResult = typeof ExternalMcpStartAuthResult.Type;

export const ExternalMcpDisconnectInput = Schema.Struct({
  id: ExternalMcpId,
});
export type ExternalMcpDisconnectInput = typeof ExternalMcpDisconnectInput.Type;

export const ExternalMcpSetProviderAccessInput = Schema.Struct({
  id: ExternalMcpId,
  providerInstanceId: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
});
export type ExternalMcpSetProviderAccessInput = typeof ExternalMcpSetProviderAccessInput.Type;

export const ExternalMcpTestInput = Schema.Struct({
  id: ExternalMcpId,
});
export type ExternalMcpTestInput = typeof ExternalMcpTestInput.Type;

export const ExternalMcpTestResult = Schema.Struct({
  id: ExternalMcpId,
  ok: Schema.Boolean,
  toolCount: Schema.Int,
  tools: Schema.Array(Schema.String),
  error: Schema.optional(Schema.String),
});
export type ExternalMcpTestResult = typeof ExternalMcpTestResult.Type;

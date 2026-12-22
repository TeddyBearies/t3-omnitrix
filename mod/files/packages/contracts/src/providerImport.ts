import * as Schema from "effect/Schema";
import { AgentSessionProjectGit } from "./agentSessions.ts";
import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

export const PROVIDER_IMPORT_DETAIL_MAX_LENGTH = 200;
export const PROVIDER_IMPORT_ERROR_MAX_LENGTH = 1000;
export const PROVIDER_IMPORT_MAX_FAILURES = 25;
export const PROVIDER_IMPORT_LIST_CHATS_MAX_LIMIT = 50;

export const ProviderImportJobId = TrimmedNonEmptyString.pipe(Schema.brand("ProviderImportJobId"));
export type ProviderImportJobId = typeof ProviderImportJobId.Type;

export const ProviderImportChatResumability = Schema.Literals([
  "native",
  "portable_handoff",
  "probed",
  "none",
]);
export type ProviderImportChatResumability = typeof ProviderImportChatResumability.Type;

export const ProviderImportResolvedResumability = Schema.Literals(["native", "portable_handoff"]);
export type ProviderImportResolvedResumability = typeof ProviderImportResolvedResumability.Type;

export const ProviderImportCapabilities = Schema.Struct({
  passiveDiscovery: Schema.Boolean,
  liveSessionListing: Schema.Boolean,
  chatResumability: ProviderImportChatResumability,
  discoversSkillsInventory: Schema.Boolean,
  suggestsModelPreferences: Schema.Boolean,
  hostAppLockName: Schema.optionalKey(TrimmedNonEmptyString),
  mayRequireFullDiskAccess: Schema.optionalKey(Schema.Boolean),
});
export type ProviderImportCapabilities = typeof ProviderImportCapabilities.Type;

export const ProviderImportWindowDays = Schema.NullOr(Schema.Literals([30, 90, 365]));
export type ProviderImportWindowDays = typeof ProviderImportWindowDays.Type;

export const ProviderImportSourceStatus = Schema.Literals([
  "ready",
  "disabled_detected",
  "requires_live_probe",
  "blocked_app_running",
  "blocked_permission",
  "unavailable",
]);
export type ProviderImportSourceStatus = typeof ProviderImportSourceStatus.Type;

export const ProviderImportSourceRemediation = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("quit_app"),
    appName: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("full_disk_access"),
  }),
  Schema.Struct({
    kind: Schema.Literal("enable_provider"),
  }),
  Schema.Struct({
    kind: Schema.Literal("live_probe_required"),
  }),
]);
export type ProviderImportSourceRemediation = typeof ProviderImportSourceRemediation.Type;

export const ProviderImportInventoryItem = Schema.Struct({
  name: TrimmedNonEmptyString,
  scope: Schema.Literals(["user", "project", "system"]),
  kind: Schema.Literals(["skill", "agent", "mcp"]),
  detail: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ProviderImportInventoryItem = typeof ProviderImportInventoryItem.Type;

export const ProviderImportModelSuggestion = Schema.Struct({
  id: TrimmedNonEmptyString,
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  kind: Schema.Literals(["favorite_model", "custom_model"]),
  modelSlug: TrimmedNonEmptyString,
  modelName: Schema.optionalKey(TrimmedNonEmptyString),
  alreadyApplied: Schema.Boolean,
});
export type ProviderImportModelSuggestion = typeof ProviderImportModelSuggestion.Type;

export const ProviderImportSourceSummary = Schema.Struct({
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  displayName: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
  status: ProviderImportSourceStatus,
  capabilities: ProviderImportCapabilities,
  projectCount: NonNegativeInt,
  chatCount: NonNegativeInt,
  newChatCount: NonNegativeInt,
  inventoryCount: NonNegativeInt,
  inventory: Schema.Array(ProviderImportInventoryItem),
  modelSuggestionCount: NonNegativeInt,
  lastImportedAt: Schema.NullOr(IsoDateTime),
  sharedHomeWithInstanceId: Schema.optionalKey(ProviderInstanceId),
  sharedHomeWithDisplayName: Schema.optionalKey(TrimmedNonEmptyString),
  remediation: Schema.optionalKey(ProviderImportSourceRemediation),
  truncated: Schema.optionalKey(Schema.Boolean),
});
export type ProviderImportSourceSummary = typeof ProviderImportSourceSummary.Type;

export const ProviderImportProjectSourceBreakdown = Schema.Struct({
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  chatCount: NonNegativeInt,
  newChatCount: NonNegativeInt,
  resumability: ProviderImportResolvedResumability,
});
export type ProviderImportProjectSourceBreakdown = typeof ProviderImportProjectSourceBreakdown.Type;

export const ProviderImportProjectCandidate = Schema.Struct({
  path: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectId: Schema.optionalKey(ProjectId),
  sources: Schema.Array(ProviderImportProjectSourceBreakdown),
  threadCount: NonNegativeInt,
  newThreadCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  alreadyImported: Schema.Boolean,
  git: Schema.optionalKey(Schema.NullOr(AgentSessionProjectGit)),
  /** The project exists but is archived, so importing restores it. */
  archived: Schema.optionalKey(Schema.Boolean),
  /** A folder that mirrors an app's own storage, not somewhere anyone works. */
  mirror: Schema.optionalKey(Schema.Boolean),
});
export type ProviderImportProjectCandidate = typeof ProviderImportProjectCandidate.Type;

export const ProviderImportScanInput = Schema.Struct({
  instanceIds: Schema.optionalKey(Schema.Array(ProviderInstanceId)),
  includeDetectedDisabled: Schema.optionalKey(Schema.Boolean),
  includeLiveProbe: Schema.optionalKey(Schema.Boolean),
  liveProbeCwds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  windowDays: Schema.optionalKey(ProviderImportWindowDays),
});
export type ProviderImportScanInput = typeof ProviderImportScanInput.Type;

export const ProviderImportScanResult = Schema.Struct({
  sources: Schema.Array(ProviderImportSourceSummary),
  projects: Schema.Array(ProviderImportProjectCandidate),
  modelSuggestions: Schema.Array(ProviderImportModelSuggestion),
  scannedAt: IsoDateTime,
  truncated: Schema.Boolean,
});
export type ProviderImportScanResult = typeof ProviderImportScanResult.Type;

export const ProviderImportListProjectChatsInput = Schema.Struct({
  workspaceRoot: TrimmedNonEmptyString,
  instanceIds: Schema.optionalKey(Schema.Array(ProviderInstanceId)),
  windowDays: Schema.optionalKey(ProviderImportWindowDays),
  cursor: Schema.optionalKey(TrimmedNonEmptyString),
  limit: Schema.optionalKey(
    PositiveInt.check(Schema.isLessThanOrEqualTo(PROVIDER_IMPORT_LIST_CHATS_MAX_LIMIT)),
  ),
});
export type ProviderImportListProjectChatsInput = typeof ProviderImportListProjectChatsInput.Type;

export const ProviderImportChatPreview = Schema.Struct({
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  sessionId: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  model: Schema.NullOr(TrimmedNonEmptyString),
  updatedAt: IsoDateTime,
  alreadyImported: Schema.Boolean,
  resumability: ProviderImportResolvedResumability,
  worktreeBranch: Schema.NullOr(TrimmedNonEmptyString),
});
export type ProviderImportChatPreview = typeof ProviderImportChatPreview.Type;

export const ProviderImportListProjectChatsResult = Schema.Struct({
  chats: Schema.Array(ProviderImportChatPreview),
  nextCursor: Schema.NullOr(TrimmedNonEmptyString),
});
export type ProviderImportListProjectChatsResult = typeof ProviderImportListProjectChatsResult.Type;

export const ProviderImportProjectSelection = Schema.Struct({
  path: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectId: Schema.optionalKey(ProjectId),
  instanceIds: Schema.optionalKey(Schema.Array(ProviderInstanceId)),
  sessionIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type ProviderImportProjectSelection = typeof ProviderImportProjectSelection.Type;

export const ProviderImportStartInput = Schema.Struct({
  projects: Schema.Array(ProviderImportProjectSelection),
  instanceIds: Schema.optionalKey(Schema.Array(ProviderInstanceId)),
  windowDays: Schema.optionalKey(ProviderImportWindowDays),
  applyModelSuggestionIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type ProviderImportStartInput = typeof ProviderImportStartInput.Type;

export const ProviderImportStartResult = Schema.Struct({
  jobId: ProviderImportJobId,
});
export type ProviderImportStartResult = typeof ProviderImportStartResult.Type;

export const ProviderImportJobPhase = Schema.Literals([
  "running",
  "done",
  "failed",
  "cancelled",
  "undone",
]);
export type ProviderImportJobPhase = typeof ProviderImportJobPhase.Type;

export const ProviderImportJobFailureItem = Schema.Struct({
  driver: ProviderDriverKind,
  title: TrimmedNonEmptyString,
  reason: TrimmedNonEmptyString,
  retryable: Schema.Boolean,
});
export type ProviderImportJobFailureItem = typeof ProviderImportJobFailureItem.Type;

export const ProviderImportJobSnapshot = Schema.Struct({
  jobId: ProviderImportJobId,
  phase: ProviderImportJobPhase,
  instanceIds: Schema.Array(ProviderInstanceId),
  drivers: Schema.Array(ProviderDriverKind),
  totalProjects: NonNegativeInt,
  completedProjects: NonNegativeInt,
  importedProjectsCount: NonNegativeInt,
  importedChatsCount: NonNegativeInt,
  skippedAlreadyImportedCount: NonNegativeInt,
  failedChatsCount: NonNegativeInt,
  appliedStateCount: NonNegativeInt,
  percent: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  currentProjectTitle: Schema.NullOr(TrimmedNonEmptyString),
  detail: Schema.NullOr(Schema.String.check(Schema.isMaxLength(PROVIDER_IMPORT_DETAIL_MAX_LENGTH))),
  error: Schema.NullOr(Schema.String.check(Schema.isMaxLength(PROVIDER_IMPORT_ERROR_MAX_LENGTH))),
  landingProjectId: Schema.NullOr(ProjectId),
  hasMoreOlderChats: Schema.Boolean,
  canUndo: Schema.Boolean,
  failures: Schema.Array(ProviderImportJobFailureItem).check(
    Schema.isMaxLength(PROVIDER_IMPORT_MAX_FAILURES),
  ),
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  sequence: NonNegativeInt,
});
export type ProviderImportJobSnapshot = typeof ProviderImportJobSnapshot.Type;

export const ProviderImportSubscribeInput = Schema.Struct({});
export type ProviderImportSubscribeInput = typeof ProviderImportSubscribeInput.Type;

export const ProviderImportJobListEvent = Schema.Array(ProviderImportJobSnapshot);
export type ProviderImportJobListEvent = typeof ProviderImportJobListEvent.Type;

export const ProviderImportCancelInput = Schema.Struct({
  jobId: ProviderImportJobId,
});
export type ProviderImportCancelInput = typeof ProviderImportCancelInput.Type;

export const ProviderImportCancelResult = Schema.Struct({
  applied: Schema.Boolean,
});
export type ProviderImportCancelResult = typeof ProviderImportCancelResult.Type;

export const ProviderImportUndoInput = Schema.Struct({
  jobId: ProviderImportJobId,
});
export type ProviderImportUndoInput = typeof ProviderImportUndoInput.Type;

export const ProviderImportUndoResult = Schema.Struct({
  removedThreads: NonNegativeInt,
  keptActiveThreads: NonNegativeInt,
  removedProjects: NonNegativeInt,
  revertedStateCount: NonNegativeInt,
});
export type ProviderImportUndoResult = typeof ProviderImportUndoResult.Type;

export const ProviderImportErrorReason = Schema.Literals([
  "scan_failed",
  "list_chats_failed",
  "start_failed",
  "job_not_found",
  "undo_unavailable",
  "policy_denied",
  "settings_write_denied",
  "project_not_found",
  "project_changed",
]);
export type ProviderImportErrorReason = typeof ProviderImportErrorReason.Type;

export class ProviderImportOperationError extends Schema.TaggedError<ProviderImportOperationError>()(
  "ProviderImportOperationError",
  {
    reason: ProviderImportErrorReason,
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

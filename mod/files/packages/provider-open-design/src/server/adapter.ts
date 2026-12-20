import {
  buildOpenDesignArtifactUrl,
  buildOpenDesignStudioUrl,
  previewArtifact,
} from "./previewArtifact.ts";
import {
  diffProjectPreviewFiles,
  extractToolCommandInput,
  extractToolFilePath,
  isCommandToolName,
  isFileWriteToolName,
  parseOpenDesignToolResultEvent,
  parseOpenDesignToolUseEvent,
  parseOpenDesignUsageEvent,
  snapshotProjectPreviewFiles,
  stripOpenDesignInternalTags,
} from "./sseParsers.ts";
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type ChatAttachment,
  NonNegativeInt,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2PlanArtifact,
  type OrchestrationV2PlanStep,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ProviderRef,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type PlanId,
  PositiveInt,
  type ProviderInstanceId,
  type RuntimeRequestId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import { providerMessageTextWithAttachmentPaths } from "@t3tools/provider-core/server/attachmentPrompt";
import {
  ProviderAdapterDriverCreateError,
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "@t3tools/provider-core/server/adapterDriver";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { mcpToolPresentation } from "@t3tools/provider-core/server/mcpToolPresentation";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { OPEN_DESIGN_DRIVER_KIND } from "../client.ts";
import { OpenDesignSettings } from "../settings.ts";
import {
  cancelOpenDesignDaemonRun,
  computeManagedOpenDesignProjectId,
  fetchOpenDesignJson,
  type OpenDesignDaemonEndpoints,
  resolveOpenDesignDaemon,
  runOpenDesignCli,
} from "./daemon.ts";
import { findOpenDesignProjectType } from "./projectTypes.ts";
import {
  extractOpenDesignQuestionForm,
  formatQuestionFormAnswersForDaemon,
} from "./questionForm.ts";
import { parseOpenDesignSlashPrompt } from "./slashCommands.ts";
import { parseOpenDesignModelSlug, resolveAntigravityAgyLabel } from "./status.ts";

function applyAntigravityCliModelOverride(agyLabel: string): void {
  try {
    const settingsPath = NodePath.join(
      NodeOS.homedir(),
      ".gemini",
      "antigravity-cli",
      "settings.json",
    );
    let existing: Record<string, unknown> = {};
    if (NodeFS.existsSync(settingsPath)) {
      try {
        const parsed = JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        }
      } catch {
        existing = {};
      }
    }
    if (existing["model"] === agyLabel) return;
    existing["model"] = agyLabel;
    NodeFS.mkdirSync(NodePath.dirname(settingsPath), { recursive: true });
    NodeFS.writeFileSync(settingsPath, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
  } catch {
    // best-effort override; agy will fall back to its configured default
  }
}

const decodeSsePayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

function serializeToolArguments(args: Record<string, unknown>): string {
  return JSON.stringify(args);
}

function postOpenDesignChat(url: string, body: Record<string, unknown>, signal: AbortSignal) {
  // @effect-diagnostics-next-line globalFetch:off
  return fetch(new URL("/api/chat", url), {
    method: "POST",
    headers: {
      Origin: new URL(url).origin,
      "x-od-client": "desktop",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });
}

async function uploadOpenDesignImages(
  daemonUrl: string,
  images: ReadonlyArray<{ readonly path: string; readonly name: string }>,
) {
  const form = new FormData();
  for (const image of images.slice(0, 8)) {
    const blob = await NodeFS.openAsBlob(image.path);
    form.append("images", blob, image.name);
  }
  const { files } = await fetchOpenDesignJson<{
    readonly files: ReadonlyArray<{ readonly path: string }>;
  }>(daemonUrl, "/api/upload", { method: "POST", body: form });
  return files.map((file) => file.path);
}

function createTurnAbortController() {
  return new AbortController();
}

const DEFAULT_OPEN_DESIGN_SETTINGS = Schema.decodeSync(OpenDesignSettings)({});

export const OpenDesignProviderCapabilitiesV2: OrchestrationV2ProviderCapabilities = {
  runtimePolicy: { enforcement: "client-boundary" },
  sessions: {
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: true,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: true,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsNativeResume: false,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: true,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: false,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: false,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: false,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    emitsProposedPlan: false,
    supportsStructuredQuestions: true,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: false,
    acceptsDeveloperContext: false,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: false,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: true,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
};

function providerRef(
  nativeId: string,
  strength: "strong" | "weak" = "strong",
): OrchestrationV2ProviderRef {
  return {
    driver: OPEN_DESIGN_DRIVER_KIND,
    nativeId: TrimmedNonEmptyString.make(nativeId),
    strength,
  };
}

interface OpenDesignProjectSummary {
  readonly id?: string;
  readonly name?: string;
  readonly metadata?: {
    readonly baseDir?: string;
    readonly importedFrom?: string;
  };
}

interface OpenDesignProjectsResponse {
  readonly projects?: ReadonlyArray<OpenDesignProjectSummary>;
}

interface OpenDesignCreateProjectResponse {
  readonly project?: {
    readonly id?: string;
    readonly name?: string;
  };
  readonly conversationId?: string;
}

interface OpenDesignCreateConversationResponse {
  readonly conversation?: {
    readonly id?: string;
  };
}

interface OpenDesignConversationHistoryResponse {
  readonly messages?: ReadonlyArray<{
    readonly id?: string;
    readonly role?: string;
    readonly content?: string;
    readonly createdAt?: number;
  }>;
}

interface PendingOpenDesignQuestionForm {
  readonly requestId: RuntimeRequestId;
  readonly formId: string;
  readonly title: string;
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  readonly runtimeRequest: OrchestrationV2RuntimeRequest;
  readonly node: OrchestrationV2ExecutionNode;
  readonly turnItem: OrchestrationV2TurnItem;
  readonly deferred: Deferred.Deferred<Record<string, unknown> | null>;
}

function parseNativeThreadPair(nativeThreadId: string | null | undefined): {
  readonly projectId: string;
  readonly conversationId: string;
} | null {
  if (!nativeThreadId) return null;
  const sep = nativeThreadId.indexOf(":");
  if (sep <= 0 || sep >= nativeThreadId.length - 1) return null;
  return {
    projectId: nativeThreadId.slice(0, sep),
    conversationId: nativeThreadId.slice(sep + 1),
  };
}

export async function ensureOpenDesignProjectAndConversation(
  daemon: OpenDesignDaemonEndpoints,
  cwd: string,
  preferredTitle: string | undefined,
  existingNativeId: string | null | undefined,
  forceNewConversation: boolean,
  projectTypeId?: string,
): Promise<{
  readonly projectId: string;
  readonly conversationId: string;
  readonly nativeId: string;
}> {
  const normalizedCwd = await NodeFS.promises.realpath(cwd);
  const projectType = findOpenDesignProjectType(projectTypeId);
  const managedProjectId = computeManagedOpenDesignProjectId(
    normalizedCwd,
    projectType ? projectTypeId : undefined,
  );
  const parsedExisting = parseNativeThreadPair(existingNativeId);

  if (parsedExisting && !forceNewConversation) {
    return {
      projectId: parsedExisting.projectId,
      conversationId: parsedExisting.conversationId,
      nativeId: `${parsedExisting.projectId}:${parsedExisting.conversationId}`,
    };
  }

  let projectId: string | null = parsedExisting?.projectId ?? null;

  if (!projectId) {
    const listed = await fetchOpenDesignJson<OpenDesignProjectsResponse>(
      daemon.daemonUrl,
      "/api/projects",
    );
    const registeredFolderProject = (listed.projects ?? []).find(
      (project) =>
        project.id &&
        project.metadata?.baseDir &&
        NodePath.resolve(project.metadata.baseDir) === normalizedCwd,
    );
    const managedProject = (listed.projects ?? []).find(
      (project) => project.id === managedProjectId,
    );
    projectId = managedProject?.id ?? (projectType ? null : (registeredFolderProject?.id ?? null));
  }

  // The unbound list omits projects already attached to an OpenDesign workspace.
  // Resolve the native folder or the deterministic T3 project through its own detail endpoint.
  if (!projectId) {
    const isNativeFolder =
      NodePath.dirname(normalizedCwd) === NodePath.join(daemon.paths.dataDir, "projects");
    const candidateId =
      isNativeFolder && !projectType ? NodePath.basename(normalizedCwd) : managedProjectId;
    const detail = await fetchOpenDesignJson<{ project?: { id: string }; resolvedDir?: string }>(
      daemon.daemonUrl,
      `/api/projects/${encodeURIComponent(candidateId)}`,
    ).catch(() => undefined);
    if (
      detail?.project?.id === candidateId &&
      (candidateId === managedProjectId || detail.resolvedDir === normalizedCwd)
    ) {
      projectId = candidateId;
    }
  }

  if (!projectId) {
    const name = preferredTitle?.trim() || NodePath.basename(normalizedCwd) || "Workspace";
    const managedProjectPath = `/api/projects/${managedProjectId}`;
    const created = await fetchOpenDesignJson<OpenDesignCreateProjectResponse>(
      daemon.daemonUrl,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          id: managedProjectId,
          name,
          projectLocationId: "default",
          ...(projectType
            ? {
                metadata: projectType.metadata,
                automaticStrategyTaskProfile: projectType.automaticStrategyTaskProfile,
              }
            : {}),
        }),
      },
    ).catch(async (error: unknown) => {
      // A concurrent turn or lost response may have already created this project.
      try {
        const existing = await fetchOpenDesignJson<OpenDesignCreateProjectResponse>(
          daemon.daemonUrl,
          managedProjectPath,
        );
        if (existing.project?.id === managedProjectId) return existing;
      } catch {
        throw error;
      }
      throw error;
    });
    projectId = created.project?.id ?? null;
    if (!projectId) throw new Error("Open Design did not return the created project ID.");
    if (created.conversationId && !forceNewConversation) {
      return {
        projectId,
        conversationId: created.conversationId,
        nativeId: `${projectId}:${created.conversationId}`,
      };
    }
  }

  const createdConv = await fetchOpenDesignJson<OpenDesignCreateConversationResponse>(
    daemon.daemonUrl,
    `/api/projects/${encodeURIComponent(projectId)}/conversations`,
    {
      method: "POST",
      body: JSON.stringify({
        title: preferredTitle?.trim() || "T3 Code Design Session",
      }),
    },
  );
  const conversationId = createdConv.conversation?.id?.trim();
  if (!conversationId) {
    throw new Error(
      `Open Design daemon did not return a conversation ID for project ${projectId}.`,
    );
  }
  return {
    projectId,
    conversationId,
    nativeId: `${projectId}:${conversationId}`,
  };
}

export interface OpenDesignAdapterV2Options {
  readonly instanceId: ProviderInstanceId;
  readonly settings: OpenDesignSettings;
  readonly environment: NodeJS.ProcessEnv;
}

export const makeOpenDesignAdapterV2 = Effect.fn("makeOpenDesignAdapterV2")(function* (
  options: OpenDesignAdapterV2Options,
) {
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const host = yield* ProviderHost.ProviderHost;

  const protocolError = (detail: string, payload?: unknown) =>
    new ProviderAdapter.ProviderAdapterProtocolError({
      driver: OPEN_DESIGN_DRIVER_KIND,
      detail,
      ...(payload === undefined ? {} : { payload }),
    });

  return ProviderAdapter.ProviderAdapterV2.of({
    instanceId: options.instanceId,
    driver: OPEN_DESIGN_DRIVER_KIND,
    getCapabilities: Effect.fn("OpenDesignAdapter.getCapabilities")(function () {
      return Effect.succeed(OpenDesignProviderCapabilitiesV2);
    }),
    planSelectionTransition: Effect.fn("OpenDesignAdapter.planSelectionTransition")(function () {
      return Effect.succeed(turnScopedSelectionTransition());
    }),
    openSession: Effect.fn("OpenDesignAdapter.openSession")(function* (
      input: ProviderAdapter.ProviderAdapterV2OpenSessionInput,
    ) {
      const scope = yield* Effect.scope;
      const cwd = input.runtimePolicy.cwd ?? host.paths.cwd;

      const initialDaemon = yield* Effect.promise(() =>
        resolveOpenDesignDaemon(options.settings, options.environment, { autoStart: true }),
      );
      if (!initialDaemon) {
        return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
          driver: OPEN_DESIGN_DRIVER_KIND,
          providerSessionId: input.providerSessionId,
          cause: new Error(
            "T3 Code's embedded headless Open Design daemon could not be reached or started.",
          ),
        });
      }
      let daemon: OpenDesignDaemonEndpoints = initialDaemon;

      const ensureHealthyDaemon = Effect.fnUntraced(function* () {
        const refreshed = yield* Effect.promise(() =>
          resolveOpenDesignDaemon(options.settings, options.environment, { autoStart: true }),
        );
        if (refreshed) {
          daemon = refreshed;
        }
        return daemon;
      });

      const now = yield* DateTime.now;
      let sessionEntity: OrchestrationV2ProviderSession = {
        id: input.providerSessionId,
        driver: OPEN_DESIGN_DRIVER_KIND,
        providerInstanceId: options.instanceId,
        status: "ready",
        cwd: TrimmedNonEmptyString.make(cwd),
        model: TrimmedNonEmptyString.make(input.modelSelection.model),
        capabilities: OpenDesignProviderCapabilitiesV2,
        extensionStatuses: [],
        createdAt: now,
        updatedAt: now,
        lastError: null,
      };

      const events = yield* Queue.unbounded<
        ProviderAdapter.ProviderAdapterV2Event,
        ProviderAdapter.ProviderAdapterV2Error | Cause.Done
      >();

      const emit = (event: ProviderAdapter.ProviderAdapterV2Event) =>
        Queue.offer(events, event).pipe(Effect.asVoid);

      const updateProviderSession = Effect.fnUntraced(function* (
        status: OrchestrationV2ProviderSession["status"],
        lastError: string | null = sessionEntity.lastError,
      ) {
        const updatedAt = yield* DateTime.now;
        sessionEntity = {
          ...sessionEntity,
          status,
          lastError,
          updatedAt,
        };
        yield* emit({
          type: "provider_session.updated",
          driver: OPEN_DESIGN_DRIVER_KIND,
          providerSession: sessionEntity,
        });
      });

      let currentProviderThread: OrchestrationV2ProviderThread | null = null;
      type ActiveTurn = {
        readonly providerTurn: OrchestrationV2ProviderTurn;
        readonly turnInput: ProviderAdapter.ProviderAdapterV2TurnInput;
        readonly projectId: string;
        readonly conversationId: string;
        daemonRunId: string | null;
        abortController: AbortController;
        interrupted: boolean;
        nextItemOrdinal: number;
        readonly itemOrdinals: Map<string, number>;
        planId: PlanId | null;
      };
      let activeTurnState: ActiveTurn | null = null;

      const pendingQuestionForms = new Map<string, PendingOpenDesignQuestionForm>();

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (activeTurnState) {
            activeTurnState.interrupted = true;
            if (activeTurnState.daemonRunId) {
              const runIdToCancel = activeTurnState.daemonRunId;
              yield* Effect.promise(() =>
                cancelOpenDesignDaemonRun(daemon.daemonUrl, runIdToCancel),
              ).pipe(Effect.ignore);
            }
            activeTurnState.abortController.abort();
          }
          for (const pending of pendingQuestionForms.values()) {
            yield* Deferred.succeed(pending.deferred, null).pipe(Effect.ignore);
          }
          pendingQuestionForms.clear();
          yield* Queue.end(events).pipe(Effect.ignore);
        }),
      );

      const itemOrdinal = (turn: ActiveTurn, nativeItemId: string): number => {
        const existing = turn.itemOrdinals.get(nativeItemId);
        if (existing !== undefined) return existing;
        const ordinal = turn.nextItemOrdinal++;
        turn.itemOrdinals.set(nativeItemId, ordinal);
        return ordinal;
      };

      const baseItemFields = (
        turn: ActiveTurn,
        nativeItemId: string,
        startedAt: DateTime.Utc,
        updatedAt: DateTime.Utc,
      ) => ({
        id: idAllocator.derive.turnItemFromProviderItem({
          driver: OPEN_DESIGN_DRIVER_KIND,
          nativeItemId,
        }),
        threadId: turn.turnInput.threadId,
        runId: turn.turnInput.runId,
        nodeId: idAllocator.derive.nodeFromProviderItem({
          driver: OPEN_DESIGN_DRIVER_KIND,
          nativeItemId,
        }),
        providerThreadId: turn.turnInput.providerThread.id,
        providerTurnId: turn.providerTurn.id,
        nativeItemRef: providerRef(nativeItemId),
        parentItemId: null,
        ordinal: NonNegativeInt.make(itemOrdinal(turn, nativeItemId)),
        startedAt,
        updatedAt,
      });

      const emitItemNode = (
        turn: ActiveTurn,
        nativeItemId: string,
        kind: OrchestrationV2ExecutionNode["kind"],
        status: OrchestrationV2ExecutionNode["status"],
        startedAt: DateTime.Utc,
        completedAt: DateTime.Utc | null,
      ) =>
        emit({
          type: "node.updated",
          driver: OPEN_DESIGN_DRIVER_KIND,
          node: {
            id: idAllocator.derive.nodeFromProviderItem({
              driver: OPEN_DESIGN_DRIVER_KIND,
              nativeItemId,
            }),
            threadId: turn.turnInput.threadId,
            runId: turn.turnInput.runId,
            parentNodeId: turn.turnInput.rootNodeId,
            rootNodeId: turn.turnInput.rootNodeId,
            kind,
            status,
            countsForRun: false,
            providerThreadId: turn.turnInput.providerThread.id,
            providerTurnId: turn.providerTurn.id,
            nativeItemRef: providerRef(nativeItemId),
            runtimeRequestId: null,
            checkpointScopeId: null,
            startedAt,
            completedAt,
          },
        });

      const ensureOrResumeThread = Effect.fnUntraced(function* (
        threadInput: ProviderAdapter.ProviderAdapterV2EnsureThreadInput,
      ) {
        const liveDaemon = yield* ensureHealthyDaemon();
        const existing = threadInput.existingProviderThread;
        const existingNativeId = existing?.nativeThreadRef?.nativeId ?? input.initialNativeThreadId;
        const resolved = yield* Effect.promise(() =>
          ensureOpenDesignProjectAndConversation(
            liveDaemon,
            cwd,
            threadInput.title,
            existingNativeId,
            threadInput.forceNewNativeThread === true,
            getModelSelectionStringOptionValue(threadInput.modelSelection, "projectType") ??
              undefined,
          ),
        );
        const timestamp = yield* DateTime.now;
        const providerThread: OrchestrationV2ProviderThread =
          existing !== undefined && !threadInput.forceNewNativeThread
            ? {
                ...existing,
                providerSessionId: input.providerSessionId,
                nativeThreadRef: providerRef(resolved.nativeId),
                status: "idle",
                updatedAt: timestamp,
              }
            : {
                id: idAllocator.derive.providerThread({
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  nativeThreadId: resolved.nativeId,
                }),
                driver: OPEN_DESIGN_DRIVER_KIND,
                providerInstanceId: options.instanceId,
                providerSessionId: input.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: providerRef(resolved.nativeId),
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                pendingBackgroundTasks: [],
                contextUsage: null,
                nativeMetadata: null,
                goal: null,
                createdAt: timestamp,
                updatedAt: timestamp,
              };
        currentProviderThread = providerThread;
        yield* emit({
          type: "provider_thread.updated",
          driver: OPEN_DESIGN_DRIVER_KIND,
          providerThread,
        });
        return providerThread;
      });

      const resolveAttachmentContextAndRefs = Effect.fnUntraced(function* (
        text: string,
        attachments: ReadonlyArray<ChatAttachment>,
      ) {
        const enrichedText = yield* providerMessageTextWithAttachmentPaths({
          text,
          attachments,
          resolveAttachmentPath: host.resolveAttachmentPath,
          resolveExtractedTextPath: host.resolveExtractedTextPath,
        });
        const refs: Array<{
          readonly type: "image" | "file";
          readonly path: string;
          readonly name: string;
        }> = [];
        for (const attachment of attachments) {
          const resolvedPath = host.resolveAttachmentPath(attachment);
          if (!resolvedPath) continue;
          refs.push({
            type: attachment.mimeType.startsWith("image/") ? "image" : "file",
            path: resolvedPath,
            name: attachment.name,
          });
        }
        return { enrichedText, refs };
      });

      const executeOpenDesignTurn = Effect.fnUntraced(function* (turn: ActiveTurn) {
        yield* ensureHealthyDaemon();
        const { turnInput, providerTurn, projectId, conversationId } = turn;
        const parsedSlash = parseOpenDesignSlashPrompt(turnInput.message.text);
        const daemonProjectDir = yield* Effect.promise(() =>
          fetchOpenDesignJson<{ readonly resolvedDir?: string }>(
            daemon.daemonUrl,
            `/api/projects/${encodeURIComponent(projectId)}`,
          )
            .then(({ resolvedDir }) => resolvedDir)
            .catch(() => undefined),
        );
        const managedProjectDir = NodePath.join(daemon.paths.dataDir, "projects", projectId);
        const projectDir =
          daemonProjectDir ??
          (NodeFS.existsSync(managedProjectDir) ? managedProjectDir : undefined);
        const artifactRootDir = projectDir ?? managedProjectDir;

        const artifactLink = (file: string, title?: string, previewUrl?: string | null) => {
          const root = NodePath.resolve(artifactRootDir);
          const rel = NodePath.relative(root, NodePath.resolve(root, file));
          const resolvedPreviewUrl =
            artifactRootDir === managedProjectDir &&
            rel &&
            !rel.startsWith(`..${NodePath.sep}`) &&
            rel !== ".."
              ? buildOpenDesignArtifactUrl(projectId, rel)
              : previewUrl;
          return previewArtifact(artifactRootDir, daemon.daemonUrl, projectId, file, title, {
            ...(resolvedPreviewUrl ? { previewUrl: resolvedPreviewUrl } : {}),
            webUrl: daemon.webUrl,
            conversationId,
          });
        };

        const emitAssistantMessage = Effect.fnUntraced(function* (
          nativeItemId: string,
          text: string,
          streaming: boolean,
          startedAt: DateTime.Utc,
        ) {
          const emittedAt = yield* DateTime.now;
          const base = baseItemFields(turn, nativeItemId, startedAt, emittedAt);
          const messageId = idAllocator.derive.messageFromProviderItem({
            driver: OPEN_DESIGN_DRIVER_KIND,
            nativeItemId,
          });
          yield* emitItemNode(
            turn,
            nativeItemId,
            "assistant_message",
            streaming ? "running" : "completed",
            startedAt,
            streaming ? null : emittedAt,
          );
          yield* emit({
            type: "turn_item.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            turnItem: {
              ...base,
              status: streaming ? "running" : "completed",
              title: null,
              completedAt: streaming ? null : emittedAt,
              type: "assistant_message",
              messageId,
              text,
              streaming,
            },
          });
          yield* emit({
            type: "message.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            message: {
              id: messageId,
              threadId: turnInput.threadId,
              runId: turnInput.runId,
              nodeId: idAllocator.derive.nodeFromProviderItem({
                driver: OPEN_DESIGN_DRIVER_KIND,
                nativeItemId,
              }),
              role: "assistant",
              text,
              attachments: [],
              streaming,
              createdBy: "agent",
              creationSource: "provider",
              createdAt: startedAt,
              updatedAt: emittedAt,
            },
          });
        });

        const emitReasoningItem = Effect.fnUntraced(function* (
          nativeItemId: string,
          text: string,
          streaming: boolean,
          startedAt: DateTime.Utc,
        ) {
          const emittedAt = yield* DateTime.now;
          const base = baseItemFields(turn, nativeItemId, startedAt, emittedAt);
          yield* emitItemNode(
            turn,
            nativeItemId,
            "reasoning",
            streaming ? "running" : "completed",
            startedAt,
            streaming ? null : emittedAt,
          );
          yield* emit({
            type: "turn_item.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            turnItem: {
              ...base,
              status: streaming ? "running" : "completed",
              title: null,
              completedAt: streaming ? null : emittedAt,
              type: "reasoning",
              text,
              streaming,
            },
          });
        });

        const finalizeActiveTurn = Effect.fnUntraced(function* (
          status: "completed" | "interrupted" | "failed",
          failure: OrchestrationV2ProviderFailure | null,
          tokenUsage?: OrchestrationV2ProviderTurn["tokenUsage"],
          reportedModel?: string,
        ) {
          if (activeTurnState === turn) {
            activeTurnState = null;
          }
          const completedAt = yield* DateTime.now;
          for (const pending of pendingQuestionForms.values()) {
            yield* Deferred.succeed(pending.deferred, null).pipe(Effect.ignore);
          }
          pendingQuestionForms.clear();

          yield* emit({
            type: "provider_turn.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            threadId: turnInput.threadId,
            providerTurn: {
              ...providerTurn,
              status,
              completedAt,
              ...(tokenUsage ? { tokenUsage } : {}),
              ...(reportedModel ? { model: TrimmedNonEmptyString.make(reportedModel) } : {}),
            },
          });

          if (currentProviderThread) {
            currentProviderThread = {
              ...currentProviderThread,
              status: "idle",
              updatedAt: completedAt,
            };
            yield* emit({
              type: "provider_thread.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerThread: currentProviderThread,
            });
          }

          yield* updateProviderSession(
            status === "failed" ? "error" : "ready",
            failure?.message ?? null,
          );

          if (status === "failed" && failure !== null) {
            const failureItemId = `terminal-failure:${providerTurn.id}`;
            yield* emit({
              type: "turn_item.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              turnItem: {
                ...baseItemFields(turn, failureItemId, completedAt, completedAt),
                status: "failed",
                title: null,
                completedAt,
                type: "error",
                failure,
              },
            });
            yield* emit({
              type: "turn.terminal",
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId: providerTurn.id,
              runOrdinal: PositiveInt.make(turnInput.runOrdinal),
              failureItemOrdinal: PositiveInt.make(itemOrdinal(turn, failureItemId)),
              status: "failed",
              failure,
              threadDisposition: "reusable",
            });
          } else {
            yield* emit({
              type: "turn.terminal",
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId: providerTurn.id,
              runOrdinal: PositiveInt.make(turnInput.runOrdinal),
              status: status === "interrupted" ? "interrupted" : "completed",
              failure: null,
              threadDisposition: "reusable",
            });
          }
        });

        if (parsedSlash.kind.type === "create_design_system") {
          const { title, body } = parsedSlash.kind;
          if (!title) {
            const failure = makeProviderFailure({
              message: "Enter a design system title after /create-design-system.",
              class: "provider_error",
            });
            yield* finalizeActiveTurn("failed", failure);
            return;
          }
          const created = yield* Effect.promise(() =>
            fetchOpenDesignJson<{
              readonly designSystem: { readonly id: string; readonly title: string };
            }>(daemon.daemonUrl, "/api/design-systems", {
              method: "POST",
              body: serializeToolArguments({ title, ...(body ? { body } : {}) }),
            }),
          );
          const startedAt = yield* DateTime.now;
          const { id, title: createdTitle } = created.designSystem;
          yield* emitAssistantMessage(
            `${providerTurn.id}:design-system`,
            `Created **${createdTitle}**. Use \`/design-system ${id} <brief>\` to apply it, or refresh Open Design under Providers to select it from the design system picker.`,
            false,
            startedAt,
          );
          yield* finalizeActiveTurn("completed", null);
          return;
        }

        // 1. Handle `/studio` status & artifact inspection command
        if (parsedSlash.kind.type === "studio_info") {
          const startedAt = yield* DateTime.now;
          const projectPath = `/api/projects/${encodeURIComponent(projectId)}`;
          const [projectRes, filesRes] = yield* Effect.promise(() =>
            Promise.all([
              fetchOpenDesignJson<{ readonly project?: { readonly name?: string } }>(
                daemon.daemonUrl,
                projectPath,
              ).catch(() => ({ project: undefined })),
              fetchOpenDesignJson<{ readonly files?: ReadonlyArray<{ readonly name: string }> }>(
                daemon.daemonUrl,
                `${projectPath}/files`,
              ).catch(() => ({ files: [] })),
            ]),
          );
          const daemonArtifactFiles = (filesRes.files ?? [])
            .filter(({ name }) =>
              /\.(html?|pdf|pptx?|png|jpe?g|gif|svg|webp|avif|mp4|webm|mov|zip)$/i.test(name),
            )
            .map(({ name }) => name);
          const artifactFiles = (
            daemonArtifactFiles.length > 0
              ? daemonArtifactFiles
              : [...snapshotProjectPreviewFiles(artifactRootDir).keys()]
          ).slice(0, 20);
          const studioUrl = buildOpenDesignStudioUrl(daemon.webUrl, projectId, conversationId);
          const lines: Array<string> = [
            `### Open Design Studio`,
            `- **Studio Project**: \`${projectRes.project?.name ?? projectId}\` (\`${projectId}\`)`,
            `- **Conversation ID**: \`${conversationId}\``,
            `- **Workspace Folder**: \`${projectDir ?? cwd}\``,
            ...(studioUrl ? [`- **Open Design project**: [Open project](${studioUrl})`] : []),
            `- **Daemon Endpoint**: \`${daemon.daemonUrl}\` (v${daemon.version ?? "0.27.2"})`,
          ];
          if (artifactFiles.length > 0) {
            lines.push(
              "",
              "#### Project Artifacts",
              ...artifactFiles.flatMap((name) => artifactLink(name) ?? []),
            );
          }
          const msgItemId = `${providerTurn.id}:studio-info`;
          yield* emitAssistantMessage(msgItemId, lines.join("\n"), false, startedAt);
          yield* finalizeActiveTurn("completed", null);
          return;
        }

        // 2. Handle direct `od` CLI slash commands (`/lint`, `/export`, `/media`, `/directions`, `/research`)
        if (parsedSlash.kind.type === "cli") {
          const { commandLabel, cliArgs } = parsedSlash.kind;
          const cmdStartedAt = yield* DateTime.now;
          const cmdItemId = `${providerTurn.id}:cli:0`;
          const base = baseItemFields(turn, cmdItemId, cmdStartedAt, cmdStartedAt);
          yield* emitItemNode(turn, cmdItemId, "tool_call", "running", cmdStartedAt, null);
          yield* emit({
            type: "turn_item.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            turnItem: {
              ...base,
              status: "running",
              title: commandLabel,
              completedAt: null,
              type: "command_execution",
              input: commandLabel,
            },
          });

          const cliResult = yield* Effect.promise(() =>
            runOpenDesignCli(daemon.paths, daemon.daemonUrl, cliArgs, {
              cwd: projectDir ?? cwd,
              projectId,
              env: options.environment,
              timeoutMs: 90_000,
            }),
          );
          const cmdCompletedAt = yield* DateTime.now;
          const combinedOutput = [cliResult.stdout.trim(), cliResult.stderr.trim()]
            .filter(Boolean)
            .join("\n");
          const cmdStatus = cliResult.exitCode === 0 ? "completed" : "failed";

          yield* emitItemNode(
            turn,
            cmdItemId,
            "tool_call",
            cmdStatus,
            cmdStartedAt,
            cmdCompletedAt,
          );
          yield* emit({
            type: "turn_item.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            turnItem: {
              ...baseItemFields(turn, cmdItemId, cmdStartedAt, cmdCompletedAt),
              status: cmdStatus,
              title: commandLabel,
              completedAt: cmdCompletedAt,
              type: "command_execution",
              input: commandLabel,
              ...(combinedOutput ? { output: combinedOutput } : {}),
              exitCode: cliResult.exitCode,
            },
          });

          const replyStartedAt = yield* DateTime.now;
          const replyText =
            cliResult.exitCode === 0
              ? `Ran \`${commandLabel}\` in Open Design:\n\n\`\`\`\n${combinedOutput || "(completed with no output)"}\n\`\`\``
              : `\`${commandLabel}\` exited with code ${cliResult.exitCode}:\n\n\`\`\`\n${combinedOutput || "(no error output)"}\n\`\`\``;
          yield* emitAssistantMessage(
            `${providerTurn.id}:cli-reply`,
            replyText,
            false,
            replyStartedAt,
          );
          yield* finalizeActiveTurn("completed", null);
          return;
        }

        // 3. Handle full Open Design daemon `/api/chat` SSE run (including interactive `<question-form>` Discovery Brief loop)
        const { agentId, modelId } = parseOpenDesignModelSlug(turnInput.modelSelection.model);
        const optionSessionMode = getModelSelectionStringOptionValue(
          turnInput.modelSelection,
          "sessionMode",
        );
        const optionDesignSystem = getModelSelectionStringOptionValue(
          turnInput.modelSelection,
          "designSystem",
        );
        const optionSkill = getModelSelectionStringOptionValue(turnInput.modelSelection, "skill");
        const optionEffort = getModelSelectionStringOptionValue(
          turnInput.modelSelection,
          "reasoningEffort",
        );

        const resolvedSessionMode: "design" | "chat" | "plan" =
          parsedSlash.kind.sessionModeOverride ??
          (turnInput.runtimePolicy.interactionMode === "plan"
            ? "plan"
            : optionSessionMode === "design" ||
                optionSessionMode === "chat" ||
                optionSessionMode === "plan"
              ? optionSessionMode
              : (options.settings.defaultSessionMode ?? "design"));

        const resolvedDesignSystem =
          parsedSlash.kind.designSystemOverride ??
          (optionDesignSystem && optionDesignSystem !== "default"
            ? optionDesignSystem
            : options.settings.defaultDesignSystem?.trim() || undefined);

        const resolvedSkillId =
          parsedSlash.kind.skillIdOverride ??
          (optionSkill && optionSkill !== "auto" ? optionSkill : undefined);

        const { enrichedText, refs } = yield* resolveAttachmentContextAndRefs(
          parsedSlash.kind.prompt,
          turnInput.message.attachments,
        );

        let promptToSend = enrichedText;
        let roundIndex = 0;
        let latestTokenUsage: OrchestrationV2ProviderTurn["tokenUsage"] | undefined;
        let latestNextStepSuggestion: string | undefined;
        const touchedArtifacts = new Map<
          string,
          { readonly name: string; readonly title?: string }
        >();
        const beforeProjectFiles = snapshotProjectPreviewFiles(artifactRootDir);

        while (!turn.interrupted && roundIndex < 4) {
          const roundIdx = roundIndex++;
          const assistantItemId = `${providerTurn.id}:assistant:${roundIdx}`;
          const reasoningItemId = `${providerTurn.id}:reasoning:${roundIdx}`;
          const assistantStartedAt = yield* DateTime.now;
          let reasoningStartedAt: DateTime.Utc | null = null;
          let assistantText = "";
          let reasoningText = "";
          let assistantPublished = false;
          let reasoningStreaming = false;
          let lastAssistantPublishMs = 0;
          let lastReasoningPublishMs = 0;
          let daemonFailureMessage: string | null = null;

          const activeTools = new Map<
            string,
            {
              readonly toolId: string;
              readonly toolName: string;
              readonly startedAt: DateTime.Utc;
              readonly args: Record<string, unknown>;
              completed: boolean;
            }
          >();

          const images = roundIdx === 0 ? refs.filter((ref) => ref.type === "image") : [];
          const imagePaths =
            images.length > 0
              ? yield* Effect.promise(() => uploadOpenDesignImages(daemon.daemonUrl, images))
              : [];
          let daemonModelArg = modelId;
          if (agentId === "antigravity") {
            const agyLabel = resolveAntigravityAgyLabel(modelId, optionEffort);
            applyAntigravityCliModelOverride(agyLabel);
            // Send "default" so Open Design does not reject non-fallback Antigravity labels via
            // sanitizeCustomModel or overwrite ~/.gemini/antigravity-cli/settings.json.
            daemonModelArg = "default";
          }
          const chatBody: Record<string, unknown> = {
            projectId,
            conversationId,
            agentId,
            message: promptToSend,
            sessionMode: resolvedSessionMode,
            model: daemonModelArg,
            ...(agentId !== "antigravity" && optionEffort && optionEffort !== "default"
              ? { reasoning: optionEffort }
              : {}),
            ...(resolvedDesignSystem ? { designSystemId: resolvedDesignSystem } : {}),
            ...(resolvedSkillId ? { skillId: resolvedSkillId } : {}),
            ...(parsedSlash.kind.extraSkillIds?.length
              ? { skillIds: parsedSlash.kind.extraSkillIds }
              : {}),
            ...(imagePaths.length ? { imagePaths } : {}),
          };

          const response = yield* Effect.promise(() =>
            postOpenDesignChat(daemon.daemonUrl, chatBody, turn.abortController.signal).catch(
              (err: unknown) => {
                if (turn.interrupted) return null;
                throw err;
              },
            ),
          );

          if (turn.interrupted || response === null) {
            yield* finalizeActiveTurn(
              "interrupted",
              null,
              latestTokenUsage,
              `${agentId}:${modelId}`,
            );
            return;
          }

          if (!response.ok || !response.body) {
            const errText = yield* Effect.promise(() => response.text().catch(() => ""));
            const failure = makeProviderFailure({
              message: `Open Design daemon /api/chat failed (${response.status}): ${errText || response.statusText}`,
              class: "provider_error",
            });
            yield* finalizeActiveTurn("failed", failure, latestTokenUsage, `${agentId}:${modelId}`);
            return;
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let sseBuffer = "";
          let sseEvent = "";
          let sawTerminalEvent = false;

          const handleSsePayload = Effect.fnUntraced(function* (
            eventType: string,
            payload: Record<string, unknown>,
          ) {
            if (eventType === "end") {
              sawTerminalEvent = true;
              if (payload["status"] === "failed") {
                daemonFailureMessage ??=
                  typeof payload["failureDetail"] === "string"
                    ? payload["failureDetail"]
                    : "Open Design reported a failed run.";
              }
              if (payload["status"] === "cancelled" || payload["status"] === "canceled") {
                turn.interrupted = true;
              }
              return;
            }

            if (eventType === "start") {
              if (typeof payload["runId"] === "string") {
                turn.daemonRunId = payload["runId"];
              }
              return;
            }

            if (eventType === "error") {
              if (typeof payload["message"] === "string" && payload["message"].trim()) {
                daemonFailureMessage = payload["message"].trim();
              }
              return;
            }

            const stdout = payload["chunk"] ?? payload["data"];
            if (eventType === "stdout" && typeof stdout === "string") {
              assistantText += stdout;
              const nowMs = yield* Clock.currentTimeMillis;
              if (!assistantPublished || nowMs - lastAssistantPublishMs >= 60) {
                const { cleanedText } = extractOpenDesignQuestionForm(
                  stripOpenDesignInternalTags(assistantText),
                );
                if (cleanedText.length > 0) {
                  assistantPublished = true;
                  lastAssistantPublishMs = nowMs;
                  yield* emitAssistantMessage(
                    assistantItemId,
                    cleanedText,
                    true,
                    assistantStartedAt,
                  );
                }
              }
              return;
            }

            if (eventType !== "agent") return;
            const agentEvent =
              typeof payload["event"] === "object" && payload["event"] !== null
                ? (payload["event"] as Record<string, unknown>)
                : payload;
            const subType = typeof agentEvent["type"] === "string" ? agentEvent["type"] : "";

            switch (subType) {
              case "thinking_delta": {
                const rawDelta = agentEvent["delta"] ?? agentEvent["text"];
                const delta = typeof rawDelta === "string" ? rawDelta : "";
                if (!delta) return;
                if (reasoningStartedAt === null) {
                  reasoningStartedAt = yield* DateTime.now;
                }
                reasoningText += delta;
                const nowMs = yield* Clock.currentTimeMillis;
                if (!reasoningStreaming || nowMs - lastReasoningPublishMs >= 60) {
                  reasoningStreaming = true;
                  lastReasoningPublishMs = nowMs;
                  yield* emitReasoningItem(
                    reasoningItemId,
                    reasoningText,
                    true,
                    reasoningStartedAt,
                  );
                }
                return;
              }
              case "text_delta": {
                const rawDelta = agentEvent["delta"] ?? agentEvent["text"];
                const delta = typeof rawDelta === "string" ? rawDelta : "";
                if (!delta) return;
                if (reasoningStreaming && reasoningStartedAt !== null) {
                  reasoningStreaming = false;
                  yield* emitReasoningItem(
                    reasoningItemId,
                    reasoningText,
                    false,
                    reasoningStartedAt,
                  );
                }
                assistantText += delta;
                const nowMs = yield* Clock.currentTimeMillis;
                if (!assistantPublished || nowMs - lastAssistantPublishMs >= 60) {
                  const { cleanedText } = extractOpenDesignQuestionForm(
                    stripOpenDesignInternalTags(assistantText),
                  );
                  if (cleanedText.length > 0) {
                    assistantPublished = true;
                    lastAssistantPublishMs = nowMs;
                    yield* emitAssistantMessage(
                      assistantItemId,
                      cleanedText,
                      true,
                      assistantStartedAt,
                    );
                  }
                }
                return;
              }
              case "tool_use":
              case "tool_in_flight": {
                const { rawToolId, toolName, args } = parseOpenDesignToolUseEvent(
                  agentEvent,
                  `tool-${roundIdx}-${activeTools.size + 1}`,
                );
                const nativeItemId = `${providerTurn.id}:tool:${roundIdx}:${rawToolId}`;
                const existing = activeTools.get(rawToolId);
                const startedAt = existing?.startedAt ?? (yield* DateTime.now);
                activeTools.set(rawToolId, {
                  toolId: nativeItemId,
                  toolName,
                  startedAt,
                  args,
                  completed: existing?.completed ?? false,
                });

                // Emit TodoWrite as T3 native todo_list + plan.updated
                if (toolName === "TodoWrite" && Array.isArray(args["todos"])) {
                  if (turn.planId === null) {
                    turn.planId = yield* idAllocator.allocate.plan({
                      threadId: turnInput.threadId,
                      runId: turnInput.runId,
                      driver: OPEN_DESIGN_DRIVER_KIND,
                    });
                  }
                  const steps: Array<OrchestrationV2PlanStep> = [];
                  for (const [idx, rawTodo] of (
                    args["todos"] as ReadonlyArray<unknown>
                  ).entries()) {
                    if (typeof rawTodo !== "object" || rawTodo === null) continue;
                    const tObj = rawTodo as Record<string, unknown>;
                    const content =
                      (typeof tObj["content"] === "string" && tObj["content"].trim()) ||
                      (typeof tObj["text"] === "string" && tObj["text"].trim()) ||
                      `Step ${idx + 1}`;
                    const rawStatus =
                      typeof tObj["status"] === "string" ? tObj["status"] : "pending";
                    const stepStatus: OrchestrationV2PlanStep["status"] =
                      rawStatus === "completed"
                        ? "completed"
                        : rawStatus === "in_progress" || rawStatus === "running"
                          ? "running"
                          : "pending";
                    steps.push({
                      id: TrimmedNonEmptyString.make(
                        (typeof tObj["id"] === "string" && tObj["id"].trim()) || `step_${idx + 1}`,
                      ),
                      text: TrimmedNonEmptyString.make(content),
                      status: stepStatus,
                    });
                  }
                  if (steps.length > 0) {
                    const emittedAt = yield* DateTime.now;
                    const allDone = steps.every((s) => s.status === "completed");
                    const planArtifact: OrchestrationV2PlanArtifact = {
                      id: turn.planId,
                      threadId: turnInput.threadId,
                      runId: turnInput.runId,
                      nodeId: turnInput.rootNodeId,
                      status: allDone ? "completed" : "active",
                      kind: "todo_list",
                      steps,
                      detailInTurnItem: true,
                    };
                    yield* emit({
                      type: "plan.updated",
                      driver: OPEN_DESIGN_DRIVER_KIND,
                      plan: planArtifact,
                    });
                    yield* emitItemNode(
                      turn,
                      nativeItemId,
                      "todo_list",
                      allDone ? "completed" : "running",
                      startedAt,
                      allDone ? emittedAt : null,
                    );
                    yield* emit({
                      type: "turn_item.updated",
                      driver: OPEN_DESIGN_DRIVER_KIND,
                      turnItem: {
                        ...baseItemFields(turn, nativeItemId, startedAt, emittedAt),
                        status: allDone ? "completed" : "running",
                        title: "Design Plan",
                        completedAt: allDone ? emittedAt : null,
                        type: "todo_list",
                        planId: turn.planId,
                        steps,
                      },
                    });
                    return;
                  }
                }

                const emittedAt = yield* DateTime.now;
                const base = baseItemFields(turn, nativeItemId, startedAt, emittedAt);
                yield* emitItemNode(turn, nativeItemId, "tool_call", "running", startedAt, null);

                if (isCommandToolName(toolName)) {
                  const cmdInput = extractToolCommandInput(args) ?? serializeToolArguments(args);
                  yield* emit({
                    type: "turn_item.updated",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    turnItem: {
                      ...base,
                      status: "running",
                      title:
                        typeof args["description"] === "string" && args["description"].trim()
                          ? args["description"].trim()
                          : toolName,
                      completedAt: null,
                      type: "command_execution",
                      input: cmdInput,
                    },
                  });
                  return;
                }

                const filePath = extractToolFilePath(args);

                if (isFileWriteToolName(toolName) && filePath) {
                  yield* emit({
                    type: "turn_item.updated",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    turnItem: {
                      ...base,
                      status: "running",
                      title: `${toolName} ${NodePath.basename(filePath)}`,
                      completedAt: null,
                      type: "file_change",
                      fileName: TrimmedNonEmptyString.make(filePath),
                      ...(typeof args["content"] === "string" ? { newStr: args["content"] } : {}),
                    },
                  });
                  return;
                }

                const viewedImagePath =
                  filePath && isWorkspaceImagePreviewPath(filePath) ? filePath : undefined;

                yield* emit({
                  type: "turn_item.updated",
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  turnItem: {
                    ...base,
                    status: "running",
                    title: toolName,
                    completedAt: null,
                    type: "dynamic_tool",
                    ...mcpToolPresentation({ toolName }),
                    toolName: TrimmedNonEmptyString.make(toolName),
                    input: args,
                    ...(viewedImagePath
                      ? { viewedImagePath: TrimmedNonEmptyString.make(viewedImagePath) }
                      : {}),
                  },
                });
                return;
              }
              case "tool_result": {
                const { rawToolId, isError, output } = parseOpenDesignToolResultEvent(agentEvent);
                const tracked = activeTools.get(rawToolId);
                if (!tracked) return;
                tracked.completed = true;
                const emittedAt = yield* DateTime.now;
                const status = isError ? "failed" : "completed";
                const base = baseItemFields(turn, tracked.toolId, tracked.startedAt, emittedAt);

                if (tracked.toolName === "TodoWrite") return;

                yield* emitItemNode(
                  turn,
                  tracked.toolId,
                  "tool_call",
                  status,
                  tracked.startedAt,
                  emittedAt,
                );

                if (isCommandToolName(tracked.toolName)) {
                  const cmdInput =
                    extractToolCommandInput(tracked.args) ?? serializeToolArguments(tracked.args);
                  yield* emit({
                    type: "turn_item.updated",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    turnItem: {
                      ...base,
                      status,
                      title:
                        typeof tracked.args["description"] === "string" &&
                        tracked.args["description"].trim()
                          ? tracked.args["description"].trim()
                          : tracked.toolName,
                      completedAt: emittedAt,
                      type: "command_execution",
                      input: cmdInput,
                      ...(output ? { output } : {}),
                      exitCode: isError ? 1 : 0,
                    },
                  });
                  return;
                }

                const filePath = extractToolFilePath(tracked.args);

                if (isFileWriteToolName(tracked.toolName) && filePath) {
                  if (
                    /\.(?:html?|svg|png|jpe?g|webp|gif|pdf|pptx?|mp4|webm)$/i.test(filePath) &&
                    !filePath.startsWith(".")
                  ) {
                    touchedArtifacts.set(filePath, { name: filePath });
                  }
                  yield* emit({
                    type: "turn_item.updated",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    turnItem: {
                      ...base,
                      status,
                      title: `${tracked.toolName} ${NodePath.basename(filePath)}`,
                      completedAt: emittedAt,
                      type: "file_change",
                      fileName: TrimmedNonEmptyString.make(filePath),
                      ...(typeof tracked.args["content"] === "string"
                        ? { newStr: tracked.args["content"] }
                        : {}),
                    },
                  });
                  return;
                }

                yield* emit({
                  type: "turn_item.updated",
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  turnItem: {
                    ...base,
                    status,
                    title: tracked.toolName,
                    completedAt: emittedAt,
                    type: "dynamic_tool",
                    ...mcpToolPresentation({ toolName: tracked.toolName }),
                    toolName: TrimmedNonEmptyString.make(tracked.toolName),
                    input: tracked.args,
                    ...(output ? { output } : {}),
                  },
                });
                return;
              }
              case "artifact":
              case "artifact_focus": {
                if (subType === "artifact_focus") {
                  const paths = [
                    agentEvent["open"],
                    ...(Array.isArray(agentEvent["show"]) ? agentEvent["show"] : []),
                  ];
                  for (const path of paths) {
                    if (typeof path === "string" && path.trim())
                      touchedArtifacts.set(path, { name: path });
                  }
                }
                const artifactPath = agentEvent["name"] ?? agentEvent["file"] ?? agentEvent["path"];
                const name =
                  typeof artifactPath === "string" && artifactPath.trim()
                    ? artifactPath.trim()
                    : undefined;
                if (name) {
                  const title =
                    typeof agentEvent["title"] === "string" && agentEvent["title"].trim()
                      ? agentEvent["title"].trim()
                      : undefined;
                  touchedArtifacts.set(name, { name, ...(title ? { title } : {}) });
                }
                return;
              }
              case "usage": {
                const parsedUsage = parseOpenDesignUsageEvent(agentEvent);
                if (parsedUsage) {
                  const usedTokens = parsedUsage.inputTokens + parsedUsage.outputTokens;
                  const updatedAt = yield* DateTime.now;
                  latestTokenUsage = {
                    usedTokens: NonNegativeInt.make(usedTokens),
                    inputTokens: NonNegativeInt.make(parsedUsage.inputTokens),
                    outputTokens: NonNegativeInt.make(parsedUsage.outputTokens),
                    ...(parsedUsage.cacheReadTokens !== undefined
                      ? { cachedInputTokens: NonNegativeInt.make(parsedUsage.cacheReadTokens) }
                      : {}),
                    updatedAt: DateTime.formatIso(updatedAt),
                  };
                  yield* emit({
                    type: "provider_turn.updated",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    threadId: turnInput.threadId,
                    providerTurn: {
                      ...providerTurn,
                      tokenUsage: latestTokenUsage,
                    },
                  });
                }
                return;
              }
              case "next_steps": {
                const items = Array.isArray(agentEvent["items"]) ? agentEvent["items"] : [];
                const firstItem = items[0] as Record<string, unknown> | undefined;
                const promptText =
                  (typeof firstItem?.["prompt"] === "string" && firstItem["prompt"].trim()) ||
                  (typeof firstItem?.["label"] === "string" && firstItem["label"].trim()) ||
                  undefined;
                if (promptText) {
                  latestNextStepSuggestion = promptText;
                }
                return;
              }
              default:
                return;
            }
          });

          while (!turn.interrupted) {
            const chunk = yield* Effect.promise(() =>
              reader.read().catch(() => ({ done: true as const, value: undefined })),
            );
            if (chunk.done || !chunk.value) break;
            sseBuffer += decoder.decode(chunk.value, { stream: true });
            let newlineIdx = sseBuffer.indexOf("\n");
            while (newlineIdx !== -1) {
              const rawLine = sseBuffer.slice(0, newlineIdx).trim();
              sseBuffer = sseBuffer.slice(newlineIdx + 1);
              newlineIdx = sseBuffer.indexOf("\n");
              if (rawLine.startsWith("event:")) {
                sseEvent = rawLine.slice(6).trim();
                continue;
              }
              if (!rawLine) sseEvent = "";
              if (!rawLine.startsWith("data:")) continue;
              const jsonStr = rawLine.slice(5).trim();
              if (!jsonStr) continue;
              const payload = decodeSsePayload(jsonStr);
              if (payload._tag === "Some") {
                yield* handleSsePayload(
                  sseEvent || String(payload.value["type"] ?? ""),
                  payload.value,
                );
                if (sawTerminalEvent) break;
              }
            }
            if (sawTerminalEvent) break;
          }

          if (reasoningStreaming && reasoningStartedAt !== null) {
            yield* emitReasoningItem(reasoningItemId, reasoningText, false, reasoningStartedAt);
          }

          const flushUnclosedTools = Effect.fnUntraced(function* (
            terminalStatus: "completed" | "interrupted" | "failed",
          ) {
            const emittedAt = yield* DateTime.now;
            for (const tracked of activeTools.values()) {
              if (tracked.completed || tracked.toolName === "TodoWrite") continue;
              tracked.completed = true;
              const base = baseItemFields(turn, tracked.toolId, tracked.startedAt, emittedAt);
              yield* emitItemNode(
                turn,
                tracked.toolId,
                "tool_call",
                terminalStatus,
                tracked.startedAt,
                emittedAt,
              );
              if (isCommandToolName(tracked.toolName)) {
                const cmdInput =
                  extractToolCommandInput(tracked.args) ?? serializeToolArguments(tracked.args);
                yield* emit({
                  type: "turn_item.updated",
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  turnItem: {
                    ...base,
                    status: terminalStatus,
                    title:
                      typeof tracked.args["description"] === "string" &&
                      tracked.args["description"].trim()
                        ? tracked.args["description"].trim()
                        : tracked.toolName,
                    completedAt: emittedAt,
                    type: "command_execution",
                    input: cmdInput,
                    exitCode: terminalStatus === "completed" ? 0 : 1,
                  },
                });
                continue;
              }
              const filePath = extractToolFilePath(tracked.args);
              if (isFileWriteToolName(tracked.toolName) && filePath) {
                yield* emit({
                  type: "turn_item.updated",
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  turnItem: {
                    ...base,
                    status: terminalStatus,
                    title: `${tracked.toolName} ${NodePath.basename(filePath)}`,
                    completedAt: emittedAt,
                    type: "file_change",
                    fileName: TrimmedNonEmptyString.make(filePath),
                    ...(typeof tracked.args["content"] === "string"
                      ? { newStr: tracked.args["content"] }
                      : {}),
                  },
                });
                continue;
              }
              yield* emit({
                type: "turn_item.updated",
                driver: OPEN_DESIGN_DRIVER_KIND,
                turnItem: {
                  ...base,
                  status: terminalStatus,
                  title: tracked.toolName,
                  completedAt: emittedAt,
                  type: "dynamic_tool",
                  ...mcpToolPresentation({ toolName: tracked.toolName }),
                  toolName: TrimmedNonEmptyString.make(tracked.toolName),
                  input: tracked.args,
                },
              });
            }
          });

          const sanitizedAssistantText = stripOpenDesignInternalTags(assistantText);

          if (turn.interrupted) {
            yield* flushUnclosedTools("interrupted");
            if (sanitizedAssistantText.trim().length > 0) {
              const { cleanedText } = extractOpenDesignQuestionForm(sanitizedAssistantText);
              if (cleanedText.length > 0) {
                yield* emitAssistantMessage(
                  assistantItemId,
                  cleanedText,
                  false,
                  assistantStartedAt,
                );
              }
            }
            yield* finalizeActiveTurn(
              "interrupted",
              null,
              latestTokenUsage,
              `${agentId}:${modelId}`,
            );
            return;
          }

          if (daemonFailureMessage || !sawTerminalEvent) {
            yield* flushUnclosedTools("failed");
            if (sanitizedAssistantText.trim()) {
              yield* emitAssistantMessage(
                assistantItemId,
                sanitizedAssistantText.trim(),
                false,
                assistantStartedAt,
              );
            }
            const failure = makeProviderFailure({
              message:
                daemonFailureMessage || "Open Design disconnected before reporting the run result.",
              class: "provider_error",
            });
            yield* finalizeActiveTurn("failed", failure, latestTokenUsage, `${agentId}:${modelId}`);
            return;
          }

          yield* flushUnclosedTools("completed");
          const { cleanedText, form } = extractOpenDesignQuestionForm(sanitizedAssistantText);

          // If Open Design emitted an interactive Discovery Brief `<question-form>`, bridge it to T3 Code's user_input_request UI!
          if (form !== null) {
            if (cleanedText.length > 0) {
              yield* emitAssistantMessage(assistantItemId, cleanedText, false, assistantStartedAt);
            }
            const createdAt = yield* DateTime.now;
            const nativeRequestId = `${providerTurn.id}:qform:${roundIdx}:${form.formId}`;
            const requestId = yield* idAllocator.allocate.runtimeRequest({
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerTurnId: providerTurn.id,
              nativeRequestId,
            });
            const nodeId = idAllocator.derive.approvalNode({ requestId });
            const runtimeRequest: OrchestrationV2RuntimeRequest = {
              id: requestId,
              nodeId,
              providerTurnId: providerTurn.id,
              nativeRequestRef: providerRef(nativeRequestId),
              kind: "user_input",
              status: "pending",
              responseCapability: {
                type: "live",
                providerSessionId: input.providerSessionId,
              },
              createdAt,
              resolvedAt: null,
            };
            const node: OrchestrationV2ExecutionNode = {
              id: nodeId,
              threadId: turnInput.threadId,
              runId: turnInput.runId,
              parentNodeId: turnInput.rootNodeId,
              rootNodeId: turnInput.rootNodeId,
              kind: "user_input_request",
              status: "waiting",
              countsForRun: false,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId: providerTurn.id,
              nativeItemRef: providerRef(nativeRequestId),
              runtimeRequestId: requestId,
              checkpointScopeId: null,
              startedAt: createdAt,
              completedAt: null,
            };
            const turnItem: OrchestrationV2TurnItem = {
              id: idAllocator.derive.approvalTurnItem({ requestId }),
              threadId: turnInput.threadId,
              runId: turnInput.runId,
              nodeId,
              providerThreadId: turnInput.providerThread.id,
              providerTurnId: providerTurn.id,
              nativeItemRef: providerRef(nativeRequestId),
              parentItemId: null,
              ordinal: NonNegativeInt.make(itemOrdinal(turn, nativeRequestId)),
              status: "waiting",
              title: form.title,
              startedAt: createdAt,
              completedAt: null,
              updatedAt: createdAt,
              type: "user_input_request",
              requestId,
              questions: [...form.questions],
            };
            const deferred = yield* Deferred.make<Record<string, unknown> | null>();
            const pendingForm: PendingOpenDesignQuestionForm = {
              requestId,
              formId: form.formId,
              title: form.title,
              questions: form.questions,
              runtimeRequest,
              node,
              turnItem,
              deferred,
            };
            pendingQuestionForms.set(String(requestId), pendingForm);
            yield* updateProviderSession("waiting", null);
            yield* emit({
              type: "runtime_request.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              threadId: turnInput.threadId,
              runtimeRequest,
            });
            yield* emit({
              type: "node.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              node,
            });
            yield* emit({
              type: "turn_item.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              turnItem,
            });

            const answers = yield* Deferred.await(deferred);
            if (turn.interrupted || answers === null) {
              yield* finalizeActiveTurn(
                "interrupted",
                null,
                latestTokenUsage,
                `${agentId}:${modelId}`,
              );
              return;
            }
            yield* updateProviderSession("running", null);
            promptToSend = formatQuestionFormAnswersForDaemon(form, answers);
            continue;
          }

          // Discover newly created project deliverable files from Open Design daemon + local project dir
          const filesRes = yield* Effect.promise(() =>
            fetchOpenDesignJson<{
              readonly files?: ReadonlyArray<{ readonly name: string }>;
            }>(daemon.daemonUrl, `/api/projects/${encodeURIComponent(projectId)}/files`).catch(
              () => undefined,
            ),
          );
          for (const f of filesRes?.files ?? []) {
            if (
              typeof f.name === "string" &&
              /\.(?:html?|svg|png|jpe?g|webp|gif|pdf|pptx?)$/i.test(f.name) &&
              !f.name.startsWith(".") &&
              !touchedArtifacts.has(f.name)
            ) {
              touchedArtifacts.set(f.name, { name: f.name });
            }
          }
          for (const changedRel of diffProjectPreviewFiles(beforeProjectFiles, artifactRootDir)) {
            if (!touchedArtifacts.has(changedRel)) {
              touchedArtifacts.set(changedRel, { name: changedRel });
            }
          }

          // Finalize assistant message for this round, appending touched artifact links & Open Design Studio link if any
          let finalAssistantText = cleanedText;
          if (touchedArtifacts.size > 0) {
            const artifactLinks: Array<string> = [];
            for (const art of touchedArtifacts.values()) {
              let signedUrl: string | null = null;
              const previewScope =
                artifactRootDir === managedProjectDir
                  ? undefined
                  : yield* Effect.promise(() =>
                      fetchOpenDesignJson<{ readonly url?: string }>(
                        daemon.daemonUrl,
                        `/api/projects/${encodeURIComponent(projectId)}/preview-url?file=${encodeURIComponent(art.name)}`,
                      ).catch(() => undefined),
                    );
              if (previewScope?.url) {
                signedUrl = `${daemon.daemonUrl.replace(/\/+$/, "")}${previewScope.url}`;
              }
              const link = artifactLink(art.name, art.title, signedUrl);
              if (link) artifactLinks.push(link);
            }
            const studioUrl = buildOpenDesignStudioUrl(daemon.webUrl, projectId, conversationId);
            const studioLink = studioUrl ? `[Open in Open Design Studio](${studioUrl})` : null;
            finalAssistantText = [
              finalAssistantText,
              "",
              "---",
              `**Open Design Artifacts**${studioLink ? ` · ${studioLink}` : ""}`,
              ...artifactLinks,
            ]
              .filter((line) => line !== undefined)
              .join("\n")
              .trim();
          }

          if (finalAssistantText.length > 0 || assistantPublished) {
            yield* emitAssistantMessage(
              assistantItemId,
              finalAssistantText || "(Completed)",
              false,
              assistantStartedAt,
            );
          }

          yield* finalizeActiveTurn("completed", null, latestTokenUsage, `${agentId}:${modelId}`);

          if (latestNextStepSuggestion) {
            const shouldSuggest = input.promptSuggestions
              ? yield* input.promptSuggestions.pipe(Effect.orElseSucceed(() => true))
              : true;
            if (shouldSuggest) {
              yield* emit({
                type: "prompt_suggestion.updated",
                driver: OPEN_DESIGN_DRIVER_KIND,
                threadId: turnInput.threadId,
                runId: turnInput.runId,
                text: latestNextStepSuggestion,
              });
            }
          }
          return;
        }
      });

      const runtime: ProviderAdapter.ProviderAdapterV2SessionRuntime = {
        instanceId: options.instanceId,
        driver: OPEN_DESIGN_DRIVER_KIND,
        providerSessionId: input.providerSessionId,
        get providerSession() {
          return sessionEntity;
        },
        events: Stream.fromQueue(events),
        backgroundTasksEndWithProcess: true,
        ensureThread: (threadInput) =>
          ensureOrResumeThread(threadInput).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapter.ProviderAdapterEnsureThreadError({
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  threadId: threadInput.threadId,
                  cause,
                }),
            ),
          ),
        resumeThread: (threadInput) =>
          ensureOrResumeThread({
            threadId:
              threadInput.threadId ?? threadInput.providerThread.appThreadId ?? input.threadId,
            modelSelection: threadInput.modelSelection ?? input.modelSelection,
            runtimePolicy: threadInput.runtimePolicy ?? input.runtimePolicy,
            existingProviderThread: threadInput.providerThread,
          }).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapter.ProviderAdapterResumeThreadError({
                  driver: OPEN_DESIGN_DRIVER_KIND,
                  providerSessionId: input.providerSessionId,
                  providerThreadId: threadInput.providerThread.id,
                  cause,
                }),
            ),
          ),
        startTurn: Effect.fn("OpenDesignAdapter.startTurn")(
          function* (turnInput) {
            if (activeTurnState !== null) {
              return yield* new ProviderAdapter.ProviderAdapterProtocolError({
                driver: OPEN_DESIGN_DRIVER_KIND,
                detail: `Open Design thread ${turnInput.providerThread.id} already has an active turn`,
                reason: "previous_turn_active",
              });
            }

            const existingNativeId =
              turnInput.providerThread.nativeThreadRef?.nativeId ??
              currentProviderThread?.nativeThreadRef?.nativeId;
            const resolved = yield* Effect.promise(() =>
              ensureOpenDesignProjectAndConversation(
                daemon,
                cwd,
                turnInput.appThread.title,
                existingNativeId,
                false,
                getModelSelectionStringOptionValue(turnInput.modelSelection, "projectType") ??
                  undefined,
              ),
            );

            const startedAt = yield* DateTime.now;
            const syntheticNativeTurnId = `${turnInput.providerThread.id}:attempt:${turnInput.attemptId}`;
            const providerTurn: OrchestrationV2ProviderTurn = {
              id: idAllocator.derive.providerTurn({
                driver: OPEN_DESIGN_DRIVER_KIND,
                nativeTurnId: syntheticNativeTurnId,
              }),
              providerThreadId: turnInput.providerThread.id,
              nodeId: turnInput.rootNodeId,
              runAttemptId: turnInput.attemptId,
              nativeTurnRef: providerRef(syntheticNativeTurnId),
              nativeThreadRef: providerRef(resolved.nativeId),
              ordinal: PositiveInt.make(turnInput.providerTurnOrdinal),
              status: "running",
              startedAt,
              completedAt: null,
            };

            const turnState: ActiveTurn = {
              providerTurn,
              turnInput,
              projectId: resolved.projectId,
              conversationId: resolved.conversationId,
              daemonRunId: null,
              abortController: createTurnAbortController(),
              interrupted: false,
              nextItemOrdinal: turnInput.providerTurnOrdinal * 100 + 1,
              itemOrdinals: new Map(),
              planId: null,
            };
            activeTurnState = turnState;

            currentProviderThread = {
              ...turnInput.providerThread,
              providerSessionId: input.providerSessionId,
              nativeThreadRef: providerRef(resolved.nativeId),
              status: "active",
              firstRunOrdinal:
                turnInput.providerThread.firstRunOrdinal ?? PositiveInt.make(turnInput.runOrdinal),
              lastRunOrdinal: PositiveInt.make(turnInput.runOrdinal),
              updatedAt: startedAt,
            };

            yield* emit({
              type: "provider_turn.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              threadId: turnInput.threadId,
              providerTurn,
            });
            yield* emit({
              type: "provider_thread.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerThread: currentProviderThread,
            });
            yield* updateProviderSession("running", null);

            yield* executeOpenDesignTurn(turnState).pipe(
              Effect.catchCause((cause) =>
                Effect.gen(function* () {
                  if (activeTurnState === turnState) {
                    activeTurnState = null;
                  }
                  const completedAt = yield* DateTime.now;
                  const failure = makeProviderFailure({
                    cause,
                    message: "Open Design turn execution failed unexpectedly.",
                    class: "provider_error",
                  });
                  yield* emit({
                    type: "provider_turn.updated",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    threadId: turnInput.threadId,
                    providerTurn: {
                      ...providerTurn,
                      status: "failed",
                      completedAt,
                    },
                  });
                  yield* emit({
                    type: "turn.terminal",
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    providerThreadId: turnInput.providerThread.id,
                    providerTurnId: providerTurn.id,
                    runOrdinal: PositiveInt.make(turnInput.runOrdinal),
                    failureItemOrdinal: PositiveInt.make(1),
                    status: "failed",
                    failure,
                    threadDisposition: "reusable",
                  });
                  yield* updateProviderSession("error", failure.message);
                }),
              ),
              Effect.forkIn(scope),
            );
          },
          (effect, turnInput) =>
            effect.pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterTurnStartError({
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    threadId: turnInput.threadId,
                    providerThreadId: turnInput.providerThread.id,
                    runId: turnInput.runId,
                    cause,
                  }),
              ),
            ),
        ),
        steerTurn: Effect.fn("OpenDesignAdapter.steerTurn")(function* (steerInput) {
          const turn = activeTurnState;
          if (turn === null || turn.providerTurn.id !== steerInput.providerTurnId) {
            return yield* protocolError(
              `Open Design turn ${steerInput.providerTurnId} is not active`,
            );
          }
          const daemonRunId = turn.daemonRunId;
          if (!daemonRunId) {
            return yield* protocolError("Open Design has not started the run yet.");
          }
          yield* Effect.tryPromise({
            try: () =>
              fetchOpenDesignJson(
                daemon.daemonUrl,
                `/api/runs/${encodeURIComponent(daemonRunId)}/steer`,
                {
                  method: "POST",
                  body: serializeToolArguments({ text: steerInput.message.text }),
                },
              ),
            catch: (cause) =>
              new ProviderAdapter.ProviderAdapterSteerRunError({
                driver: OPEN_DESIGN_DRIVER_KIND,
                providerThreadId: steerInput.providerThread.id,
                providerTurnId: steerInput.providerTurnId,
                cause,
              }),
          });
          yield* emit({
            type: "steer.updated",
            driver: OPEN_DESIGN_DRIVER_KIND,
            threadId: steerInput.threadId,
            runId: steerInput.runId,
            messageId: steerInput.message.messageId,
            status: "completed",
          });
        }),
        interruptTurn: Effect.fn("OpenDesignAdapter.interruptTurn")(
          function* (interruptInput) {
            const turn = activeTurnState;
            if (turn === null || turn.providerTurn.id !== interruptInput.providerTurnId) {
              return;
            }
            turn.interrupted = true;
            if (turn.daemonRunId) {
              const runIdToCancel = turn.daemonRunId;
              yield* Effect.promise(() =>
                cancelOpenDesignDaemonRun(daemon.daemonUrl, runIdToCancel),
              ).pipe(Effect.ignore);
            }
            turn.abortController.abort();
            for (const pending of pendingQuestionForms.values()) {
              yield* Deferred.succeed(pending.deferred, null).pipe(Effect.ignore);
            }
            pendingQuestionForms.clear();
          },
          (effect, interruptInput) =>
            effect.pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterInterruptError({
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    providerThreadId: interruptInput.providerThread.id,
                    providerTurnId: interruptInput.providerTurnId,
                    cause,
                  }),
              ),
            ),
        ),
        respondToRuntimeRequest: Effect.fn("OpenDesignAdapter.respondToRuntimeRequest")(
          function* (requestInput) {
            const key = String(requestInput.requestId);
            const pending = pendingQuestionForms.get(key);
            if (!pending) {
              return yield* protocolError(
                `No pending Open Design Discovery Brief request ${requestInput.requestId}`,
              );
            }
            pendingQuestionForms.delete(key);
            const resolvedAt = yield* DateTime.now;
            const resolvedRequest: OrchestrationV2RuntimeRequest = {
              ...pending.runtimeRequest,
              status: "resolved",
              resolvedAt,
              ...(requestInput.answers ? { answers: requestInput.answers } : {}),
            };
            yield* emit({
              type: "runtime_request.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              threadId: pending.node.threadId,
              runtimeRequest: resolvedRequest,
            });
            yield* emit({
              type: "node.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              node: {
                ...pending.node,
                status: "completed",
                completedAt: resolvedAt,
              },
            });
            yield* emit({
              type: "turn_item.updated",
              driver: OPEN_DESIGN_DRIVER_KIND,
              turnItem: {
                ...pending.turnItem,
                status: "completed",
                completedAt: resolvedAt,
                updatedAt: resolvedAt,
              },
            });
            yield* Deferred.succeed(
              pending.deferred,
              (requestInput.answers as Record<string, unknown> | undefined) ?? {},
            );
          },
          (effect, requestInput) =>
            effect.pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterRuntimeRequestResponseError({
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    requestId: requestInput.requestId,
                    cause,
                  }),
              ),
            ),
        ),
        readThreadSnapshot: Effect.fn("OpenDesignAdapter.readThreadSnapshot")(
          function* (snapshotInput) {
            const nativeId = snapshotInput.providerThread.nativeThreadRef?.nativeId;
            const parsed = parseNativeThreadPair(nativeId);
            const threadId = snapshotInput.providerThread.appThreadId ?? input.threadId;
            if (!parsed) {
              return {
                providerThread: snapshotInput.providerThread,
                providerTurns: [],
                messages: [],
                runtimeRequests: [],
              };
            }
            const liveDaemon = yield* ensureHealthyDaemon();
            const history = yield* Effect.promise(() =>
              fetchOpenDesignJson<OpenDesignConversationHistoryResponse>(
                liveDaemon.daemonUrl,
                `/api/projects/${encodeURIComponent(parsed.projectId)}/conversations/${encodeURIComponent(parsed.conversationId)}/messages`,
              ).catch((): OpenDesignConversationHistoryResponse => ({})),
            );
            const messages = (history.messages ?? []).flatMap((msg, idx) => {
              const role = msg.role === "user" || msg.role === "assistant" ? msg.role : null;
              const text = typeof msg.content === "string" ? msg.content.trim() : "";
              if (!role || !text) return [];
              const at = snapshotInput.providerThread.updatedAt;
              return [
                {
                  id: idAllocator.derive.messageFromProviderItem({
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    nativeItemId: `${nativeId}:history:${msg.id ?? idx}`,
                  }),
                  threadId,
                  runId: null,
                  nodeId: null,
                  role,
                  text,
                  attachments: [],
                  streaming: false,
                  createdBy: role === "user" ? ("user" as const) : ("agent" as const),
                  creationSource: "provider" as const,
                  createdAt: at,
                  updatedAt: at,
                },
              ];
            });
            return {
              providerThread: snapshotInput.providerThread,
              providerTurns: [],
              messages,
              runtimeRequests: [],
            };
          },
          (effect, snapshotInput) =>
            effect.pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterReadThreadSnapshotError({
                    driver: OPEN_DESIGN_DRIVER_KIND,
                    providerThreadId: snapshotInput.providerThread.id,
                    cause,
                  }),
              ),
            ),
        ),
        rollbackThread: (rollbackInput) =>
          Effect.fail(
            new ProviderAdapter.ProviderAdapterRollbackThreadError({
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerThreadId: rollbackInput.providerThread.id,
              checkpointId: rollbackInput.target.checkpointId,
              cause: protocolError("Open Design conversations do not support native rollback."),
            }),
          ),
        forkThread: (forkInput) =>
          Effect.fail(
            new ProviderAdapter.ProviderAdapterForkThreadError({
              driver: OPEN_DESIGN_DRIVER_KIND,
              providerThreadId: forkInput.sourceProviderThread.id,
              cause: protocolError("Open Design conversations use portable context fork."),
            }),
          ),
      };

      return runtime;
    }),
  });
});

export type OpenDesignAdapterV2DriverEnv = IdAllocator.IdAllocatorV2 | ProviderHost.ProviderHost;

export const OpenDesignAdapterV2Driver: ProviderAdapterDriver<
  OpenDesignSettings,
  OpenDesignAdapterV2DriverEnv
> = {
  driverKind: OPEN_DESIGN_DRIVER_KIND,
  configSchema: OpenDesignSettings,
  defaultConfig: (): OpenDesignSettings => DEFAULT_OPEN_DESIGN_SETTINGS,
  create: Effect.fn("OpenDesignAdapterV2Driver.create")(
    function* (input: ProviderAdapterDriverCreateInput<OpenDesignSettings>) {
      const hostEnvironment = yield* HostProcess.Environment;
      return yield* makeOpenDesignAdapterV2({
        instanceId: input.instanceId,
        settings: { ...input.config, enabled: input.enabled },
        environment: yield* mergeProviderInstanceEnvironment(input.environment, hostEnvironment),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderAdapterDriverCreateError({
              driver: OPEN_DESIGN_DRIVER_KIND,
              instanceId: input.instanceId,
              detail: "Failed to create Open Design adapter.",
              cause,
            }),
        ),
      ),
  ),
};

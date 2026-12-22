import {
  CommandId,
  PROVIDER_DISPLAY_NAMES,
  PROVIDER_IMPORT_DETAIL_MAX_LENGTH,
  PROVIDER_IMPORT_ERROR_MAX_LENGTH,
  PROVIDER_IMPORT_LIST_CHATS_MAX_LIMIT,
  PROVIDER_IMPORT_MAX_FAILURES,
  ProjectId,
  ProviderDriverKind,
  ProviderImportJobId,
  ProviderImportOperationError,
  ProviderInstanceId,
  ThreadId,
  defaultInstanceIdForDriver,
  isManagedDriverAllowed,
  resolveProviderInstanceEnabled,
  type AgentSessionProjectGit,
  type ProviderImportChatPreview,
  type ProviderImportInventoryItem,
  type ProviderImportJobFailureItem,
  type ProviderImportJobSnapshot,
  type ProviderImportListProjectChatsInput,
  type ProviderImportListProjectChatsResult,
  type ProviderImportModelSuggestion,
  type ProviderImportProjectCandidate,
  type ProviderImportProjectSourceBreakdown,
  type ProviderImportScanInput,
  type ProviderImportScanResult,
  type ProviderImportSourceRemediation,
  type ProviderImportSourceSummary,
  type ProviderImportStartInput,
  type ProviderImportStartResult,
  type ProviderImportUndoInput,
  type ProviderImportUndoResult,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import type {
  ProviderImportContext,
  ProviderImportDriverError,
  ProviderImportEnv,
  ProviderImporter,
} from "@t3tools/provider-core/server/importer";
import {
  discoverAgentFileInventory,
  discoverSkillInventory,
} from "@t3tools/provider-core/server/importer-utils";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as AcpRegistrySessions from "../provider/AcpRegistrySessions.ts";
import { BUILT_IN_DRIVERS } from "../provider/builtInDrivers.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  LEGACY_IMPORT_CAPABILITIES as LEGACY_CAPABILITIES,
  resolveServerProviderImportCapabilities,
} from "./capabilities.ts";
import { isMirrorFolder, withUniqueNewProjectTitles } from "./projectNaming.ts";

const JOB_RETENTION_MS = 30 * 60 * 1000;
const MAX_RETAINED_DONE_JOBS = 10;
const MAX_CACHED_MODEL_SUGGESTIONS = 200;
const MAX_LEGACY_LIST_CHATS = 500;
const BUILT_IN_DRIVER_CONFIG_DECODERS = new Map<string, (input: unknown) => Option.Option<unknown>>(
  BUILT_IN_DRIVERS.map((driver) => [
    driver.driverKind,
    Schema.decodeUnknownOption(driver.configSchema),
  ]),
);

const LEGACY_SCANNER_DRIVERS = new Set<string>(["claudeAgent", "codex", "pi"]);

function clampText(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

function driverDisplayName(driver: ProviderDriverKind, instance?: ProviderInstanceConfig): string {
  const custom = instance?.displayName?.trim();
  if (custom && custom.length > 0) return custom;
  const builtIn = BUILT_IN_DRIVERS.find((candidate) => candidate.driverKind === driver);
  if (builtIn) return builtIn.metadata.displayName;
  return (PROVIDER_DISPLAY_NAMES as Record<string, string>)[driver] ?? String(driver);
}

interface TrackedUndoRecord {
  readonly createdProjectIds: Array<ProjectId>;
  /** Archived projects the import restored, so Undo can archive them again. */
  readonly restoredProjectIds: Array<ProjectId>;
  readonly createdThreadIds: Array<ThreadId>;
  readonly addedFavorites: Array<{ readonly provider: ProviderInstanceId; readonly model: string }>;
}

interface TrackedImportJob {
  readonly snapshot: ProviderImportJobSnapshot;
  readonly fiber: Fiber.Fiber<unknown, unknown> | null;
  readonly undo: TrackedUndoRecord;
  readonly undoInProgress: boolean;
  readonly completedAtMs: number | null;
}

export class ProviderImportService extends Context.Service<
  ProviderImportService,
  {
    readonly scan: (
      input: ProviderImportScanInput,
    ) => Effect.Effect<ProviderImportScanResult, ProviderImportOperationError>;
    readonly listProjectChats: (
      input: ProviderImportListProjectChatsInput,
    ) => Effect.Effect<ProviderImportListProjectChatsResult, ProviderImportOperationError>;
    readonly start: (
      input: ProviderImportStartInput,
    ) => Effect.Effect<ProviderImportStartResult, ProviderImportOperationError>;
    readonly cancel: (input: { readonly jobId: ProviderImportJobId }) => Effect.Effect<boolean>;
    readonly undo: (
      input: ProviderImportUndoInput,
      options?: { readonly allowSettingsWrite?: boolean },
    ) => Effect.Effect<ProviderImportUndoResult, ProviderImportOperationError>;
    readonly stream: Stream.Stream<ReadonlyArray<ProviderImportJobSnapshot>>;
  }
>()("t3/providerImport/ProviderImportService") {}

const make = Effect.gen(function* () {
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const importer = yield* AgentSessionImporter.AgentSessionImporter;
  const acpSessions = yield* AcpRegistrySessions.AcpRegistrySessions;
  const projectService = yield* ProjectService.ProjectService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const runtimes = yield* ProviderSessionRuntime.ProviderSessionRuntimeRepository;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const homeDir = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const hostEnvironment = yield* HostProcess.Environment;

  const jobs = yield* Ref.make(new Map<ProviderImportJobId, TrackedImportJob>());
  const lastSuggestions = yield* Ref.make(new Map<string, ProviderImportModelSuggestion>());
  const changes = yield* PubSub.unbounded<ReadonlyArray<ProviderImportJobSnapshot>>();
  const jobScope = yield* Scope.make("parallel");
  yield* Effect.addFinalizer(() => Scope.close(jobScope, Exit.void));
  let sequence = 0;

  const provideImportEnv = <A, E>(
    effect: Effect.Effect<A, E, ProviderImportEnv>,
  ): Effect.Effect<A, E> =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HostProcess.HomeDirectory, homeDir),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(HostProcess.Environment, hostEnvironment),
    );

  const listSnapshots = Ref.get(jobs).pipe(
    Effect.map((current) =>
      [...current.values()]
        .map((tracked) => tracked.snapshot)
        .sort((left, right) => right.startedAt.localeCompare(left.startedAt)),
    ),
  );

  const publish = listSnapshots.pipe(
    Effect.flatMap((snapshots) => PubSub.publish(changes, snapshots)),
  );

  const pruneCompletedJobs = Effect.fnUntraced(function* () {
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    yield* Ref.update(jobs, (current) => {
      const done = [...current.values()]
        .filter((entry) => entry.snapshot.phase !== "running")
        .sort((left, right) => (right.completedAtMs ?? 0) - (left.completedAtMs ?? 0));
      const next = new Map(current);
      for (const [index, entry] of done.entries()) {
        const expired =
          entry.completedAtMs !== null && nowMs - entry.completedAtMs > JOB_RETENTION_MS;
        if (expired || index >= MAX_RETAINED_DONE_JOBS) {
          next.delete(entry.snapshot.jobId);
        }
      }
      return next;
    });
  });

  const updateJob = (
    jobId: ProviderImportJobId,
    mutate: (tracked: TrackedImportJob) => TrackedImportJob,
  ) =>
    Ref.modify(jobs, (current) => {
      const existing = current.get(jobId);
      if (existing === undefined) return [false, current] as const;
      const next = new Map(current);
      next.set(jobId, mutate(existing));
      return [true, next] as const;
    }).pipe(Effect.flatMap((updated) => (updated ? publish : Effect.void)));

  const directoryIdentity = Effect.fnUntraced(function* (targetPath: string) {
    const resolved = path.resolve(expandHomePath(targetPath, homeDir));
    const canonical = yield* fileSystem
      .realPath(resolved)
      .pipe(Effect.orElseSucceed(() => resolved));
    return normalizeProjectPathForComparison(canonical);
  });

  const collectImportedSessionKeys = Effect.fn("ProviderImportService.collectImportedSessionKeys")(
    function* () {
      const keys = new Set<string>();
      const runtimeRows = yield* runtimes.list().pipe(Effect.orElseSucceed(() => []));
      for (const row of runtimeRows) {
        const decoded = AgentSessionScanner.decodeImportedTranscriptPayload(row.runtimePayload);
        if (Option.isNone(decoded)) continue;
        for (const src of decoded.value.importedTranscripts ?? []) {
          keys.add(`${src.providerInstanceId}\0${src.providerSessionId}`);
        }
      }
      const activeNativeRows = yield* sql<{
        readonly provider_instance_id: string;
        readonly native_id: string | null;
      }>`
      SELECT provider.provider_instance_id,
             json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') AS native_id
      FROM orchestration_v2_projection_provider_threads AS provider
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider.thread_id
      WHERE thread.deleted_at IS NULL
        AND json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
    `.pipe(Effect.orElseSucceed(() => []));
      for (const row of activeNativeRows) {
        if (typeof row.native_id === "string" && row.native_id.length > 0) {
          keys.add(`${row.provider_instance_id}\0${row.native_id}`);
        }
      }
      return keys;
    },
  );

  const findExistingOwner = Effect.fn("ProviderImportService.findExistingOwner")(function* (input: {
    readonly driver: ProviderDriverKind;
    readonly instanceId: ProviderInstanceId;
    readonly nativeThreadId: string;
    readonly canonicalHome?: string;
  }): Effect.fn.Return<ThreadId | null, never> {
    // Step 1: check nativeThreadRef ownership across same instance or any instance sharing canonicalHome.
    const rows = yield* sql<{ readonly thread_id: string; readonly provider_instance_id: string }>`
      SELECT provider.thread_id, provider.provider_instance_id
      FROM orchestration_v2_projection_provider_threads AS provider
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider.thread_id
      WHERE provider.driver = ${input.driver}
        AND json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') = ${input.nativeThreadId}
        AND thread.deleted_at IS NULL
      ORDER BY thread.updated_at DESC
      LIMIT 8
    `.pipe(Effect.orElseSucceed(() => []));
    const sameInstance = rows.find((row) => row.provider_instance_id === input.instanceId);
    if (sameInstance !== undefined) return ThreadId.make(sameInstance.thread_id);
    if (input.canonicalHome !== undefined && rows.length > 0) {
      const runtimeRows = yield* runtimes.list().pipe(Effect.orElseSucceed(() => []));
      for (const row of rows) {
        const runtime = runtimeRows.find((candidate) => candidate.threadId === row.thread_id);
        const decoded = runtime
          ? AgentSessionScanner.decodeImportedTranscriptPayload(runtime.runtimePayload)
          : Option.none();
        const transcripts = Option.isSome(decoded) ? (decoded.value.importedTranscripts ?? []) : [];
        if (transcripts.some((entry) => entry.canonicalHome === input.canonicalHome)) {
          return ThreadId.make(row.thread_id);
        }
      }
    }
    return null;
  });

  const lastImportedByInstance = Effect.fn("ProviderImportService.lastImportedByInstance")(
    function* () {
      const result = new Map<ProviderInstanceId, string>();
      const runtimeRows = yield* runtimes.list().pipe(Effect.orElseSucceed(() => []));
      for (const row of runtimeRows) {
        const decoded = AgentSessionScanner.decodeImportedTranscriptPayload(row.runtimePayload);
        if (Option.isNone(decoded) || !decoded.value.importedTranscripts?.length) continue;
        for (const source of decoded.value.importedTranscripts) {
          const timestamp = row.lastSeenAt;
          const prev = result.get(source.providerInstanceId);
          if (prev === undefined || timestamp > prev) {
            result.set(source.providerInstanceId, timestamp);
          }
        }
      }
      const currentJobs = yield* Ref.get(jobs);
      for (const tracked of currentJobs.values()) {
        if (tracked.snapshot.phase !== "done" || tracked.snapshot.endedAt === null) continue;
        if (tracked.snapshot.importedChatsCount === 0) continue;
        for (const instanceId of tracked.snapshot.instanceIds) {
          const prev = result.get(instanceId);
          if (prev === undefined || tracked.snapshot.endedAt > prev) {
            result.set(instanceId, tracked.snapshot.endedAt);
          }
        }
      }
      return result;
    },
  );

  const collectDriverImporters = () =>
    BUILT_IN_DRIVERS.flatMap((driver) =>
      driver.importer === undefined
        ? []
        : [{ driver, importer: driver.importer as ProviderImporter<unknown> }],
    );

  const buildImporterContext = Effect.fn("ProviderImportService.buildImporterContext")(function* (
    driverKind: ProviderDriverKind,
    instanceId: ProviderInstanceId,
    instanceConfig: ProviderInstanceConfig,
    enabled: boolean,
  ): Effect.fn.Return<ProviderImportContext<unknown>, never> {
    const decodeConfig = BUILT_IN_DRIVER_CONFIG_DECODERS.get(driverKind);
    const decodedConfig =
      decodeConfig === undefined
        ? undefined
        : Option.getOrUndefined(decodeConfig(instanceConfig.config ?? {}));
    const mergedEnv = yield* mergeProviderInstanceEnvironment(
      instanceConfig.environment,
      hostEnvironment,
    ).pipe(
      Effect.provideService(HostProcess.HomeDirectory, homeDir),
      Effect.orElseSucceed(() => hostEnvironment),
    );
    return {
      instanceId,
      driverKind,
      displayName: driverDisplayName(driverKind, instanceConfig),
      enabled,
      config: decodedConfig,
      environment: mergedEnv,
      getLiveInstance: providerInstances.getInstance(instanceId),
    };
  });

  const collectTargetInstancesForDriver = (
    driverKind: ProviderDriverKind,
    hasDefaultInstance: boolean,
    settings: { readonly providerInstances: Readonly<Record<string, ProviderInstanceConfig>> },
    includeDetectedDisabled: boolean,
    instanceFilter: ReadonlySet<ProviderInstanceId> | null,
  ) => {
    const defaultId = defaultInstanceIdForDriver(driverKind);
    const entries: Array<{
      readonly instanceId: ProviderInstanceId;
      readonly config: ProviderInstanceConfig;
      readonly enabled: boolean;
    }> = Object.entries(settings.providerInstances)
      .filter(([, config]) => config.driver === driverKind)
      .map(([id, config]) => ({
        instanceId: ProviderInstanceId.make(id),
        config,
        enabled: resolveProviderInstanceEnabled(config),
      }))
      .filter(
        (entry) =>
          (entry.enabled ||
            (includeDetectedDisabled && hasDefaultInstance && entry.instanceId === defaultId)) &&
          (instanceFilter === null || instanceFilter.has(entry.instanceId)),
      );
    if (hasDefaultInstance && !Object.hasOwn(settings.providerInstances, defaultId)) {
      const defaultConfig: ProviderInstanceConfig = { driver: driverKind };
      const defaultEnabled = resolveProviderInstanceEnabled(defaultConfig);
      if (
        (defaultEnabled || includeDetectedDisabled) &&
        (instanceFilter === null || instanceFilter.has(defaultId))
      ) {
        entries.push({ instanceId: defaultId, config: defaultConfig, enabled: defaultEnabled });
      }
    }
    entries.sort((left, right) => {
      if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
      const leftDefault = left.instanceId === defaultId ? 0 : 1;
      const rightDefault = right.instanceId === defaultId ? 0 : 1;
      return leftDefault - rightDefault;
    });
    return entries;
  };

  const scan: ProviderImportService["Service"]["scan"] = Effect.fn("ProviderImportService.scan")(
    function* (input) {
      const policy = settingsService.managedPolicy;
      const settings = yield* settingsService.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderImportOperationError({
              reason: "scan_failed",
              message: "Could not read server settings.",
              cause,
            }),
        ),
      );
      const liveProviders = yield* providerRegistry.getProviders;
      const liveByInstance = new Map(
        liveProviders.map((provider) => [provider.instanceId, provider] as const),
      );
      const instanceFilter =
        input.instanceIds !== undefined && input.instanceIds.length > 0
          ? new Set(input.instanceIds)
          : null;
      const includeDetectedDisabled = input.includeDetectedDisabled ?? instanceFilter === null;
      const windowDays = input.windowDays === undefined ? 30 : input.windowDays;
      const lastImported = yield* lastImportedByInstance();

      const sourceSummaries = new Map<ProviderInstanceId, ProviderImportSourceSummary>();
      const modelSuggestions: Array<ProviderImportModelSuggestion> = [];
      let truncated = false;

      // Merged project map keyed by canonical workspace path.
      const mergedProjects = new Map<
        string,
        {
          path: string;
          title: string;
          projectId?: ProjectId;
          sources: Map<ProviderInstanceId, ProviderImportProjectSourceBreakdown>;
          lastActiveAt: string | null;
          alreadyImported: boolean;
          git: AgentSessionProjectGit | null;
        }
      >();

      const addProjectBreakdown = (entry: {
        readonly path: string;
        readonly title: string;
        readonly projectId?: ProjectId;
        readonly breakdown: ProviderImportProjectSourceBreakdown;
        readonly lastActiveAt: string | null;
        readonly alreadyImported: boolean;
        readonly git: AgentSessionProjectGit | null;
      }) => {
        const key = normalizeProjectPathForComparison(entry.path);
        const existing = mergedProjects.get(key);
        if (existing === undefined) {
          const sources = new Map<ProviderInstanceId, ProviderImportProjectSourceBreakdown>();
          sources.set(entry.breakdown.instanceId, entry.breakdown);
          mergedProjects.set(key, {
            path: entry.path,
            title: entry.title,
            ...(entry.projectId === undefined ? {} : { projectId: entry.projectId }),
            sources,
            lastActiveAt: entry.lastActiveAt,
            alreadyImported: entry.alreadyImported,
            git: entry.git,
          });
          return;
        }
        const prev = existing.sources.get(entry.breakdown.instanceId);
        if (prev === undefined) {
          existing.sources.set(entry.breakdown.instanceId, entry.breakdown);
        } else {
          existing.sources.set(entry.breakdown.instanceId, {
            ...prev,
            chatCount: prev.chatCount + entry.breakdown.chatCount,
            newChatCount: prev.newChatCount + entry.breakdown.newChatCount,
          });
        }
        if (entry.lastActiveAt !== null) {
          existing.lastActiveAt =
            existing.lastActiveAt === null || entry.lastActiveAt > existing.lastActiveAt
              ? entry.lastActiveAt
              : existing.lastActiveAt;
        }
        if (existing.projectId === undefined && entry.projectId !== undefined) {
          existing.projectId = entry.projectId;
          existing.alreadyImported = true;
        }
        if (existing.git === null && entry.git !== null) {
          existing.git = entry.git;
        }
      };

      const registeredImporters = collectDriverImporters();
      const driversHandledByPlugin = new Set<string>(
        registeredImporters.map((entry) => entry.driver.driverKind),
      );

      // 1. Legacy scanner path for any of claudeAgent / codex / pi not yet migrated to driver.importer.
      const legacyDriversActive = [...LEGACY_SCANNER_DRIVERS].filter(
        (driver) =>
          !driversHandledByPlugin.has(driver) &&
          isManagedDriverAllowed(policy, ProviderDriverKind.make(driver)),
      );
      if (legacyDriversActive.length > 0) {
        const legacyScan = yield* scanner
          .scanDetailed({
            includeDisabledDefaults: includeDetectedDisabled,
            ...(input.instanceIds === undefined ? {} : { instanceIds: input.instanceIds }),
            windowDays,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderImportOperationError({
                  reason: "scan_failed",
                  message: "Could not scan agent sessions.",
                  cause,
                }),
            ),
          );
        truncated ||= legacyScan.truncated;
        const allowedSet = new Set(legacyDriversActive);
        for (const source of legacyScan.sources) {
          if (!allowedSet.has(source.driver)) continue;
          const driverKind = ProviderDriverKind.make(source.driver);
          const instanceConfig = settings.providerInstances[source.instanceId];
          const live = liveByInstance.get(source.instanceId);
          const liveInventory: Array<ProviderImportInventoryItem> = (live?.skills ?? [])
            .slice(0, 50)
            .map((skill) => ({
              name: skill.name,
              scope:
                skill.scope === "project"
                  ? "project"
                  : skill.scope === "system"
                    ? "system"
                    : "user",
              kind: "skill",
              ...(skill.description ? { detail: clampText(skill.description, 120) } : {}),
            }));
          const passiveSkills = yield* provideImportEnv(
            discoverSkillInventory([path.join(source.homePath, "skills")], "user"),
          );
          const passiveAgents =
            source.driver === "claudeAgent"
              ? yield* provideImportEnv(
                  discoverAgentFileInventory([path.join(source.homePath, "agents")], "user"),
                )
              : [];
          const seenInv = new Set(liveInventory.map((item) => `${item.kind}\0${item.name}`));
          const inventory: Array<ProviderImportInventoryItem> = [...liveInventory];
          for (const item of [...passiveSkills, ...passiveAgents]) {
            const key = `${item.kind}\0${item.name}`;
            if (seenInv.has(key)) continue;
            seenInv.add(key);
            inventory.push(item);
          }
          const sharedTargetName =
            source.sharedHomeWithInstanceId === undefined
              ? undefined
              : driverDisplayName(
                  driverKind,
                  settings.providerInstances[source.sharedHomeWithInstanceId],
                );
          const status = source.enabled
            ? "ready"
            : source.chatCount > 0
              ? "disabled_detected"
              : "unavailable";
          if (!source.enabled && source.chatCount === 0 && instanceFilter === null) {
            continue;
          }
          sourceSummaries.set(source.instanceId, {
            instanceId: source.instanceId,
            driver: driverKind,
            displayName: driverDisplayName(driverKind, instanceConfig),
            enabled: source.enabled,
            status,
            capabilities: LEGACY_CAPABILITIES[source.driver]!,
            projectCount: source.projectCount,
            chatCount: source.chatCount,
            newChatCount: source.newChatCount,
            inventoryCount: inventory.length,
            inventory,
            modelSuggestionCount: 0,
            lastImportedAt: lastImported.get(source.instanceId) ?? null,
            ...(source.sharedHomeWithInstanceId === undefined
              ? {}
              : {
                  sharedHomeWithInstanceId: source.sharedHomeWithInstanceId,
                  ...(sharedTargetName === undefined
                    ? {}
                    : { sharedHomeWithDisplayName: sharedTargetName }),
                }),
            ...(!source.enabled && source.chatCount > 0
              ? { remediation: { kind: "enable_provider" as const } }
              : {}),
            ...(source.truncated ? { truncated: true } : {}),
          });
        }
        for (const project of legacyScan.projects) {
          for (const breakdown of project.sources) {
            if (!allowedSet.has(breakdown.driver)) continue;
            // Chats from disabled providers wait until turned on; keep them counted in source summary,
            // and include enabled breakdowns in actionable project candidates.
            if (!breakdown.enabled) continue;
            addProjectBreakdown({
              path: project.path,
              title: project.title,
              ...(project.projectId === undefined ? {} : { projectId: project.projectId }),
              breakdown: {
                instanceId: breakdown.instanceId,
                driver: ProviderDriverKind.make(breakdown.driver),
                chatCount: breakdown.chatCount,
                newChatCount: breakdown.newChatCount,
                resumability: "native",
              },
              lastActiveAt: project.lastActiveAt,
              alreadyImported: project.alreadyImported,
              git: project.git,
            });
          }
        }
      }

      // 2. Driver-owned importer plugins (Slice 2 extracted drivers + Slice 3 new harnesses).
      const existingProjects = yield* projectService.snapshot.pipe(
        Effect.map((snapshot) => snapshot.projects.filter((project) => project.deletedAt === null)),
        Effect.orElseSucceed(() => []),
      );
      const existingProjectsByKey = new Map<string, (typeof existingProjects)[number]>();
      for (const project of existingProjects) {
        existingProjectsByKey.set(
          normalizeProjectPathForComparison(project.workspaceRoot),
          project,
        );
        existingProjectsByKey.set(yield* directoryIdentity(project.workspaceRoot), project);
      }
      const existingFavorites = new Set(
        (settings.favorites ?? []).map((fav) => `${fav.provider}\0${fav.model}`),
      );
      const importedSessionKeys = yield* collectImportedSessionKeys();

      for (const { driver, importer: driverImporter } of registeredImporters) {
        if (!isManagedDriverAllowed(policy, driver.driverKind)) continue;
        const targets = collectTargetInstancesForDriver(
          driver.driverKind,
          driver.metadata.hasDefaultInstance !== false,
          settings,
          includeDetectedDisabled && driverImporter.staticCapabilities.passiveDiscovery,
          instanceFilter,
        );
        const primaryByHome = new Map<string, ProviderInstanceId>();

        for (const target of targets) {
          const ctx = yield* buildImporterContext(
            driver.driverKind,
            target.instanceId,
            target.config,
            target.enabled,
          );
          const homes = yield* provideImportEnv(driverImporter.resolveHomes(ctx));
          const canonicalHomes = yield* Effect.forEach(homes, (home) => directoryIdentity(home));
          let sharedWith: ProviderInstanceId | undefined;
          for (const canonical of canonicalHomes) {
            const owner = primaryByHome.get(canonical);
            if (owner !== undefined && owner !== target.instanceId) {
              sharedWith = owner;
              break;
            }
          }
          if (sharedWith !== undefined) {
            sourceSummaries.set(target.instanceId, {
              instanceId: target.instanceId,
              driver: driver.driverKind,
              displayName: ctx.displayName,
              enabled: target.enabled,
              status: target.enabled ? "ready" : "disabled_detected",
              capabilities: driverImporter.staticCapabilities,
              projectCount: 0,
              chatCount: 0,
              newChatCount: 0,
              inventoryCount: 0,
              inventory: [],
              modelSuggestionCount: 0,
              lastImportedAt: lastImported.get(target.instanceId) ?? null,
              sharedHomeWithInstanceId: sharedWith,
              sharedHomeWithDisplayName: driverDisplayName(
                driver.driverKind,
                settings.providerInstances[sharedWith],
              ),
            });
            continue;
          }
          for (const canonical of canonicalHomes) {
            primaryByHome.set(canonical, target.instanceId);
          }

          if (
            !driverImporter.staticCapabilities.passiveDiscovery &&
            driverImporter.staticCapabilities.liveSessionListing &&
            input.includeLiveProbe !== true
          ) {
            const live = liveByInstance.get(target.instanceId);
            const resolvedCaps =
              live === undefined ? undefined : resolveServerProviderImportCapabilities(live);
            if (target.enabled && resolvedCaps?.liveSessionListing === true) {
              sourceSummaries.set(target.instanceId, {
                instanceId: target.instanceId,
                driver: driver.driverKind,
                displayName: ctx.displayName,
                enabled: true,
                status: "requires_live_probe",
                capabilities: resolvedCaps,
                projectCount: 0,
                chatCount: 0,
                newChatCount: 0,
                inventoryCount: 0,
                inventory: [],
                modelSuggestionCount: 0,
                lastImportedAt: lastImported.get(target.instanceId) ?? null,
                remediation: { kind: "live_probe_required" },
              });
            }
            continue;
          }

          const liveProbeCwds =
            input.liveProbeCwds && input.liveProbeCwds.length > 0
              ? input.liveProbeCwds
              : existingProjects.map((project) => project.workspaceRoot);

          const discovery = yield* provideImportEnv(
            driverImporter.discover(ctx, {
              includeLiveProbe: input.includeLiveProbe === true,
              liveProbeCwds,
              windowDays,
            }),
          ).pipe(
            Effect.map((value) => ({ _tag: "Ok" as const, value })),
            Effect.catch((error: ProviderImportDriverError) =>
              Effect.succeed({ _tag: "Err" as const, error }),
            ),
          );

          if (discovery._tag === "Err") {
            const err = discovery.error;
            const status =
              err.category === "locked"
                ? ("blocked_app_running" as const)
                : err.category === "permission"
                  ? ("blocked_permission" as const)
                  : ("unavailable" as const);
            const remediation: ProviderImportSourceRemediation | undefined =
              err.category === "locked"
                ? {
                    kind: "quit_app",
                    appName:
                      err.appName ??
                      driverImporter.staticCapabilities.hostAppLockName ??
                      ctx.displayName,
                  }
                : err.category === "permission"
                  ? { kind: "full_disk_access" }
                  : undefined;
            if (target.enabled || instanceFilter !== null) {
              sourceSummaries.set(target.instanceId, {
                instanceId: target.instanceId,
                driver: driver.driverKind,
                displayName: ctx.displayName,
                enabled: target.enabled,
                status,
                capabilities: driverImporter.staticCapabilities,
                projectCount: 0,
                chatCount: 0,
                newChatCount: 0,
                inventoryCount: 0,
                inventory: [],
                modelSuggestionCount: 0,
                lastImportedAt: lastImported.get(target.instanceId) ?? null,
                ...(remediation === undefined ? {} : { remediation }),
              });
            }
            continue;
          }

          const found = discovery.value;
          truncated ||= found.truncated;
          const resolvedDirs = yield* scanner.resolveProjectDirectories(
            found.chats.map((chat) => chat.cwd),
          );
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          const cutoffMs = windowDays === null ? null : nowMs - windowDays * 24 * 60 * 60 * 1000;
          const projectKeys = new Set<string>();
          let chatCount = 0;
          let newChatCount = 0;

          for (const chat of found.chats) {
            const updatedMs = Date.parse(chat.updatedAt);
            if (
              cutoffMs !== null &&
              (!Number.isFinite(updatedMs) || updatedMs < cutoffMs || updatedMs > nowMs + 60_000)
            ) {
              continue;
            }
            const expanded = expandHomePath(chat.cwd.trim(), homeDir);
            if (!path.isAbsolute(expanded)) continue;
            const resolved = path.resolve(expanded);
            const projectInfo = resolvedDirs.get(resolved);
            if (projectInfo === undefined || projectInfo === null) continue;
            projectKeys.add(projectInfo.key);
            chatCount += 1;
            const isAlreadyImported = importedSessionKeys.has(
              `${target.instanceId}\0${chat.sessionId}`,
            );
            if (!isAlreadyImported) newChatCount += 1;

            if (target.enabled) {
              const existingProject =
                existingProjectsByKey.get(normalizeProjectPathForComparison(projectInfo.path)) ??
                existingProjectsByKey.get(projectInfo.key);
              const candidatePath = existingProject?.workspaceRoot ?? projectInfo.path;
              addProjectBreakdown({
                path: candidatePath,
                title: path.basename(candidatePath) || candidatePath,
                ...(existingProject === undefined ? {} : { projectId: existingProject.id }),
                breakdown: {
                  instanceId: target.instanceId,
                  driver: driver.driverKind,
                  chatCount: 1,
                  newChatCount: isAlreadyImported ? 0 : 1,
                  resumability: chat.resumability,
                },
                lastActiveAt: chat.updatedAt,
                alreadyImported: existingProject !== undefined,
                git: projectInfo.git,
              });
            }
          }

          const suggestionsForSource = found.modelSuggestions.map((suggestion) => ({
            ...suggestion,
            alreadyApplied:
              suggestion.alreadyApplied ||
              existingFavorites.has(`${suggestion.instanceId}\0${suggestion.modelSlug}`),
          }));
          if (target.enabled) {
            modelSuggestions.push(...suggestionsForSource);
          }

          if (
            !target.enabled &&
            chatCount === 0 &&
            found.inventory.length === 0 &&
            found.remediation === undefined &&
            instanceFilter === null
          ) {
            continue;
          }

          const live = liveByInstance.get(target.instanceId);
          const resolvedCaps =
            live === undefined
              ? driverImporter.staticCapabilities
              : (resolveServerProviderImportCapabilities(live) ??
                driverImporter.staticCapabilities);
          const resolvedStatus = !target.enabled
            ? ("disabled_detected" as const)
            : found.remediation?.kind === "quit_app"
              ? ("blocked_app_running" as const)
              : found.remediation?.kind === "full_disk_access"
                ? ("blocked_permission" as const)
                : ("ready" as const);
          sourceSummaries.set(target.instanceId, {
            instanceId: target.instanceId,
            driver: driver.driverKind,
            displayName: ctx.displayName,
            enabled: target.enabled,
            status: resolvedStatus,
            capabilities: resolvedCaps,
            projectCount: projectKeys.size,
            chatCount,
            newChatCount,
            inventoryCount: found.inventory.length,
            inventory: found.inventory.slice(0, 50),
            modelSuggestionCount: suggestionsForSource.filter((s) => !s.alreadyApplied).length,
            lastImportedAt: lastImported.get(target.instanceId) ?? null,
            ...(!target.enabled
              ? { remediation: { kind: "enable_provider" as const } }
              : found.remediation === undefined
                ? {}
                : { remediation: found.remediation }),
            ...(found.truncated ? { truncated: true } : {}),
          });
        }
      }

      // 3. ACP Registry instances (protocol-only, cwd-scoped live probe).
      if (
        !driversHandledByPlugin.has("acpRegistry") &&
        isManagedDriverAllowed(policy, ProviderDriverKind.make("acpRegistry"))
      ) {
        for (const live of liveProviders) {
          if (live.driver !== "acpRegistry" || !live.enabled) continue;
          if (instanceFilter !== null && !instanceFilter.has(live.instanceId)) continue;
          const caps = resolveServerProviderImportCapabilities(live);
          if (caps === undefined || !caps.liveSessionListing) continue;
          const instanceConfig = settings.providerInstances[live.instanceId];
          const displayName = driverDisplayName(live.driver, instanceConfig);
          if (input.includeLiveProbe !== true) {
            sourceSummaries.set(live.instanceId, {
              instanceId: live.instanceId,
              driver: live.driver,
              displayName,
              enabled: true,
              status: "requires_live_probe",
              capabilities: caps,
              projectCount: 0,
              chatCount: 0,
              newChatCount: 0,
              inventoryCount: live.skills.length,
              inventory: live.skills.slice(0, 50).map((skill) => ({
                name: skill.name,
                scope:
                  skill.scope === "project"
                    ? "project"
                    : skill.scope === "system"
                      ? "system"
                      : "user",
                kind: "skill",
              })),
              modelSuggestionCount: 0,
              lastImportedAt: lastImported.get(live.instanceId) ?? null,
              remediation: { kind: "live_probe_required" },
            });
            continue;
          }

          const cwdsToProbe =
            input.liveProbeCwds && input.liveProbeCwds.length > 0
              ? input.liveProbeCwds
              : existingProjects.map((project) => project.workspaceRoot);
          const managerResult = yield* acpSessions
            .sessionManager(live.instanceId)
            .pipe(Effect.option);
          if (Option.isNone(managerResult)) continue;
          let acpChatCount = 0;
          let acpNewChatCount = 0;
          const acpProjects = new Set<string>();
          for (const cwd of cwdsToProbe) {
            const listed = yield* managerResult.value.manager
              .listSessions({ cwd })
              .pipe(Effect.orElseSucceed(() => ({ sessions: [], nextCursor: null })));
            if (listed.sessions.length === 0) continue;
            acpProjects.add(cwd);
            let cwdNew = 0;
            let latest: string | null = null;
            for (const session of listed.sessions) {
              const owner = yield* acpSessions
                .findOwner({
                  driver: live.driver,
                  instanceId: live.instanceId,
                  sessionId: session.sessionId,
                })
                .pipe(Effect.orElseSucceed(() => null));
              if (owner === null) cwdNew += 1;
              if (session.updatedAt && (latest === null || session.updatedAt > latest)) {
                latest = session.updatedAt;
              }
            }
            acpChatCount += listed.sessions.length;
            acpNewChatCount += cwdNew;
            const existingProject = existingProjectsByKey.get(
              normalizeProjectPathForComparison(cwd),
            );
            addProjectBreakdown({
              path: existingProject?.workspaceRoot ?? cwd,
              title: existingProject?.title ?? (path.basename(cwd) || cwd),
              ...(existingProject === undefined ? {} : { projectId: existingProject.id }),
              breakdown: {
                instanceId: live.instanceId,
                driver: live.driver,
                chatCount: listed.sessions.length,
                newChatCount: cwdNew,
                resumability: "native",
              },
              lastActiveAt: latest,
              alreadyImported: existingProject !== undefined,
              git: null,
            });
          }
          sourceSummaries.set(live.instanceId, {
            instanceId: live.instanceId,
            driver: live.driver,
            displayName,
            enabled: true,
            status: "ready",
            capabilities: caps,
            projectCount: acpProjects.size,
            chatCount: acpChatCount,
            newChatCount: acpNewChatCount,
            inventoryCount: live.skills.length,
            inventory: live.skills.slice(0, 50).map((skill) => ({
              name: skill.name,
              scope:
                skill.scope === "project"
                  ? "project"
                  : skill.scope === "system"
                    ? "system"
                    : "user",
              kind: "skill",
            })),
            modelSuggestionCount: 0,
            lastImportedAt: lastImported.get(live.instanceId) ?? null,
          });
        }
      }

      // Merge model suggestions by id so scoped scans never wipe an open import flow's choices.
      const scannedInstanceIds = new Set<ProviderInstanceId>(sourceSummaries.keys());
      yield* Ref.update(lastSuggestions, (current) => {
        const next = new Map(current);
        for (const [id, suggestion] of next.entries()) {
          if (instanceFilter === null || scannedInstanceIds.has(suggestion.instanceId)) {
            next.delete(id);
          }
        }
        for (const suggestion of modelSuggestions) {
          next.set(suggestion.id, suggestion);
        }
        while (next.size > MAX_CACHED_MODEL_SUGGESTIONS) {
          const oldestKey = next.keys().next().value;
          if (oldestKey === undefined) break;
          next.delete(oldestKey);
        }
        return next;
      });

      const archivedProjectIds = new Set(
        existingProjects
          .filter((project) => project.archivedAt != null)
          .map((project) => project.id),
      );
      const projects: Array<ProviderImportProjectCandidate> = withUniqueNewProjectTitles(
        [...mergedProjects.values()].map((entry) => {
          const sources = [...entry.sources.values()];
          const threadCount = sources.reduce((sum, item) => sum + item.chatCount, 0);
          const newThreadCount = sources.reduce((sum, item) => sum + item.newChatCount, 0);
          return {
            path: entry.path,
            title: entry.title,
            ...(entry.projectId === undefined ? {} : { projectId: entry.projectId }),
            sources,
            threadCount,
            newThreadCount,
            lastActiveAt: entry.lastActiveAt,
            alreadyImported: entry.alreadyImported,
            git: entry.git,
            ...(entry.projectId !== undefined && archivedProjectIds.has(entry.projectId)
              ? { archived: true }
              : {}),
            ...(isMirrorFolder(entry.path) ? { mirror: true } : {}),
          };
        }),
        existingProjects.map((project) => project.title),
      ).sort((left, right) => {
        if (left.lastActiveAt === right.lastActiveAt) return left.path.localeCompare(right.path);
        if (left.lastActiveAt === null) return 1;
        if (right.lastActiveAt === null) return -1;
        return right.lastActiveAt.localeCompare(left.lastActiveAt);
      });

      const sources = [...sourceSummaries.values()].sort((left, right) => {
        if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
        if (left.chatCount !== right.chatCount) return right.chatCount - left.chatCount;
        return left.displayName.localeCompare(right.displayName);
      });

      return {
        sources,
        projects,
        modelSuggestions,
        scannedAt: DateTime.formatIso(yield* DateTime.now),
        truncated,
      } satisfies ProviderImportScanResult;
    },
  );

  const listProjectChats: ProviderImportService["Service"]["listProjectChats"] = Effect.fn(
    "ProviderImportService.listProjectChats",
  )(function* (input) {
    const policy = settingsService.managedPolicy;
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new ProviderImportOperationError({
            reason: "list_chats_failed",
            message: "Could not read server settings.",
            cause,
          }),
      ),
    );
    const limit = Math.min(Math.max(input.limit ?? 25, 1), 50);
    const offset =
      input.cursor !== undefined ? Math.max(0, Number.parseInt(input.cursor, 10) || 0) : 0;
    const allChats: Array<ProviderImportChatPreview> = [];

    const registeredImporters = collectDriverImporters();
    const driversHandledByPlugin = new Set<string>(
      registeredImporters.map((entry) => entry.driver.driverKind),
    );
    const legacyDriversActive = [...LEGACY_SCANNER_DRIVERS].filter(
      (driver) =>
        !driversHandledByPlugin.has(driver) &&
        isManagedDriverAllowed(policy, ProviderDriverKind.make(driver)),
    );
    if (legacyDriversActive.length > 0) {
      const legacyNeeded = Math.min(offset + limit, MAX_LEGACY_LIST_CHATS);
      let legacyCursor: string | undefined;
      let legacyCollected = 0;
      while (legacyCollected < legacyNeeded) {
        const legacy = yield* scanner
          .listProjectChats({
            workspaceRoot: input.workspaceRoot,
            ...(input.instanceIds === undefined ? {} : { instanceIds: input.instanceIds }),
            ...(input.windowDays === undefined ? {} : { windowDays: input.windowDays }),
            ...(legacyCursor === undefined ? {} : { cursor: legacyCursor }),
            limit: PROVIDER_IMPORT_LIST_CHATS_MAX_LIMIT,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderImportOperationError({
                  reason: "list_chats_failed",
                  message: "Could not list project chats.",
                  cause,
                }),
            ),
          );
        const allowed = legacy.chats.filter((chat) => isManagedDriverAllowed(policy, chat.driver));
        allChats.push(...allowed);
        legacyCollected += legacy.chats.length;
        if (legacy.nextCursor === null || legacy.chats.length === 0) break;
        legacyCursor = legacy.nextCursor;
      }
    }

    const instanceFilter =
      input.instanceIds !== undefined && input.instanceIds.length > 0
        ? new Set(input.instanceIds)
        : null;
    const windowDays = input.windowDays === undefined ? 30 : input.windowDays;
    const rootIdentity = yield* directoryIdentity(input.workspaceRoot);
    const importedSessionKeys = yield* collectImportedSessionKeys();

    for (const { driver, importer: driverImporter } of registeredImporters) {
      if (!isManagedDriverAllowed(policy, driver.driverKind)) continue;
      const targets = collectTargetInstancesForDriver(
        driver.driverKind,
        driver.metadata.hasDefaultInstance !== false,
        settings,
        false,
        instanceFilter,
      );
      const seenHomes = new Set<string>();
      for (const target of targets) {
        const ctx = yield* buildImporterContext(
          driver.driverKind,
          target.instanceId,
          target.config,
          target.enabled,
        );
        const homes = yield* provideImportEnv(driverImporter.resolveHomes(ctx));
        const canonicalHomes = yield* Effect.forEach(homes, (home) => directoryIdentity(home));
        if (canonicalHomes.some((canonical) => seenHomes.has(canonical))) continue;
        for (const canonical of canonicalHomes) seenHomes.add(canonical);

        const discovery = yield* provideImportEnv(
          driverImporter.discover(ctx, {
            includeLiveProbe: driverImporter.staticCapabilities.liveSessionListing,
            liveProbeCwds: [input.workspaceRoot],
            windowDays,
          }),
        ).pipe(Effect.orElseSucceed(() => null));
        if (discovery === null) continue;
        const resolvedDirs = yield* scanner.resolveProjectDirectories(
          discovery.chats.map((chat) => chat.cwd),
        );
        for (const chat of discovery.chats) {
          const expanded = expandHomePath(chat.cwd.trim(), homeDir);
          if (!path.isAbsolute(expanded)) continue;
          const resolved = path.resolve(expanded);
          const id = yield* directoryIdentity(resolved);
          const info = resolvedDirs.get(resolved);
          if (id !== rootIdentity && info?.key !== rootIdentity) continue;
          allChats.push({
            instanceId: target.instanceId,
            driver: driver.driverKind,
            sessionId: chat.sessionId,
            title: chat.title,
            model: chat.model,
            updatedAt: chat.updatedAt,
            alreadyImported: importedSessionKeys.has(`${target.instanceId}\0${chat.sessionId}`),
            resumability: chat.resumability,
            worktreeBranch: chat.worktreeBranch,
          });
        }
      }
    }

    // Legacy ACP Registry fallback only when no plugin owns acpRegistry.
    if (
      !driversHandledByPlugin.has("acpRegistry") &&
      isManagedDriverAllowed(policy, ProviderDriverKind.make("acpRegistry"))
    ) {
      const liveProviders = yield* providerRegistry.getProviders;
      for (const live of liveProviders) {
        if (live.driver !== "acpRegistry" || !live.enabled) continue;
        if (instanceFilter !== null && !instanceFilter.has(live.instanceId)) continue;
        if (live.nativeSessions?.canList !== true) continue;
        const managerOpt = yield* acpSessions.sessionManager(live.instanceId).pipe(Effect.option);
        if (Option.isNone(managerOpt)) continue;
        const listed = yield* managerOpt.value.manager
          .listSessions({ cwd: input.workspaceRoot })
          .pipe(Effect.orElseSucceed(() => ({ sessions: [], nextCursor: null })));
        for (const session of listed.sessions) {
          const owner = yield* acpSessions
            .findOwner({
              driver: live.driver,
              instanceId: live.instanceId,
              sessionId: session.sessionId,
            })
            .pipe(Effect.orElseSucceed(() => null));
          allChats.push({
            instanceId: live.instanceId,
            driver: live.driver,
            sessionId: session.sessionId,
            title: session.title?.trim() || "Untitled ACP session",
            model: null,
            updatedAt: session.updatedAt ?? DateTime.formatIso(yield* DateTime.now),
            alreadyImported: owner !== null,
            resumability: "native",
            worktreeBranch: null,
          });
        }
      }
    }

    allChats.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    const page = allChats.slice(offset, offset + limit);
    const nextCursor = offset + limit < allChats.length ? String(offset + limit) : null;
    return { chats: page, nextCursor } satisfies ProviderImportListProjectChatsResult;
  });

  const runJob = Effect.fn("ProviderImportService.runJob")(function* (
    jobId: ProviderImportJobId,
    input: ProviderImportStartInput,
  ) {
    const policy = settingsService.managedPolicy;
    const settings = yield* settingsService.getSettings;
    const liveProviders = yield* providerRegistry.getProviders;
    const registeredImporters = collectDriverImporters();
    const driversHandledByPlugin = new Set<string>(
      registeredImporters.map((entry) => entry.driver.driverKind),
    );
    const failures: Array<ProviderImportJobFailureItem> = [];
    let completedProjects = 0;
    let importedProjectsCount = 0;
    let importedChatsCount = 0;
    let skippedAlreadyImportedCount = 0;
    let failedChatsCount = 0;
    let appliedStateCount = 0;
    let landingProjectId: ProjectId | null = null;
    let hasMoreOlderChats = false;
    const createdProjectIds: Array<ProjectId> = [];
    const restoredProjectIds: Array<ProjectId> = [];
    const createdThreadIds: Array<ThreadId> = [];
    const addedFavorites: Array<{ readonly provider: ProviderInstanceId; readonly model: string }> =
      [];

    const syncUndoState = Ref.update(jobs, (current) => {
      const existing = current.get(jobId);
      if (existing === undefined) return current;
      const next = new Map(current);
      next.set(jobId, {
        ...existing,
        undo: {
          createdProjectIds: [...createdProjectIds],
          restoredProjectIds: [...restoredProjectIds],
          createdThreadIds: [...createdThreadIds],
          addedFavorites: [...addedFavorites],
        },
      });
      return next;
    });

    const pushProgress = (currentProjectTitle: string | null, detail: string | null) =>
      updateJob(jobId, (tracked) => {
        if (tracked.snapshot.phase !== "running") return tracked;
        const percent =
          input.projects.length === 0
            ? 100
            : Math.min(99, Math.round((completedProjects / input.projects.length) * 100));
        return {
          ...tracked,
          undo: {
            createdProjectIds: [...createdProjectIds],
            restoredProjectIds: [...restoredProjectIds],
            createdThreadIds: [...createdThreadIds],
            addedFavorites: [...addedFavorites],
          },
          snapshot: {
            ...tracked.snapshot,
            completedProjects,
            importedProjectsCount,
            importedChatsCount,
            skippedAlreadyImportedCount,
            failedChatsCount,
            appliedStateCount,
            percent,
            currentProjectTitle,
            detail: detail === null ? null : clampText(detail, PROVIDER_IMPORT_DETAIL_MAX_LENGTH),
            landingProjectId,
            hasMoreOlderChats,
            failures: failures.slice(0, PROVIDER_IMPORT_MAX_FAILURES),
            sequence: ++sequence,
          },
        };
      });

    const resolveFallbackDriver = (
      instanceIds: ReadonlyArray<ProviderInstanceId> | undefined,
    ): ProviderDriverKind => {
      const firstId = instanceIds?.[0];
      if (firstId !== undefined) {
        const configured = settings.providerInstances[firstId]?.driver;
        if (configured !== undefined) return configured;
        const builtIn = BUILT_IN_DRIVERS.find(
          (candidate) => defaultInstanceIdForDriver(candidate.driverKind) === firstId,
        );
        if (builtIn !== undefined) return builtIn.driverKind;
      }
      const allowedLegacy = [...LEGACY_SCANNER_DRIVERS].find(
        (driver) =>
          !driversHandledByPlugin.has(driver) &&
          isManagedDriverAllowed(policy, ProviderDriverKind.make(driver)),
      );
      if (allowedLegacy !== undefined) return ProviderDriverKind.make(allowedLegacy);
      const allowedPlugin = registeredImporters.find((entry) =>
        isManagedDriverAllowed(policy, entry.driver.driverKind),
      );
      return allowedPlugin?.driver.driverKind ?? ProviderDriverKind.make("claudeAgent");
    };

    for (const selection of input.projects) {
      yield* pushProgress(selection.title, `Preparing ${selection.title}`);

      let projectId = selection.projectId ?? null;
      if (projectId === null) {
        const existingByRoot = yield* projectService
          .getByWorkspaceRoot(selection.path)
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(existingByRoot)) {
          projectId = existingByRoot.value.id;
        }
      }
      if (projectId === null) {
        const nextProjectId = ProjectId.make(yield* random.uuidV4());
        const created = yield* projectService
          .create({
            projectId: nextProjectId,
            commandId: CommandId.make(`provider-import:project:create:${nextProjectId}`),
            title: selection.title,
            workspaceRoot: selection.path,
            createWorkspaceRootIfMissing: false,
            defaultModelSelection: null,
          })
          .pipe(
            Effect.map((project) => ({ _tag: "Ok" as const, project })),
            Effect.catch((cause) => Effect.succeed({ _tag: "Err" as const, cause })),
          );
        if (created._tag === "Err") {
          failedChatsCount += 1;
          if (failures.length < PROVIDER_IMPORT_MAX_FAILURES) {
            failures.push({
              driver: resolveFallbackDriver(selection.instanceIds ?? input.instanceIds),
              title: selection.title,
              reason: "Could not add project directory.",
              retryable: true,
            });
          }
          completedProjects += 1;
          continue;
        }
        projectId = created.project.id;
        createdProjectIds.push(projectId);
        importedProjectsCount += 1;
        yield* syncUndoState;
      }
      // Importing into an archived project would leave the chats where nobody looks, so bring it back.
      if (!createdProjectIds.includes(projectId) && !restoredProjectIds.includes(projectId)) {
        const current = yield* projectService
          .getById(projectId)
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(current) && current.value.archivedAt != null) {
          const restored = yield* projectService
            .update({
              commandId: CommandId.make(`provider-import:project:restore:${jobId}:${projectId}`),
              projectId,
              archived: false,
            })
            .pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            );
          if (restored) {
            restoredProjectIds.push(projectId);
            yield* syncUndoState;
          }
        }
      }
      if (landingProjectId === null) landingProjectId = projectId;

      const projectInstanceIds = selection.instanceIds ?? input.instanceIds;
      const projectInstanceSet =
        projectInstanceIds !== undefined && projectInstanceIds.length > 0
          ? new Set(projectInstanceIds)
          : null;

      // 1. Legacy Claude / Codex import (enforce managed policy per driver explicitly).
      const allowedLegacyDrivers = [...LEGACY_SCANNER_DRIVERS].filter(
        (driver) =>
          !driversHandledByPlugin.has(driver) &&
          isManagedDriverAllowed(policy, ProviderDriverKind.make(driver)),
      );
      const allowedLegacyDriverSet = new Set(allowedLegacyDrivers);
      const anyLegacyDriverDisallowed = [...LEGACY_SCANNER_DRIVERS].some(
        (driver) =>
          !driversHandledByPlugin.has(driver) &&
          !isManagedDriverAllowed(policy, ProviderDriverKind.make(driver)),
      );
      const resolvedLegacyInstanceIds = (() => {
        if (projectInstanceSet !== null) {
          return [...projectInstanceSet].filter((id) => {
            const driver = settings.providerInstances[id]?.driver ?? id;
            return allowedLegacyDriverSet.has(driver);
          });
        }
        if (!anyLegacyDriverDisallowed) return undefined;
        // Policy restricts at least one legacy driver: pass an explicit allowlist of instances.
        const allowedIds = new Set<ProviderInstanceId>();
        for (const driver of allowedLegacyDrivers) {
          const defaultId = defaultInstanceIdForDriver(ProviderDriverKind.make(driver));
          const defaultConfig = settings.providerInstances[defaultId] ?? {
            driver: ProviderDriverKind.make(driver),
          };
          if (resolveProviderInstanceEnabled(defaultConfig)) {
            allowedIds.add(defaultId);
          }
        }
        for (const [id, config] of Object.entries(settings.providerInstances)) {
          if (allowedLegacyDriverSet.has(config.driver) && resolveProviderInstanceEnabled(config)) {
            allowedIds.add(ProviderInstanceId.make(id));
          }
        }
        return [...allowedIds];
      })();
      const shouldRunLegacy =
        allowedLegacyDrivers.length > 0 &&
        (resolvedLegacyInstanceIds === undefined || resolvedLegacyInstanceIds.length > 0);

      if (shouldRunLegacy) {
        const legacyResult = yield* importer
          .importRecentAgentThreadsDetailed({
            projectId,
            expectedWorkspaceRoot: selection.path,
            ...(resolvedLegacyInstanceIds !== undefined && resolvedLegacyInstanceIds.length > 0
              ? { instanceIds: resolvedLegacyInstanceIds }
              : {}),
            ...(selection.sessionIds === undefined ? {} : { sessionIds: selection.sessionIds }),
            ...(input.windowDays === undefined ? {} : { windowDays: input.windowDays }),
            onProgress: ({ importedCount, alreadyImportedCount, skippedCount }) =>
              (importedCount + alreadyImportedCount + skippedCount) % 5 === 0
                ? pushProgress(
                    selection.title,
                    `Importing ${selection.title} (${importedChatsCount + importedCount} chats)`,
                  )
                : Effect.void,
          })
          .pipe(
            Effect.map((value) => ({ _tag: "Ok" as const, value })),
            Effect.catch((cause) => Effect.succeed({ _tag: "Err" as const, cause })),
          );
        if (legacyResult._tag === "Ok") {
          importedChatsCount += legacyResult.value.importedCount;
          skippedAlreadyImportedCount += legacyResult.value.alreadyImportedCount;
          failedChatsCount += legacyResult.value.skippedCount;
          createdThreadIds.push(...legacyResult.value.createdThreadIds);
          yield* syncUndoState;
          if (legacyResult.value.importedCount > 0) {
            landingProjectId = projectId;
          }
          if (legacyResult.value.hasMoreOlderChats) hasMoreOlderChats = true;
        } else {
          failedChatsCount += 1;
          if (failures.length < PROVIDER_IMPORT_MAX_FAILURES) {
            failures.push({
              driver: resolveFallbackDriver(resolvedLegacyInstanceIds ?? projectInstanceIds),
              title: selection.title,
              reason: "Some transcripts could not be imported.",
              retryable: true,
            });
          }
        }
      }

      // 2. Driver-owned importer plugins (Slice 2 + Slice 3 harnesses).
      const selectionRootIdentity = yield* directoryIdentity(selection.path);
      const selectionWindowDays = input.windowDays === undefined ? 30 : input.windowDays;
      for (const { driver, importer: driverImporter } of registeredImporters) {
        if (!isManagedDriverAllowed(policy, driver.driverKind)) continue;
        const targets = collectTargetInstancesForDriver(
          driver.driverKind,
          driver.metadata.hasDefaultInstance !== false,
          settings,
          false,
          projectInstanceSet,
        );
        const seenHomes = new Set<string>();
        for (const target of targets) {
          const ctx = yield* buildImporterContext(
            driver.driverKind,
            target.instanceId,
            target.config,
            target.enabled,
          );
          const homes = yield* provideImportEnv(driverImporter.resolveHomes(ctx));
          const canonicalHomes = yield* Effect.forEach(homes, (home) => directoryIdentity(home));
          if (canonicalHomes.some((canonical) => seenHomes.has(canonical))) continue;
          for (const canonical of canonicalHomes) seenHomes.add(canonical);
          const primaryHome = canonicalHomes[0];

          // Resolve symlinked / linked-worktree cwds identically to `scan` and `listProjectChats`.
          const matchedCwds = new Set<string>([selectionRootIdentity]);
          if (driverImporter.staticCapabilities.passiveDiscovery) {
            const preDiscovery = yield* provideImportEnv(
              driverImporter.discover(ctx, {
                includeLiveProbe: false,
                liveProbeCwds: [],
                windowDays: selectionWindowDays,
              }),
            ).pipe(Effect.orElseSucceed(() => null));
            if (preDiscovery !== null && preDiscovery.chats.length > 0) {
              const resolvedDirs = yield* scanner.resolveProjectDirectories(
                preDiscovery.chats.map((chat) => chat.cwd),
              );
              for (const chat of preDiscovery.chats) {
                const expanded = expandHomePath(chat.cwd.trim(), homeDir);
                if (!path.isAbsolute(expanded)) continue;
                const resolved = path.resolve(expanded);
                const id = yield* directoryIdentity(resolved);
                const info = resolvedDirs.get(resolved);
                if (id === selectionRootIdentity || info?.key === selectionRootIdentity) {
                  matchedCwds.add(normalizeProjectPathForComparison(resolved));
                  matchedCwds.add(id);
                }
              }
            }
          }
          const matchesWorkspace = (rawCwd: string): boolean => {
            const expanded = expandHomePath(rawCwd.trim(), homeDir);
            if (!path.isAbsolute(expanded)) return false;
            return matchedCwds.has(normalizeProjectPathForComparison(path.resolve(expanded)));
          };

          const chatStream = driverImporter.readChats(ctx, {
            workspaceRoot: selection.path,
            matchesWorkspace,
            ...(selection.sessionIds === undefined ? {} : { sessionIds: selection.sessionIds }),
            windowDays: selectionWindowDays,
          });
          yield* provideImportEnv(
            Stream.runForEach(chatStream, (record) =>
              Effect.gen(function* () {
                const existingOwner = yield* findExistingOwner({
                  driver: driver.driverKind,
                  instanceId: target.instanceId,
                  nativeThreadId: record.nativeThreadId,
                  ...(primaryHome === undefined ? {} : { canonicalHome: primaryHome }),
                });
                const outcome = yield* importer
                  .commitDriverChatRecord({
                    projectId,
                    workspaceRoot: selection.path,
                    driver: driver.driverKind,
                    providerInstanceId: target.instanceId,
                    ...(primaryHome === undefined ? {} : { canonicalHome: primaryHome }),
                    record,
                    existingOwnerThreadId: existingOwner,
                  })
                  .pipe(
                    Effect.orElseSucceed(() => ({
                      _tag: "Skipped" as const,
                      reason: "Could not commit imported chat.",
                    })),
                  );
                if (outcome._tag === "Imported") {
                  importedChatsCount += 1;
                  createdThreadIds.push(outcome.threadId);
                  landingProjectId = projectId;
                  yield* syncUndoState;
                  if (record.requiresLiveNativeHistoryLoad) {
                    yield* importer
                      .importNativeHistory({
                        threadId: outcome.threadId,
                        workspaceRoot: selection.path,
                      })
                      .pipe(Effect.ignore);
                  }
                } else if (outcome._tag === "AlreadyImported") {
                  skippedAlreadyImportedCount += 1;
                } else {
                  failedChatsCount += 1;
                  if (failures.length < PROVIDER_IMPORT_MAX_FAILURES) {
                    failures.push({
                      driver: driver.driverKind,
                      title: record.title || selection.title,
                      reason: outcome.reason,
                      retryable: true,
                    });
                  }
                }
                if (
                  (importedChatsCount + skippedAlreadyImportedCount + failedChatsCount) % 5 ===
                  0
                ) {
                  yield* pushProgress(
                    selection.title,
                    `Importing ${ctx.displayName} · ${importedChatsCount} chats`,
                  );
                }
              }),
            ),
          ).pipe(
            Effect.catch((error: ProviderImportDriverError) =>
              Effect.sync(() => {
                failedChatsCount += 1;
                if (failures.length < PROVIDER_IMPORT_MAX_FAILURES) {
                  failures.push({
                    driver: driver.driverKind,
                    title: selection.title,
                    reason: clampText(error.message, 160),
                    retryable: error.category === "locked" || error.category === "permission",
                  });
                }
              }),
            ),
          );
        }
      }

      // 3. Legacy ACP Registry fallback only when no plugin owns acpRegistry.
      if (
        !driversHandledByPlugin.has("acpRegistry") &&
        isManagedDriverAllowed(policy, ProviderDriverKind.make("acpRegistry"))
      ) {
        for (const live of liveProviders) {
          if (live.driver !== "acpRegistry" || !live.enabled) continue;
          if (!isManagedDriverAllowed(policy, live.driver)) continue;
          if (projectInstanceSet !== null && !projectInstanceSet.has(live.instanceId)) continue;
          if (
            live.nativeSessions?.canList !== true ||
            (live.nativeSessions?.canLoad !== true && live.nativeSessions?.canResume !== true)
          ) {
            continue;
          }
          const managerOpt = yield* acpSessions.sessionManager(live.instanceId).pipe(Effect.option);
          if (Option.isNone(managerOpt)) continue;
          const listed = yield* managerOpt.value.manager
            .listSessions({ cwd: selection.path })
            .pipe(Effect.orElseSucceed(() => ({ sessions: [], nextCursor: null })));
          const sessionFilter =
            selection.sessionIds !== undefined && selection.sessionIds.length > 0
              ? new Set(selection.sessionIds)
              : null;
          for (const session of listed.sessions) {
            if (sessionFilter !== null && !sessionFilter.has(session.sessionId)) continue;
            const importedAcp = yield* acpSessions
              .importSession({
                instanceId: live.instanceId,
                projectId,
                sessionId: session.sessionId,
                ...(session.title === undefined ? {} : { title: session.title }),
                ...(session.updatedAt === undefined ? {} : { updatedAt: session.updatedAt }),
              })
              .pipe(
                Effect.map((value) => ({ _tag: "Ok" as const, value })),
                Effect.catch((cause) => Effect.succeed({ _tag: "Err" as const, cause })),
              );
            if (importedAcp._tag === "Ok") {
              if (importedAcp.value.imported) {
                importedChatsCount += 1;
                createdThreadIds.push(importedAcp.value.threadId);
                landingProjectId = projectId;
                yield* syncUndoState;
              } else {
                skippedAlreadyImportedCount += 1;
              }
            } else {
              failedChatsCount += 1;
              if (failures.length < PROVIDER_IMPORT_MAX_FAILURES) {
                failures.push({
                  driver: live.driver,
                  title: session.title ?? session.sessionId,
                  reason: "Could not import ACP session.",
                  retryable: true,
                });
              }
            }
          }
        }
      }

      completedProjects += 1;
      yield* pushProgress(
        selection.title,
        `${completedProjects} of ${input.projects.length} projects processed`,
      );
    }

    // Apply opt-in non-secret model suggestions additively (never overwriting existing choices).
    if (input.applyModelSuggestionIds && input.applyModelSuggestionIds.length > 0) {
      const suggestionMap = yield* Ref.get(lastSuggestions);
      const currentSettings = yield* settingsService.getSettings;
      const currentFavorites = currentSettings.favorites ?? [];
      const existingFavoriteKeys = new Set(
        currentFavorites.map((fav) => `${fav.provider}\0${fav.model}`),
      );
      const nextFavorites = [...currentFavorites];
      const pendingFavorites: Array<{
        readonly provider: ProviderInstanceId;
        readonly model: string;
      }> = [];
      for (const suggestionId of input.applyModelSuggestionIds) {
        const suggestion = suggestionMap.get(suggestionId);
        if (suggestion === undefined || suggestion.kind !== "favorite_model") continue;
        if (!isManagedDriverAllowed(policy, suggestion.driver)) continue;
        const key = `${suggestion.instanceId}\0${suggestion.modelSlug}`;
        if (existingFavoriteKeys.has(key)) continue;
        existingFavoriteKeys.add(key);
        const fav = {
          provider: suggestion.instanceId,
          model: suggestion.modelSlug,
        };
        nextFavorites.push(fav);
        pendingFavorites.push(fav);
      }
      if (pendingFavorites.length > 0) {
        const updatedSettings = yield* settingsService
          .updateSettings({ favorites: nextFavorites })
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
        if (updatedSettings) {
          addedFavorites.push(...pendingFavorites);
          appliedStateCount += pendingFavorites.length;
          yield* syncUndoState;
        }
      }
    }

    const endedAt = DateTime.formatIso(yield* DateTime.now);
    const completedAtMs = DateTime.toEpochMillis(yield* DateTime.now);
    const canUndo =
      createdThreadIds.length > 0 ||
      createdProjectIds.length > 0 ||
      restoredProjectIds.length > 0 ||
      addedFavorites.length > 0;

    yield* updateJob(jobId, (tracked) => {
      if (tracked.snapshot.phase !== "running") return tracked;
      return {
        ...tracked,
        fiber: null,
        completedAtMs,
        undo: { createdProjectIds, restoredProjectIds, createdThreadIds, addedFavorites },
        snapshot: {
          ...tracked.snapshot,
          phase: "done",
          completedProjects,
          importedProjectsCount,
          importedChatsCount,
          skippedAlreadyImportedCount,
          failedChatsCount,
          appliedStateCount,
          percent: 100,
          currentProjectTitle: null,
          detail: null,
          landingProjectId,
          hasMoreOlderChats,
          canUndo,
          failures: failures.slice(0, PROVIDER_IMPORT_MAX_FAILURES),
          endedAt,
          sequence: ++sequence,
        },
      };
    });
    yield* pruneCompletedJobs();
  });

  const start: ProviderImportService["Service"]["start"] = Effect.fn("ProviderImportService.start")(
    function* (input) {
      const jobId = ProviderImportJobId.make(`import-job:${yield* random.uuidV4()}`);
      const startedAt = DateTime.formatIso(yield* DateTime.now);
      const settings = yield* settingsService.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderImportOperationError({
              reason: "start_failed",
              message: "Could not read server settings.",
              cause,
            }),
        ),
      );
      const instanceIds = [
        ...new Set([
          ...(input.instanceIds ?? []),
          ...input.projects.flatMap((project) => project.instanceIds ?? []),
        ]),
      ];
      const drivers = [
        ...new Set(
          instanceIds.flatMap((id) => {
            const configured = settings.providerInstances[id]?.driver;
            if (configured !== undefined) return [configured];
            const builtIn = BUILT_IN_DRIVERS.find(
              (candidate) => defaultInstanceIdForDriver(candidate.driverKind) === id,
            );
            return builtIn ? [builtIn.driverKind] : [];
          }),
        ),
      ];
      const initialSnapshot: ProviderImportJobSnapshot = {
        jobId,
        phase: "running",
        instanceIds,
        drivers,
        totalProjects: input.projects.length,
        completedProjects: 0,
        importedProjectsCount: 0,
        importedChatsCount: 0,
        skippedAlreadyImportedCount: 0,
        failedChatsCount: 0,
        appliedStateCount: 0,
        percent: input.projects.length === 0 ? 100 : 0,
        currentProjectTitle: input.projects[0]?.title ?? null,
        detail: null,
        error: null,
        landingProjectId: null,
        hasMoreOlderChats: false,
        canUndo: false,
        failures: [],
        startedAt,
        endedAt: null,
        sequence: ++sequence,
      };
      yield* Ref.update(jobs, (current) => {
        const next = new Map(current);
        next.set(jobId, {
          snapshot: initialSnapshot,
          fiber: null,
          undo: {
            createdProjectIds: [],
            restoredProjectIds: [],
            createdThreadIds: [],
            addedFavorites: [],
          },
          undoInProgress: false,
          completedAtMs: null,
        });
        return next;
      });
      yield* publish;

      // Gate job start on storing the fiber handle so `cancel` can never miss a running fiber.
      const readyGate = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkIn(
        Deferred.await(readyGate).pipe(
          Effect.andThen(runJob(jobId, input)),
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.void;
            return Effect.gen(function* () {
              const endedAt = DateTime.formatIso(yield* DateTime.now);
              const completedAtMs = DateTime.toEpochMillis(yield* DateTime.now);
              yield* updateJob(jobId, (tracked) => {
                if (tracked.snapshot.phase !== "running") return tracked;
                return {
                  ...tracked,
                  fiber: null,
                  completedAtMs,
                  snapshot: {
                    ...tracked.snapshot,
                    phase: "failed",
                    error: clampText(
                      "Import failed unexpectedly. Already imported items were kept.",
                      PROVIDER_IMPORT_ERROR_MAX_LENGTH,
                    ),
                    endedAt,
                    sequence: ++sequence,
                  },
                };
              });
              yield* Effect.logWarning("Provider import job failed", { jobId, cause });
            });
          }),
        ),
        jobScope,
      );

      yield* Ref.update(jobs, (current) => {
        const existing = current.get(jobId);
        if (existing === undefined || existing.snapshot.phase !== "running") return current;
        const next = new Map(current);
        next.set(jobId, { ...existing, fiber });
        return next;
      });
      yield* Deferred.succeed(readyGate, undefined);

      return { jobId } satisfies ProviderImportStartResult;
    },
  );

  const cancel: ProviderImportService["Service"]["cancel"] = Effect.fn(
    "ProviderImportService.cancel",
  )(function* ({ jobId }) {
    const endedAt = DateTime.formatIso(yield* DateTime.now);
    const completedAtMs = DateTime.toEpochMillis(yield* DateTime.now);
    const targetFiber = yield* Ref.modify(jobs, (current) => {
      const tracked = current.get(jobId);
      if (tracked === undefined || tracked.snapshot.phase !== "running") {
        return [null, current] as const;
      }
      const next = new Map(current);
      next.set(jobId, {
        ...tracked,
        fiber: null,
        completedAtMs,
        snapshot: {
          ...tracked.snapshot,
          phase: "cancelled",
          currentProjectTitle: null,
          detail: "Import cancelled. Already imported items were kept.",
          canUndo:
            tracked.undo.createdThreadIds.length > 0 ||
            tracked.undo.createdProjectIds.length > 0 ||
            tracked.undo.restoredProjectIds.length > 0 ||
            tracked.undo.addedFavorites.length > 0,
          endedAt,
          sequence: ++sequence,
        },
      });
      return [tracked.fiber ?? "cancelled-no-fiber", next] as const;
    });
    if (targetFiber === null) return false;
    yield* publish;
    if (targetFiber !== "cancelled-no-fiber") {
      yield* Fiber.interrupt(targetFiber);
      // Re-compute canUndo after fiber unwinds in case an in-flight item finished committing.
      yield* updateJob(jobId, (current) => ({
        ...current,
        snapshot: {
          ...current.snapshot,
          canUndo:
            current.undo.createdThreadIds.length > 0 ||
            current.undo.createdProjectIds.length > 0 ||
            current.undo.restoredProjectIds.length > 0 ||
            current.undo.addedFavorites.length > 0,
          sequence: ++sequence,
        },
      }));
    }
    return true;
  });

  const undo: ProviderImportService["Service"]["undo"] = Effect.fn("ProviderImportService.undo")(
    function* ({ jobId }, options) {
      const allowSettingsWrite = options?.allowSettingsWrite ?? true;
      const claim = yield* Ref.modify(jobs, (current) => {
        const tracked = current.get(jobId);
        if (tracked === undefined) return [{ _tag: "NotFound" as const }, current] as const;
        if (
          tracked.snapshot.phase === "running" ||
          !tracked.snapshot.canUndo ||
          tracked.undoInProgress
        ) {
          return [{ _tag: "Unavailable" as const }, current] as const;
        }
        if (tracked.undo.addedFavorites.length > 0 && !allowSettingsWrite) {
          return [{ _tag: "SettingsDenied" as const }, current] as const;
        }
        const next = new Map(current);
        next.set(jobId, { ...tracked, undoInProgress: true });
        return [{ _tag: "Claimed" as const, tracked }, next] as const;
      });
      if (claim._tag === "NotFound") {
        return yield* new ProviderImportOperationError({
          reason: "job_not_found",
          message: "Import job was not found or has expired.",
        });
      }
      if (claim._tag === "Unavailable") {
        return yield* new ProviderImportOperationError({
          reason: "undo_unavailable",
          message: "This import can no longer be undone.",
        });
      }
      if (claim._tag === "SettingsDenied") {
        return yield* new ProviderImportOperationError({
          reason: "settings_write_denied",
          message: "Undoing applied favorite model settings requires settings write permission.",
        });
      }

      const tracked = claim.tracked;
      let removedThreads = 0;
      let keptActiveThreads = 0;
      let removedProjects = 0;
      let revertedStateCount = 0;

      for (const threadId of tracked.undo.createdThreadIds) {
        const records = yield* Effect.option(orchestrator.getThreadRecords(threadId, ["runs"]));
        if (Option.isNone(records)) continue;
        const { thread, runs } = records.value;
        if (thread.deletedAt !== null) continue;
        if (thread.historyOrigin !== "v1_import" || runs.length > 0) {
          keptActiveThreads += 1;
          continue;
        }
        const deleted = yield* orchestrator
          .dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`provider-import:undo:${jobId}:${threadId}`),
            threadId,
          })
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
        if (deleted) {
          yield* runtimes.deleteByThreadId({ threadId }).pipe(Effect.ignore);
          removedThreads += 1;
        }
      }

      for (const projectId of tracked.undo.restoredProjectIds) {
        yield* projectService
          .update({
            commandId: CommandId.make(`provider-import:undo:restore:${jobId}:${projectId}`),
            projectId,
            archived: true,
          })
          .pipe(Effect.ignore);
      }

      for (const projectId of tracked.undo.createdProjectIds) {
        const deletedProject = yield* projectService
          .delete({
            commandId: CommandId.make(`provider-import:undo:project:${jobId}:${projectId}`),
            projectId,
          })
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
        if (deletedProject) removedProjects += 1;
      }

      if (tracked.undo.addedFavorites.length > 0) {
        const currentSettings = yield* settingsService.getSettings.pipe(
          Effect.orElseSucceed(() => null),
        );
        if (currentSettings !== null) {
          const currentFavorites = currentSettings.favorites ?? [];
          const toRemove = new Set(
            tracked.undo.addedFavorites.map((fav) => `${fav.provider}\0${fav.model}`),
          );
          const remaining = currentFavorites.filter(
            (fav) => !toRemove.has(`${fav.provider}\0${fav.model}`),
          );
          const candidateReverted = currentFavorites.length - remaining.length;
          if (candidateReverted > 0) {
            const saved = yield* settingsService.updateSettings({ favorites: remaining }).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            );
            if (saved) {
              revertedStateCount = candidateReverted;
            }
          }
        }
      }

      yield* updateJob(jobId, (current) => ({
        ...current,
        undoInProgress: false,
        snapshot: {
          ...current.snapshot,
          phase: "undone",
          canUndo: false,
          detail: clampText(
            keptActiveThreads > 0
              ? `Undone (${removedThreads} threads removed; ${keptActiveThreads} with new activity kept).`
              : `Undone (${removedThreads} threads removed).`,
            PROVIDER_IMPORT_DETAIL_MAX_LENGTH,
          ),
          sequence: ++sequence,
        },
      }));

      return {
        removedThreads,
        keptActiveThreads,
        removedProjects,
        revertedStateCount,
      } satisfies ProviderImportUndoResult;
    },
  );

  const stream: ProviderImportService["Service"]["stream"] = Stream.callback<
    ReadonlyArray<ProviderImportJobSnapshot>
  >(
    (mailbox) =>
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        Queue.offerUnsafe(mailbox, yield* listSnapshots);
        yield* Stream.fromSubscription(subscription).pipe(
          Stream.runForEach((snapshots) =>
            Effect.sync(() => Queue.offerUnsafe(mailbox, snapshots)),
          ),
          Effect.forkScoped,
        );
      }),
    { bufferSize: 1, strategy: "sliding" },
  );

  return ProviderImportService.of({
    scan,
    listProjectChats,
    start,
    cancel,
    undo,
    stream,
  });
});

export const layer = Layer.effect(ProviderImportService, make);

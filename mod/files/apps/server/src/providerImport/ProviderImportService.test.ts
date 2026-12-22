import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ServerProvider,
  type ServerSettings as ContractServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as AcpRegistrySessions from "../provider/AcpRegistrySessions.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderImportService from "./ProviderImportService.ts";
import { resolveServerProviderImportCapabilities } from "./capabilities.ts";

const timestamp = "2026-09-01T10:00:00.000Z";

function claudeTranscriptLines(
  cwd: string,
  sessionId: string,
  prompt: string,
  createdAt = timestamp,
) {
  return [
    JSON.stringify({
      type: "user",
      sessionId,
      cwd,
      timestamp: createdAt,
      message: { role: "user", content: prompt },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId,
      cwd,
      timestamp: createdAt,
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: `Handled: ${prompt}` }],
      },
    }),
  ].join("\n");
}

function codexTranscriptLines(
  cwd: string,
  sessionId: string,
  prompt: string,
  createdAt = timestamp,
) {
  return [
    JSON.stringify({
      type: "session_meta",
      timestamp: createdAt,
      payload: { id: sessionId, cwd, timestamp: createdAt },
    }),
    JSON.stringify({
      type: "response_item",
      timestamp: createdAt,
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: prompt }],
      },
    }),
    JSON.stringify({
      type: "response_item",
      timestamp: createdAt,
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: `Done: ${prompt}` }],
      },
    }),
  ].join("\n");
}

const snapshotTreeStats = Effect.fn("snapshotTreeStats")(function* (rootDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries: Array<string> = [];
  const walk = (dir: string): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const names = (yield* fs.readDirectory(dir)).toSorted();
      for (const name of names) {
        const full = path.join(dir, name);
        const stat = yield* fs.stat(full);
        const rel = path.relative(rootDir, full);
        const mtime = Option.map(stat.mtime, (date) => date.getTime()).pipe(
          Option.getOrElse(() => 0),
        );
        entries.push(`${rel}:${stat.type}:${stat.size}:${mtime}`);
        if (stat.type === "Directory") {
          yield* walk(full);
        }
      }
    });
  yield* walk(rootDir);
  return entries;
});

interface ServiceTestOptions {
  readonly homeDir: string;
  readonly baseDir: string;
  readonly providerInstances?: ContractServerSettings["providerInstances"];
  readonly liveProviders?: ReadonlyArray<ServerProvider>;
  readonly allowedDrivers?: ReadonlyArray<ProviderDriverKind>;
  /** Projects that already exist when the service starts. */
  readonly existingProjects?: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
    readonly archived?: boolean;
  }>;
}

function makeTestLayer(options: ServiceTestOptions) {
  const sqlite = Layer.fresh(SqlitePersistence.layerMemory);
  const config = ServerConfig.layerTest(options.baseDir, { prefix: "t3-provider-import-test-" });
  const policySummary =
    options.allowedDrivers === undefined
      ? undefined
      : { limits: { providers: { allowedDrivers: options.allowedDrivers } } };
  const settings = ServerSettings.layerTest(
    {
      ...DEFAULT_SERVER_SETTINGS,
      ...(options.providerInstances === undefined
        ? {}
        : { providerInstances: options.providerInstances }),
    },
    policySummary,
  );
  const managedPolicy = ManagedPolicy.layerTest(policySummary);
  const stores = Layer.mergeAll(EventStore.layer, ProjectionStore.layer).pipe(
    Layer.provideMerge(sqlite),
  );
  const eventSink = EventSink.layer.pipe(Layer.provide(stores));
  const runtimes = ProviderSessionRuntime.layer.pipe(Layer.provide(sqlite));
  const idAllocator = IdAllocator.layer;
  const threadCommands = ThreadCommandExecutor.layer;

  type TestProject = {
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
    readonly defaultModelSelection: null;
    readonly scripts: ReadonlyArray<never>;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly deletedAt: string | null;
    readonly archivedAt: string | null;
  };
  const projectsMap = new Map<ProjectId, TestProject>();
  for (const existing of options.existingProjects ?? []) {
    projectsMap.set(existing.id, {
      id: existing.id,
      title: existing.title,
      workspaceRoot: existing.workspaceRoot,
      defaultModelSelection: null,
      scripts: [],
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      archivedAt: existing.archived === true ? timestamp : null,
    });
  }
  const activeProjects = () => [...projectsMap.values()].filter((p) => p.deletedAt === null);

  const projectStore = Layer.mock(ProjectStore.ProjectStoreV2)({
    listShells: () =>
      Effect.sync(() =>
        activeProjects().map((p) => ({
          id: p.id,
          title: p.title,
          workspaceRoot: p.workspaceRoot,
          defaultModelSelection: p.defaultModelSelection,
          scripts: [...p.scripts],
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        })),
      ),
  });

  // The store is read once when the layer is built, so `delete` needs no service of its own.
  const projectService = Layer.unwrap(
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      return Layer.mock(ProjectService.ProjectService)({
        snapshot: Effect.sync(() => ({ projects: activeProjects() })),
        getByWorkspaceRoot: (workspaceRoot) =>
          Effect.sync(() => {
            const found = activeProjects().find(
              (project) => project.workspaceRoot === workspaceRoot,
            );
            return found === undefined ? Option.none() : Option.some(found);
          }),
        getById: (id) =>
          Effect.sync(() => {
            const found = projectsMap.get(id);
            return found === undefined || found.deletedAt !== null
              ? Option.none()
              : Option.some(found);
          }),
        create: (input) =>
          Effect.sync(() => {
            const created: TestProject = {
              id: input.projectId,
              title: input.title,
              workspaceRoot: input.workspaceRoot,
              defaultModelSelection: null,
              scripts: [],
              createdAt: timestamp,
              updatedAt: timestamp,
              deletedAt: null,
              archivedAt: null,
            };
            projectsMap.set(input.projectId, created);
            return created;
          }),
        update: (input) =>
          Effect.gen(function* () {
            const found = projectsMap.get(input.projectId);
            if (!found || found.deletedAt !== null) {
              return yield* Effect.fail("Project not found" as never);
            }
            const updated: TestProject = {
              ...found,
              updatedAt: timestamp,
              archivedAt:
                input.archived === undefined ? found.archivedAt : input.archived ? timestamp : null,
            };
            projectsMap.set(input.projectId, updated);
            return updated;
          }),
        delete: (input) =>
          Effect.gen(function* () {
            const shell = yield* projections
              .getShellSnapshot({ projectId: input.projectId })
              .pipe(Effect.orDie);
            if (shell.threads.length > 0 || shell.archivedThreads.length > 0) {
              return yield* Effect.fail("Project not empty" as never);
            }
            const found = projectsMap.get(input.projectId);
            if (!found || found.deletedAt !== null) {
              return yield* Effect.fail("Project not found" as never);
            }
            const deleted: TestProject = { ...found, updatedAt: timestamp, deletedAt: timestamp };
            projectsMap.set(input.projectId, deleted);
            return deleted;
          }),
      });
    }),
  ).pipe(Layer.provide(stores));

  // The stores are read once when the layer is built, so no method needs a service of its own.
  const orchestrator = Layer.unwrap(
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sink = yield* EventSink.EventSinkV2;
      return Layer.mock(Orchestrator.OrchestratorV2)({
        getThreadRecords: (threadId, include) =>
          projections
            .getThreadRecords(threadId, include)
            .pipe(
              Effect.mapError(
                (cause) => new Orchestrator.OrchestratorProjectionError({ threadId, cause }),
              ),
            ),
        dispatch: (command) =>
          Effect.gen(function* () {
            if (command.type !== "thread.delete") {
              return { sequence: 1, storedEvents: [] };
            }
            const { thread } = yield* projections.getThreadRecords(command.threadId, []);
            const now = DateTime.makeUnsafe(timestamp);
            yield* sink.write({
              threadId: command.threadId,
              events: [
                {
                  id: EventId.make(`test:delete:${command.commandId}`),
                  type: "thread.deleted",
                  threadId: command.threadId,
                  occurredAt: now,
                  payload: { ...thread, deletedAt: now, updatedAt: now },
                },
              ],
            });
            return { sequence: 1, storedEvents: [] };
          }).pipe(Effect.orDie),
      });
    }),
  ).pipe(Layer.provide(Layer.merge(stores, eventSink)));

  const liveProviders: ReadonlyArray<ServerProvider> = options.liveProviders ?? [];
  const providerRegistry = Layer.mock(ProviderRegistry.ProviderRegistry)({
    getProviders: Effect.succeed(liveProviders),
  });
  const providerInstanceRegistry = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
    getInstance: () => Effect.succeed(undefined),
  });
  const acpSessions = Layer.mock(AcpRegistrySessions.AcpRegistrySessions)({
    sessionManager: () => Effect.fail("no acp" as never),
    importSession: () => Effect.fail("no acp" as never),
  });
  const adapterRegistry = Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
    getByInstanceId: () => Effect.fail("no adapter" as never),
  });

  let nextByte = 1;
  const testRandom = Layer.succeed(
    SecureRandom.SecureRandom,
    SecureRandom.make((size) => {
      const bytes = new Uint8Array(size);
      bytes.fill(nextByte++ & 0xff);
      return bytes;
    }),
  );

  const baseEnv = Layer.mergeAll(
    NodeServices.layer,
    testRandom,
    config,
    settings,
    managedPolicy,
    stores,
    projectStore,
    eventSink,
    runtimes,
    idAllocator,
    threadCommands,
    projectService,
    orchestrator,
    providerRegistry,
    providerInstanceRegistry,
    acpSessions,
    adapterRegistry,
  );

  const scannerLayer = AgentSessionScanner.layer.pipe(Layer.provide(baseEnv));
  const importerLayer = AgentSessionImporter.layer.pipe(
    Layer.provide(Layer.merge(baseEnv, scannerLayer)),
  );
  const serviceLayer = ProviderImportService.layer.pipe(
    Layer.provide(Layer.mergeAll(baseEnv, scannerLayer, importerLayer)),
  );

  return Layer.mergeAll(baseEnv, scannerLayer, importerLayer, serviceLayer).pipe(
    Layer.provide(Layer.succeed(HostProcess.HomeDirectory, options.homeDir)),
    Layer.provide(Layer.succeed(HostProcess.Environment, {})),
  );
}

describe("ProviderImportService", () => {
  it.effect("resolves static and probed import capabilities consistently", () =>
    Effect.sync(() => {
      const claude = resolveServerProviderImportCapabilities({
        driver: ProviderDriverKind.make("claudeAgent"),
        nativeSessions: undefined,
      });
      expect(claude).toMatchObject({
        passiveDiscovery: true,
        chatResumability: "native",
        discoversSkillsInventory: true,
      });
      const acpLoadable = resolveServerProviderImportCapabilities({
        driver: ProviderDriverKind.make("acpRegistry"),
        nativeSessions: { canList: true, canLoad: true, canResume: false, canDelete: false },
      });
      expect(acpLoadable).toMatchObject({
        passiveDiscovery: false,
        liveSessionListing: true,
        chatResumability: "native",
      });
      const openDesign = resolveServerProviderImportCapabilities({
        driver: ProviderDriverKind.make("openDesign"),
        nativeSessions: undefined,
      });
      expect(openDesign).toBeUndefined();
    }),
  );

  it.effect(
    "passively discovers enabled and disabled providers, detects shared homes, imports idempotently, preserves source mtimes, and supports safe Undo",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-prov-import-" });
        const homeDir = path.join(tempRoot, "home");
        const baseDir = path.join(tempRoot, "base");
        const repoDir = path.join(tempRoot, "workspace-alpha");
        const claudeHome = path.join(homeDir, ".claude");
        const codexHome = path.join(homeDir, ".codex");
        const claudeProjDir = path.join(claudeHome, "projects", "alpha");
        const claudeSkillDir = path.join(claudeHome, "skills", "refactor-helper");
        const codexSessionsDir = path.join(codexHome, "sessions", "2026", "09", "01");

        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.makeDirectory(claudeProjDir, { recursive: true });
        yield* fs.makeDirectory(claudeSkillDir, { recursive: true });
        yield* fs.makeDirectory(codexSessionsDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(claudeSkillDir, "SKILL.md"),
          "---\nname: refactor-helper\n---\n# Helper\n",
        );
        yield* fs.writeFileString(
          path.join(claudeProjDir, "11111111-1111-4111-8111-111111111111.jsonl"),
          claudeTranscriptLines(repoDir, "11111111-1111-4111-8111-111111111111", "Refactor parser"),
        );
        yield* fs.writeFileString(
          path.join(claudeProjDir, "22222222-2222-4222-8222-222222222222.jsonl"),
          claudeTranscriptLines(repoDir, "22222222-2222-4222-8222-222222222222", "Add tests"),
        );
        yield* fs.writeFileString(
          path.join(codexSessionsDir, "rollout-1.jsonl"),
          codexTranscriptLines(repoDir, "codex-s1", "Fix build"),
        );

        const beforeHomeStats = yield* snapshotTreeStats(homeDir);

        const layer = makeTestLayer({
          homeDir,
          baseDir,
          liveProviders: [
            {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              driver: ProviderDriverKind.make("claudeAgent"),
              displayName: "Claude Code",
              enabled: true,
              installed: true,
              version: "1.0.0",
              status: "ready",
              auth: { status: "authenticated" },
              checkedAt: timestamp,
              models: [],
              skills: [
                {
                  name: "refactor-helper",
                  path: path.join(claudeSkillDir, "SKILL.md"),
                  scope: "user",
                  enabled: true,
                },
              ],
            } as unknown as ServerProvider,
          ],
          providerInstances: {
            [ProviderInstanceId.make("claudeAgent")]: {
              driver: ProviderDriverKind.make("claudeAgent"),
              enabled: true,
              config: { homePath: claudeHome },
            },
            // Second Claude instance pointing at the SAME home -> should be flagged as shared-home duplicate.
            [ProviderInstanceId.make("claudeAgent_work")]: {
              driver: ProviderDriverKind.make("claudeAgent"),
              enabled: true,
              displayName: "Claude Work",
              config: { homePath: claudeHome },
            },
            // Codex is explicitly disabled in settings, yet its default home has history -> passive discovery!
            [ProviderInstanceId.make("codex")]: {
              driver: ProviderDriverKind.make("codex"),
              enabled: false,
              config: { homePath: codexHome },
            },
          },
        });

        yield* Effect.gen(function* () {
          const service = yield* ProviderImportService.ProviderImportService;
          const projections = yield* ProjectionStore.ProjectionStoreV2;
          const projectStore = yield* ProjectStore.ProjectStoreV2;
          const sink = yield* EventSink.EventSinkV2;

          // 1. Scan detects enabled Claude, shared-home Claude Work, disabled Codex, AND skills inventory.
          const scan = yield* service.scan({
            windowDays: null,
            includeDetectedDisabled: true,
            includeLiveProbe: false,
          });
          const claudeSource = scan.sources.find((s) => s.instanceId === "claudeAgent");
          const claudeWorkSource = scan.sources.find((s) => s.instanceId === "claudeAgent_work");
          const codexSource = scan.sources.find((s) => s.instanceId === "codex");

          expect(claudeSource?.enabled).toBe(true);
          expect(claudeSource?.chatCount).toBe(2);
          expect(claudeWorkSource?.sharedHomeWithInstanceId).toBe(
            ProviderInstanceId.make("claudeAgent"),
          );
          expect(codexSource?.enabled).toBe(false);
          expect(codexSource?.chatCount).toBe(1);
          expect(claudeSource?.inventory.some((item) => item.name === "refactor-helper")).toBe(
            true,
          );

          // 2. Paginated per-project chat listing works without bloating scan payloads.
          const listed = yield* service.listProjectChats({
            workspaceRoot: repoDir,
            instanceIds: [ProviderInstanceId.make("claudeAgent")],
            windowDays: null,
            limit: 1,
          });
          expect(listed.chats).toHaveLength(1);
          expect(listed.nextCursor).not.toBeNull();
          const page2 = yield* service.listProjectChats({
            workspaceRoot: repoDir,
            instanceIds: [ProviderInstanceId.make("claudeAgent")],
            windowDays: null,
            limit: 1,
            cursor: listed.nextCursor ?? undefined,
          });
          expect(page2.chats).toHaveLength(1);
          expect(page2.chats[0]?.sessionId).not.toBe(listed.chats[0]?.sessionId);

          // 3. Start import for Claude sessions on workspace-alpha and wait for terminal snapshot.
          const started = yield* service.start({
            windowDays: null,
            instanceIds: [ProviderInstanceId.make("claudeAgent")],
            projects: [
              {
                path: repoDir,
                title: "workspace-alpha",
                instanceIds: [ProviderInstanceId.make("claudeAgent")],
              },
            ],
          });

          const doneSnapshot = yield* service.stream.pipe(
            Stream.map((snapshots) => snapshots.find((item) => item.jobId === started.jobId)),
            Stream.filter(
              (snapshot): snapshot is NonNullable<typeof snapshot> =>
                snapshot !== undefined && snapshot.phase !== "running",
            ),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );

          expect(doneSnapshot.phase).toBe("done");
          expect(doneSnapshot.importedProjectsCount).toBe(1);
          expect(doneSnapshot.importedChatsCount).toBe(2);
          expect(doneSnapshot.canUndo).toBe(true);
          expect(doneSnapshot.landingProjectId).not.toBeNull();

          const landingProjectId = doneSnapshot.landingProjectId as ProjectId;
          const afterImportShell = yield* projections.getShellSnapshot({
            projectId: landingProjectId,
          });
          expect(afterImportShell.threads).toHaveLength(2);

          // 4. Re-running the exact same import is idempotent (0 new chats, 2 already imported).
          const rerun = yield* service.start({
            windowDays: null,
            instanceIds: [ProviderInstanceId.make("claudeAgent")],
            projects: [
              {
                path: repoDir,
                title: "workspace-alpha",
                projectId: landingProjectId,
                instanceIds: [ProviderInstanceId.make("claudeAgent")],
              },
            ],
          });
          const rerunSnapshot = yield* service.stream.pipe(
            Stream.map((snapshots) => snapshots.find((item) => item.jobId === rerun.jobId)),
            Stream.filter(
              (snapshot): snapshot is NonNullable<typeof snapshot> =>
                snapshot !== undefined && snapshot.phase !== "running",
            ),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
          expect(rerunSnapshot.phase).toBe("done");
          expect(rerunSnapshot.importedChatsCount).toBe(0);
          expect(rerunSnapshot.skippedAlreadyImportedCount).toBe(2);

          // 5. Simulate user activity (a new run) on ONE imported thread, then Undo first job:
          //    active thread is kept, untouched thread is deleted, project stays because 1 thread remains!
          const activeThreadId = afterImportShell.threads[0]!.id as ThreadId;
          const now = DateTime.makeUnsafe(timestamp);
          const testRunId = RunId.make("run:test:1");
          const testNodeId = NodeId.make("node:test:1");
          yield* sink.write({
            threadId: activeThreadId,
            events: [
              {
                id: EventId.make("test:run-created:1"),
                type: "run.created",
                threadId: activeThreadId,
                runId: testRunId,
                nodeId: testNodeId,
                driver: ProviderDriverKind.make("claudeAgent"),
                providerInstanceId: ProviderInstanceId.make("claudeAgent"),
                occurredAt: now,
                payload: {
                  id: testRunId,
                  threadId: activeThreadId,
                  ordinal: 1,
                  providerInstanceId: ProviderInstanceId.make("claudeAgent"),
                  modelSelection: {
                    instanceId: ProviderInstanceId.make("claudeAgent"),
                    model: "claude-sonnet-4-5",
                  },
                  providerThreadId: null,
                  userMessageId: MessageId.make("message:run:test:1"),
                  rootNodeId: testNodeId,
                  activeAttemptId: null,
                  status: "completed",
                  requestedAt: now,
                  startedAt: now,
                  completedAt: now,
                  checkpointId: null,
                  contextHandoffId: null,
                },
              },
            ],
          });

          const undoResult = yield* service.undo({ jobId: started.jobId });
          expect(undoResult.removedThreads).toBe(1);
          expect(undoResult.keptActiveThreads).toBe(1);
          expect(undoResult.removedProjects).toBe(0);

          const remainingShell = yield* projections.getShellSnapshot({
            projectId: landingProjectId,
          });
          expect(remainingShell.threads).toHaveLength(1);
          expect(remainingShell.threads[0]?.id).toBe(activeThreadId);
          const projectsLeft = yield* projectStore.listShells();
          expect(projectsLeft.some((p) => p.id === landingProjectId)).toBe(true);

          const restored = yield* service.start({
            windowDays: null,
            instanceIds: [ProviderInstanceId.make("claudeAgent")],
            projects: [
              {
                path: repoDir,
                title: "workspace-alpha",
                projectId: landingProjectId,
                instanceIds: [ProviderInstanceId.make("claudeAgent")],
              },
            ],
          });
          const restoredSnapshot = yield* service.stream.pipe(
            Stream.map((snapshots) => snapshots.find((item) => item.jobId === restored.jobId)),
            Stream.filter(
              (snapshot): snapshot is NonNullable<typeof snapshot> =>
                snapshot !== undefined && snapshot.phase !== "running",
            ),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
          expect(restoredSnapshot.phase).toBe("done");
          expect(restoredSnapshot.importedChatsCount).toBe(1);
          expect(restoredSnapshot.skippedAlreadyImportedCount).toBe(1);
          const restoredShell = yield* projections.getShellSnapshot({
            projectId: landingProjectId,
          });
          expect(restoredShell.threads).toHaveLength(2);
        }).pipe(Effect.provide(layer));

        // 6. Source harness directory is 100% untouched (identical files, sizes, and mtimes).
        const afterHomeStats = yield* snapshotTreeStats(homeDir);
        expect(afterHomeStats).toEqual(beforeHomeStats);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "brings an archived project back when importing into it, and archives it again on undo",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-prov-archived-" });
        const homeDir = path.join(tempRoot, "home");
        const baseDir = path.join(tempRoot, "base");
        const repoDir = path.join(tempRoot, "old-repo");
        const claudeProjDir = path.join(homeDir, ".claude", "projects", "p");
        yield* fs.makeDirectory(repoDir, { recursive: true });
        yield* fs.makeDirectory(claudeProjDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(claudeProjDir, "33333333-3333-4333-8333-333333333333.jsonl"),
          claudeTranscriptLines(repoDir, "33333333-3333-4333-8333-333333333333", "Old work"),
        );
        const archivedId = ProjectId.make("project-archived-1");
        const claude = ProviderInstanceId.make("claudeAgent");
        const layer = makeTestLayer({
          homeDir,
          baseDir,
          existingProjects: [
            { id: archivedId, title: "old-repo", workspaceRoot: repoDir, archived: true },
          ],
          providerInstances: {
            [claude]: {
              driver: ProviderDriverKind.make("claudeAgent"),
              enabled: true,
              config: { homePath: path.join(homeDir, ".claude") },
            },
          },
        });

        yield* Effect.gen(function* () {
          const service = yield* ProviderImportService.ProviderImportService;
          const projectService = yield* ProjectService.ProjectService;
          const archivedAt = () =>
            projectService
              .getById(archivedId)
              .pipe(
                Effect.map((found) =>
                  Option.isSome(found) ? (found.value.archivedAt ?? null) : "missing",
                ),
              );

          const scan = yield* service.scan({
            windowDays: null,
            includeDetectedDisabled: true,
            includeLiveProbe: false,
          });
          const candidate = scan.projects.find((project) => project.path === repoDir);
          expect(candidate?.alreadyImported).toBe(true);
          expect(candidate?.archived).toBe(true);
          expect(yield* archivedAt()).not.toBeNull();

          const started = yield* service.start({
            windowDays: null,
            instanceIds: [claude],
            projects: [
              { path: repoDir, title: "old-repo", projectId: archivedId, instanceIds: [claude] },
            ],
          });
          const done = yield* service.stream.pipe(
            Stream.map((snapshots) => snapshots.find((item) => item.jobId === started.jobId)),
            Stream.filter(
              (snapshot): snapshot is NonNullable<typeof snapshot> =>
                snapshot !== undefined && snapshot.phase !== "running",
            ),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
          expect(done.phase).toBe("done");
          expect(done.importedChatsCount).toBe(1);
          expect(done.canUndo).toBe(true);
          expect(yield* archivedAt()).toBeNull();

          yield* service.undo({ jobId: started.jobId });
          expect(yield* archivedAt()).not.toBeNull();
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("respects managed policy allowedDrivers during passive discovery", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-prov-policy-" });
      const homeDir = path.join(tempRoot, "home");
      const baseDir = path.join(tempRoot, "base");
      const repoDir = path.join(tempRoot, "repo-policy");
      const claudeProjDir = path.join(homeDir, ".claude", "projects", "p");
      const codexSessionsDir = path.join(homeDir, ".codex", "sessions", "2026", "09", "01");

      yield* fs.makeDirectory(repoDir, { recursive: true });
      yield* fs.makeDirectory(claudeProjDir, { recursive: true });
      yield* fs.makeDirectory(codexSessionsDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(claudeProjDir, "s1.jsonl"),
        claudeTranscriptLines(repoDir, "c1", "Hello Claude"),
      );
      yield* fs.writeFileString(
        path.join(codexSessionsDir, "r1.jsonl"),
        codexTranscriptLines(repoDir, "x1", "Hello Codex"),
      );

      const layer = makeTestLayer({
        homeDir,
        baseDir,
        allowedDrivers: [ProviderDriverKind.make("codex")],
        providerInstances: {
          [ProviderInstanceId.make("claudeAgent")]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            enabled: true,
            config: { homePath: path.join(homeDir, ".claude") },
          },
          [ProviderInstanceId.make("codex")]: {
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            config: { homePath: path.join(homeDir, ".codex") },
          },
        },
      });

      yield* Effect.gen(function* () {
        const service = yield* ProviderImportService.ProviderImportService;
        const scan = yield* service.scan({
          windowDays: null,
          includeDetectedDisabled: true,
          includeLiveProbe: false,
        });
        expect(scan.sources.map((s) => s.driver)).toEqual([ProviderDriverKind.make("codex")]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

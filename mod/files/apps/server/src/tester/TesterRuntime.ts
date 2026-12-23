/**
 * The one Tester behind the panel and the agent's `tester` tool, and the way from a thread id to
 * what a test needs from the rest of the server.
 */
import { TesterError, ThreadId, type ModelSelection, type TesterNotice } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as ServerConfig from "../config.ts";
import { offerTesterTool } from "../mcp/McpInvocationContext.ts";
import * as DesktopControl from "../desktop/DesktopControl.ts";
import * as DeviceService from "../device/DeviceService.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import * as ServerBrowser from "../preview/ServerBrowser.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGenerators from "../textGeneration/TextGenerators.ts";
import * as FileSystem from "effect/FileSystem";
import { AgentTests, billingFromAuth, type Billing } from "./AgentTests.ts";
import { noticeFor } from "./TesterNotices.ts";
import { TesterService } from "./TesterService.ts";
import type { TesterHostBridge } from "./types.ts";
import { createWsTesterHostBridge } from "./wsHostBridge.ts";

export const testerError = (error: unknown) =>
  new TesterError({
    detail: error instanceof Error ? error.message : "Juryrigg could not complete this request.",
  });

export class TesterRuntime extends Context.Service<
  TesterRuntime,
  {
    readonly tester: TesterService;
    readonly agentTests: AgentTests;
    /** `managesProviders` is whether whoever asked may also change providers. */
    readonly hostFor: (
      threadId: ThreadId,
      options: { readonly managesProviders: boolean },
    ) => Effect.Effect<TesterHostBridge, TesterError>;
    /** Calls back with every thread's notice whenever one changes, starting now. */
    readonly watchNotices: (listener: (notices: ReadonlyArray<TesterNotice>) => void) => () => void;
  }
>()("t3/tester/TesterRuntime") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const projectService = yield* ProjectService.ProjectService;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const serverBrowser = yield* ServerBrowser.ServerBrowser;
  const portDiscovery = yield* PortScanner.PortDiscovery;
  const deviceService = yield* DeviceService.DeviceService;
  const desktop = yield* Effect.serviceOption(DesktopControl.DesktopControl);
  const checkpointStore = yield* Effect.serviceOption(CheckpointStore.CheckpointStore);
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
  const intakeContext = yield* Effect.context<
    | ThreadManagementService.ThreadManagementService
    | ThreadLaunchService.ThreadLaunchService
    | FileSystem.FileSystem
    | ServerConfig.ServerConfig
    | ServerSettings.ServerSettingsService
    | DocumentText.DocumentText
  >();
  const runEffect = Effect.runPromiseWith(yield* Effect.context<never>());
  const appTester = () => readOmnitrixServerConfig(config.stateDir).modules.appTester;

  const tester = new TesterService(config.stateDir, () => appTester().enabled);
  offerTesterTool(() => appTester().enabled && appTester().agentTests);
  tester.store.keepRecordingDays = () =>
    ({ all: null, month: 30, week: 7 })[appTester().keepRecordings];
  tester.store.sweepRecordings(yield* Clock.currentTimeMillis);
  yield* Effect.addFinalizer(() => Effect.promise(() => tester.shutdown()));

  const billing = (model: ModelSelection): Promise<Billing> =>
    runEffect(
      Effect.gen(function* () {
        // A model API added in Settings is billed by the call.
        if (yield* textGenerators.runner(model.instanceId)) return "paid" as const;
        const instance = yield* providerInstances.getInstance(model.instanceId);
        if (!instance) return "unknown" as const;
        return billingFromAuth((yield* instance.snapshot.getSnapshot).auth);
      }),
    );

  const agentTests = new AgentTests(tester, {
    enabled: () => appTester().enabled && appTester().agentTests,
    billing,
    newId: () => NodeCrypto.randomUUID(),
  });

  const hostFor = Effect.fn("TesterRuntime.hostFor")(function* (
    threadId: ThreadId,
    options: { readonly managesProviders: boolean },
  ) {
    const thread = yield* threadManagement
      .getThreadShell(threadId)
      .pipe(Effect.mapError(testerError));
    if (thread === null) return yield* new TesterError({ detail: "Thread unavailable." });
    const project = yield* projectService
      .getById(thread.projectId)
      .pipe(Effect.mapError(testerError));
    if (Option.isNone(project)) return yield* new TesterError({ detail: "Project unavailable." });
    return createWsTesterHostBridge({
      cwd: thread.worktreePath ?? project.value.workspaceRoot,
      workspaceRoot: project.value.workspaceRoot,
      worktreePath: thread.worktreePath,
      projectId: thread.projectId,
      threadId,
      modelSelection: thread.modelSelection,
      attachmentsDir: config.attachmentsDir,
      textGenerators,
      desktopLiveAvailable: config.mode === "desktop" && appTester().desktopLiveView,
      managesProviders: options.managesProviders,
      serverBrowser,
      portDiscovery,
      deviceService,
      desktop: Option.getOrUndefined(desktop),
      desktopControlEnabled: readOmnitrixServerConfig(config.stateDir).modules.desktopControl
        .enabled,
      checkpointStore,
      serverSettings,
      providerInstances,
      runEffect: (effect, signal) => runEffect(effect, signal ? { signal } : undefined),
      getThreadStatus: (id) =>
        runEffect(
          threadManagement.getThreadShell(id).pipe(
            Effect.map((shell) => ({
              activeRunId: shell?.activeRunId ?? null,
              pendingRequestCount: shell?.pendingRuntimeRequest ? 1 : 0,
            })),
            Effect.orElseSucceed(() => ({ activeRunId: null, pendingRequestCount: 0 })),
          ),
        ),
      dispatchMessage: (message) =>
        runEffect(
          startup.enqueueCommand(
            ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                threadId: message.threadId,
                commandId: message.commandId,
                messageId: message.messageId,
                text: message.text,
                attachments: [],
                ...(message.modelSelection ? { modelSelection: message.modelSelection } : {}),
                dispatchMode: { type: "queue_after_active" },
                createdBy: "user",
                creationSource: "web",
              },
              { managesProviders: message.managesProviders },
            ).pipe(Effect.provide(intakeContext)),
          ),
        ).then(() => {}),
      // The tester watches the app in this checkout, so the fixes have to land here too.
      launchFixThread: (launch) =>
        runEffect(
          startup.enqueueCommand(
            ThreadMessageIntake.launchThread({
              commandId: launch.commandId,
              projectId: thread.projectId,
              title: "Fix bugs found by Juryrigg",
              modelSelection: launch.modelSelection,
              runtimeMode: thread.runtimeMode,
              interactionMode: "default",
              workspaceStrategy: thread.worktreePath
                ? { type: "existing_worktree", worktreePath: thread.worktreePath }
                : { type: "root" },
              initialMessage: {
                messageId: launch.messageId,
                text: launch.text,
                attachments: [],
              },
              createdBy: "user",
              creationSource: "web",
            }).pipe(Effect.provide(intakeContext)),
          ),
        ).then((launched) => {
          tester.rememberFixThread(launched.threadId);
          return launched.threadId;
        }),
    });
  });

  // Each thread's latest word, kept so a window that opens mid-run hears about it.
  const notices = new Map<string, TesterNotice>();
  const listeners = new Set<(all: ReadonlyArray<TesterNotice>) => void>();
  const all = () => {
    const asking = agentTests.asking();
    const threads = new Set(asking.map((notice) => notice.threadId));
    return [...asking, ...[...notices.values()].filter((n) => !threads.has(n.threadId))];
  };
  const announce = () => {
    const current = all();
    for (const listener of listeners) listener(current);
  };
  const clock = yield* Clock.Clock;
  const stopWatchingState = tester.onState((threadId, state) => {
    const next = noticeFor(
      threadId,
      state,
      agentTests.billingOf(threadId),
      clock.currentTimeMillisUnsafe(),
    );
    const previous = notices.get(threadId);
    // Most states change nothing outside the panel.
    if (JSON.stringify(previous ?? null) === JSON.stringify(next)) return;
    if (next) notices.set(threadId, next);
    else notices.delete(threadId);
    announce();
  });
  const stopWatchingAsks = agentTests.onChange(announce);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      stopWatchingState();
      stopWatchingAsks();
    }),
  );

  return TesterRuntime.of({
    tester,
    agentTests,
    hostFor,
    watchNotices: (listener) => {
      listeners.add(listener);
      listener(all());
      return () => listeners.delete(listener);
    },
  });
});

export const layer = Layer.effect(TesterRuntime, make);

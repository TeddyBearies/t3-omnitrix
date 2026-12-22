import { spawnSync } from "node:child_process";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  AuthProvidersManageScope,
  CheckpointRef,
  CommandId,
  MessageId,
  TesterError,
  type ModelSelection,
  type ProjectId,
  type ThreadId,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import type * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import type * as DeviceService from "../device/DeviceService.ts";
import type * as PortScanner from "../preview/PortScanner.ts";
import type * as ServerBrowser from "../preview/ServerBrowser.ts";
import type * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type * as ServerSettings from "../serverSettings.ts";
import type {
  AdapterProbeContext,
  TesterHostBridge,
  VlmMessageRequest,
  VlmMessageResponse,
} from "./types.ts";
import { sleepAbortable } from "./LoopController.ts";

export interface WsTesterBridgeDeps {
  readonly cwd: string;
  readonly workspaceRoot: string;
  readonly worktreePath: string | null;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly modelSelection: ModelSelection;
  readonly desktopLiveAvailable: boolean;
  readonly managesProviders: boolean;
  readonly serverBrowser: ServerBrowser.ServerBrowser["Service"];
  readonly portDiscovery: PortScanner.PortDiscovery["Service"];
  readonly deviceService: DeviceService.DeviceService["Service"];
  readonly checkpointStore: Option.Option<CheckpointStore.CheckpointStore["Service"]>;
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly providerInstances: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"];
  readonly runEffect: <A, E>(eff: Effect.Effect<A, E>, signal?: AbortSignal) => Promise<A>;
  readonly getThreadStatus: (
    threadId: ThreadId,
  ) => Promise<{
    readonly activeRunId: string | null;
    readonly pendingRequestCount: number;
  }>;
  readonly dispatchMessage: (input: {
    readonly threadId: ThreadId;
    readonly commandId: CommandId;
    readonly messageId: MessageId;
    readonly text: string;
    readonly managesProviders: boolean;
  }) => Promise<void>;
}

/**
 * Connects `TesterService` cleanly to T3 Code's native server services without
 * bloating `apps/server/src/ws.ts`.
 */
export function createWsTesterHostBridge(deps: WsTesterBridgeDeps): TesterHostBridge {
  const isIsolatedWorktree =
    Boolean(deps.worktreePath) && deps.worktreePath !== deps.workspaceRoot;

  const collectKnownSecrets = (): string[] => {
    const secrets: string[] = [];
    for (const [k, v] of Object.entries(process.env)) {
      if (
        v &&
        v.length >= 8 &&
        /(key|token|secret|password|passwd|auth|cookie|credential)/i.test(k)
      ) {
        secrets.push(v);
      }
    }
    return secrets.slice(0, 40);
  };

  return {
    cwd: deps.cwd,
    projectId: deps.projectId,
    threadId: deps.threadId,
    worktreePath: deps.worktreePath,
    isIsolatedWorktree,
    desktopLiveAvailable: deps.desktopLiveAvailable,

    openServerBrowser(opts) {
      if (!deps.serverBrowser.openTester) {
        return Promise.reject(new Error("Live server browser is unavailable in this environment."));
      }
      return deps.serverBrowser.openTester(deps.threadId, opts.runId, {
        width: opts.width,
        height: opts.height,
        ...(opts.browserProfileId ? { browserProfileId: opts.browserProfileId } : {}),
      });
    },

    async askModel(request: VlmMessageRequest, signal: AbortSignal): Promise<VlmMessageResponse> {
      const prompt = [
        request.systemPrompt,
        "",
        request.userPrompt,
      ].join("\n");

      const text = await deps.runEffect(
        Effect.gen(function* () {
          const settings = yield* deps.serverSettings.getSettings;
          const instance = yield* deps.providerInstances.getInstance(deps.modelSelection.instanceId);
          if (
            !instance?.enabled ||
            !resolveProjectProviderInstanceEnabled(
              settings,
              deps.projectId,
              deps.modelSelection.instanceId,
            )
          ) {
            return yield* new TesterError({
              detail: "Select an enabled model for this thread to run AI-guided Vision tests.",
            });
          }
          const response = yield* instance.textGeneration.generateTranscriptionPostProcessing({
            cwd: deps.cwd,
            modelSelection: deps.modelSelection,
            prompt,
          });
          return response.transcription;
        }).pipe(Effect.timeout("45 seconds")),
        signal,
      );

      // Conservative token cost estimate based on prompt + response chars
      const approxTokens = Math.ceil((prompt.length + text.length) / 4);
      const estimatedCostUsd = Number(((approxTokens / 1_000_000) * 3.0).toFixed(5));
      return {
        text,
        estimatedCostUsd,
        usedVision: Boolean(request.imageBase64),
      };
    },

    async dispatchFixTurn(input) {
      await deps.dispatchMessage({
        threadId: deps.threadId,
        commandId: CommandId.make(input.commandId),
        messageId: MessageId.make(input.commandId),
        text: input.text,
        managesProviders: deps.managesProviders,
      });
      return {
        targetThreadId: deps.threadId,
        alreadyDispatched: false,
      };
    },

    async isThreadBusy(): Promise<boolean> {
      const status = await deps.getThreadStatus(deps.threadId).catch(() => ({
        activeRunId: null,
        pendingRequestCount: 0,
      }));
      return status.activeRunId !== null;
    },

    async hasPendingApprovalRequest(): Promise<boolean> {
      const status = await deps.getThreadStatus(deps.threadId).catch(() => ({
        activeRunId: null,
        pendingRequestCount: 0,
      }));
      return status.pendingRequestCount > 0;
    },

    async waitForFixTurnCompletion(input) {
      const deadline = Date.now() + 10 * 60_000;
      let sawActive = false;
      let wasPaused = false;
      const startGraceEnd = Date.now() + 8_000;

      while (Date.now() < deadline && !input.signal.aborted) {
        const status = await deps.getThreadStatus(input.targetThreadId as ThreadId).catch(() => ({
          activeRunId: null,
          pendingRequestCount: 0,
        }));
        const pendingApproval = status.pendingRequestCount > 0;
        if (pendingApproval !== wasPaused) {
          wasPaused = pendingApproval;
          input.onApprovalPause(pendingApproval);
        }
        if (status.activeRunId !== null) {
          sawActive = true;
        } else if (sawActive || Date.now() > startGraceEnd) {
          if (wasPaused) input.onApprovalPause(false);
          return { completed: true, summary: "Coding agent turn completed." };
        }
        await sleepAbortable(750, input.signal);
      }

      if (wasPaused) input.onApprovalPause(false);
      return {
        completed: false,
        summary: input.signal.aborted ? "Cancelled while waiting for fix turn." : "Timed out waiting for fix turn.",
      };
    },

    async captureCheckpoint(refName: string): Promise<boolean> {
      if (Option.isNone(deps.checkpointStore)) return false;
      return deps
        .runEffect(
          deps.checkpointStore.value
            .captureCheckpoint({
              cwd: deps.cwd,
              checkpointRef: CheckpointRef.make(refName),
            })
            .pipe(Effect.as(true), Effect.catch(() => Effect.succeed(false))),
        )
        .catch(() => false);
    },

    async restoreCheckpoint(refName: string): Promise<boolean> {
      if (Option.isNone(deps.checkpointStore)) return false;
      return deps
        .runEffect(
          deps.checkpointStore.value
            .restoreCheckpoint({
              cwd: deps.cwd,
              checkpointRef: CheckpointRef.make(refName),
              fallbackToHead: false,
            })
            .pipe(Effect.catch(() => Effect.succeed(false))),
        )
        .catch(() => false);
    },

    async diffCheckpoints(fromRef: string, toRef: string): Promise<string> {
      if (Option.isNone(deps.checkpointStore)) return "";
      return deps
        .runEffect(
          deps.checkpointStore.value
            .diffCheckpoints({
              cwd: deps.cwd,
              fromCheckpointRef: CheckpointRef.make(fromRef),
              toCheckpointRef: CheckpointRef.make(toRef),
              ignoreWhitespace: false,
            })
            .pipe(Effect.catch(() => Effect.succeed(""))),
        )
        .catch(() => "");
    },

    async listAuthoredPaths(fromRef: string, toRef: string): Promise<ReadonlyArray<string>> {
      if (Option.isNone(deps.checkpointStore)) return [];
      return deps
        .runEffect(
          deps.checkpointStore.value
            .listAuthoredPaths({
              cwd: deps.cwd,
              fromCheckpointRef: CheckpointRef.make(fromRef),
              toCheckpointRef: CheckpointRef.make(toRef),
            })
            .pipe(
              Effect.map((set) => (set ? [...set] : [])),
              Effect.catch(() => Effect.succeed([] as string[])),
            ),
        )
        .catch(() => []);
    },

    async getGitDiff() {
      const statusRes = spawnSync("git", ["status", "--porcelain=v1"], {
        cwd: deps.cwd,
        encoding: "utf8",
        windowsHide: true,
      });
      const touchedFiles: string[] = [];
      if (statusRes.status === 0 && statusRes.stdout) {
        for (const line of statusRes.stdout.split("\n")) {
          if (line.length < 4) continue;
          const p = line.slice(3).trim().replace(/^"|"$/g, "");
          if (p) touchedFiles.push(p);
        }
      }
      const diffRes = spawnSync("git", ["diff", "--stat"], {
        cwd: deps.cwd,
        encoding: "utf8",
        windowsHide: true,
      });
      return {
        diffText: diffRes.status === 0 ? (diffRes.stdout ?? "").slice(0, 4000) : "",
        touchedFiles: touchedFiles.slice(0, 24),
      };
    },

    async probeContext(): Promise<AdapterProbeContext> {
      const discoveredPorts: Array<AdapterProbeContext["discoveredPorts"][number]> = [];
      const scanned = await deps
        .runEffect(deps.portDiscovery.scan([]))
        .catch(() => null);
      if (scanned) {
        for (const srv of scanned) {
          const belongsToThread =
            srv.terminal?.threadId === deps.threadId || srv.agent?.threadId === deps.threadId;
          discoveredPorts.push({
            url: srv.url,
            port: srv.port,
            label: srv.processName ? `${srv.processName} :${srv.port}` : `Localhost :${srv.port}`,
            source: belongsToThread ? "thread-port" : "configured",
          });
        }
        discoveredPorts.sort((a, b) =>
          a.source === b.source ? a.port - b.port : a.source === "thread-port" ? -1 : 1,
        );
      }

      const bootedDevices: Array<AdapterProbeContext["bootedDevices"][number]> = [];
      const deviceState = await deps
        .runEffect(deps.deviceService.list.pipe(Effect.orElseSucceed(() => null)))
        .catch(() => null);
      if (deviceState) {
        for (const dev of deviceState.devices) {
          if (!dev.booted) continue;
          bootedDevices.push({
            hostId: dev.hostId,
            deviceId: dev.id,
            name: dev.name,
            platform: dev.platform === "android" ? "android" : "ios",
            state: "booted",
          });
        }
      }

      return {
        cwd: deps.cwd,
        projectId: deps.projectId,
        threadId: deps.threadId,
        platform: process.platform,
        desktopLiveAvailable: deps.desktopLiveAvailable,
        discoveredPorts,
        bootedDevices,
      };
    },

    getKnownSecrets: collectKnownSecrets,
  };
}

export { AuthProvidersManageScope };

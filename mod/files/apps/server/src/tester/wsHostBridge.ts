import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AuthProvidersManageScope,
  CheckpointRef,
  CommandId,
  MessageId,
  type ChatImageAttachment,
  type ModelSelection,
  type ProjectId,
  ThreadId,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import { createAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import type * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import type * as DesktopControl from "../desktop/DesktopControl.ts";
import type * as DeviceService from "../device/DeviceService.ts";
import type * as PortScanner from "../preview/PortScanner.ts";
import type * as ServerBrowser from "../preview/ServerBrowser.ts";
import type * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type * as ServerSettings from "../serverSettings.ts";
import type * as TextGenerators from "../textGeneration/TextGenerators.ts";
import { TesterModelError } from "./modelRoute.ts";
import { openPhoneDriver } from "./phoneDriver.ts";
import { isCodingAgent, isInside, processFolders } from "./processFolders.ts";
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
  /** The thread's model, used by runs saved before Tester had its own. */
  readonly modelSelection: ModelSelection;
  readonly attachmentsDir: string;
  readonly textGenerators: TextGenerators.TextGenerators["Service"];
  readonly desktopLiveAvailable: boolean;
  readonly managesProviders: boolean;
  readonly serverBrowser: ServerBrowser.ServerBrowser["Service"];
  readonly portDiscovery: PortScanner.PortDiscovery["Service"];
  readonly deviceService: DeviceService.DeviceService["Service"];
  readonly desktop?: DesktopControl.DesktopControl["Service"] | undefined;
  readonly desktopControlEnabled?: boolean | undefined;
  readonly checkpointStore: Option.Option<CheckpointStore.CheckpointStore["Service"]>;
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly providerInstances: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"];
  readonly runEffect: <A, E>(eff: Effect.Effect<A, E>, signal?: AbortSignal) => Promise<A>;
  readonly getThreadStatus: (threadId: ThreadId) => Promise<{
    readonly activeRunId: string | null;
    readonly pendingRequestCount: number;
  }>;
  readonly dispatchMessage: (input: {
    readonly threadId: ThreadId;
    readonly commandId: CommandId;
    readonly messageId: MessageId;
    readonly text: string;
    /** Missing keeps the model the thread is on. */
    readonly modelSelection?: ModelSelection;
    readonly managesProviders: boolean;
  }) => Promise<void>;
  /** Starts a new thread on the same checkout and returns its id. */
  readonly launchFixThread: (input: {
    readonly commandId: CommandId;
    readonly messageId: MessageId;
    readonly text: string;
    readonly modelSelection: ModelSelection;
  }) => Promise<ThreadId>;
}

const MODEL_TIMEOUT = "2 minutes";
const FIX_START_GRACE_MS = 30_000;
const FIX_TIMEOUT_MS = 10 * 60_000;
/** A queued message starts just after the running turn ends, so one idle poll isn't the end. */
const FIX_SETTLED_MS = 3_000;

/** What a screenshot adds to a request, about a 1280x800 page. */
const APPROX_IMAGE_TOKENS = 1_400;

function messageOf(error: unknown): string {
  if (error && typeof error === "object") {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
    if ((error as { _tag?: unknown })._tag === "TimeoutError")
      return "The model took too long to respond.";
  }
  return error instanceof Error && error.message ? error.message : "The model couldn't answer.";
}

/**
 * Connects `TesterService` cleanly to T3 Code's native server services without
 * bloating `apps/server/src/ws.ts`.
 */
export function createWsTesterHostBridge(deps: WsTesterBridgeDeps): TesterHostBridge {
  const isIsolatedWorktree = Boolean(deps.worktreePath) && deps.worktreePath !== deps.workspaceRoot;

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

  const findApps = async (): Promise<AdapterProbeContext["discoveredPorts"]> => {
    const scanned = await deps.runEffect(deps.portDiscovery.scan([])).catch(() => []);
    const folders = await processFolders(scanned.flatMap((srv) => srv.pid ?? []));
    const order = ["thread-port", "project-port", "configured"];
    return scanned
      .map((srv): AdapterProbeContext["discoveredPorts"][number] => {
        const belongsToThread =
          srv.terminal?.threadId === deps.threadId || srv.agent?.threadId === deps.threadId;
        const codingAgent = isCodingAgent(srv.processName);
        const folder = srv.pid === null ? undefined : folders.get(srv.pid);
        return {
          url: srv.url,
          port: srv.port,
          label: srv.processName ? `${srv.processName} :${srv.port}` : `Localhost :${srv.port}`,
          source: codingAgent
            ? "configured"
            : belongsToThread
              ? "thread-port"
              : folder !== undefined && isInside(deps.cwd, folder)
                ? "project-port"
                : "configured",
          ...(codingAgent ? { isCodingAgent: true } : {}),
        };
      })
      .toSorted(
        (a, b) =>
          Number(a.isCodingAgent ?? false) - Number(b.isCodingAgent ?? false) ||
          order.indexOf(a.source) - order.indexOf(b.source) ||
          a.port - b.port,
      );
  };

  const findDevices = async (): Promise<AdapterProbeContext["bootedDevices"]> => {
    const listed = await deps
      .runEffect(deps.deviceService.list.pipe(Effect.orElseSucceed(() => null)))
      .catch(() => null);
    return (
      (listed?.devices ?? [])
        // Simulators only: a real phone's screen can hold private messages a model would see.
        .filter((device) => device.booted && !device.physical)
        .map((device) => ({
          hostId: device.hostId,
          deviceId: device.id,
          name: device.name,
          platform: device.platform === "android" ? "android" : "ios",
          state: "booted",
        }))
    );
  };

  const storeScreenshot = async (image: {
    readonly mimeType: string;
    readonly base64: string;
  }): Promise<{ readonly attachment: ChatImageAttachment; readonly path: string }> => {
    const bytes = Buffer.from(image.base64, "base64");
    const id = createAttachmentId(deps.threadId);
    const attachment = {
      type: "image" as const,
      id: id ?? "",
      name: image.mimeType === "image/png" ? "screen.png" : "screen.jpg",
      mimeType: image.mimeType,
      sizeBytes: bytes.byteLength,
    } as ChatImageAttachment;
    const path = id
      ? resolveAttachmentPath({ attachmentsDir: deps.attachmentsDir, attachment })
      : null;
    if (!path) throw new Error("Couldn't prepare the screenshot for the model.");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { mode: 0o600 });
    return { attachment, path };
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
      const modelSelection = request.modelSelection ?? deps.modelSelection;
      const prompt = `${request.systemPrompt}\n\n${request.userPrompt}`;
      const image = request.imageBase64
        ? { mimeType: request.imageMime ?? "image/jpeg", base64: request.imageBase64 }
        : null;

      const answer = async (): Promise<string> => {
        const runner = await deps.runEffect(
          deps.textGenerators.runner(modelSelection.instanceId),
          signal,
        );
        if (runner) {
          const reply = await deps.runEffect(
            runner({
              operation: "generateTranscriptionPostProcessing",
              cwd: deps.cwd,
              prompt,
              outputSchema: Schema.Unknown,
              modelSelection,
              ...(image ? { inlineImages: [image] } : {}),
            }).pipe(Effect.timeout(MODEL_TIMEOUT)),
            signal,
          );
          return JSON.stringify(reply);
        }

        const instance = await deps.runEffect(
          Effect.gen(function* () {
            const settings = yield* deps.serverSettings.getSettings;
            const found = yield* deps.providerInstances.getInstance(modelSelection.instanceId);
            const allowed = resolveProjectProviderInstanceEnabled(
              settings,
              deps.projectId,
              modelSelection.instanceId,
            );
            return found?.enabled && allowed ? found : null;
          }),
          signal,
        );
        if (!instance) {
          throw new TesterModelError(
            `${modelSelection.model} isn't connected to this project any more. Choose another model.`,
            "missing",
          );
        }

        // Coding agents read pictures from the attachment folder, so this one lives there until
        // the answer arrives. The picture is asked of this model only; there is no fallback model.
        const stored = image ? await storeScreenshot(image) : null;
        try {
          const response = await deps.runEffect(
            instance.textGeneration
              .generateTranscriptionPostProcessing({
                cwd: deps.cwd,
                modelSelection,
                prompt: `${prompt}\n\nPut that JSON object, as text, in the "transcription" field of your reply.`,
                ...(stored ? { attachments: [stored.attachment] } : {}),
              })
              .pipe(Effect.timeout(MODEL_TIMEOUT)),
            signal,
          );
          return response.transcription;
        } finally {
          if (stored) await rm(stored.path, { force: true }).catch(() => {});
        }
      };

      const text = await answer().catch((error: unknown) => {
        signal.throwIfAborted();
        throw error instanceof TesterModelError ? error : new TesterModelError(messageOf(error));
      });

      return {
        text,
        estimatedCostUsd: 0,
        approxTokens:
          Math.ceil((prompt.length + text.length) / 4) + (image ? APPROX_IMAGE_TOKENS : 0),
        usedVision: image !== null,
      };
    },

    async dispatchFixTurn(input) {
      const commandId = CommandId.make(input.commandId);
      const messageId = MessageId.make(input.commandId);
      if (input.destination === "fix-subthread" && !input.fixThreadId) {
        const targetThreadId = await deps.launchFixThread({
          commandId,
          messageId,
          text: input.text,
          modelSelection: input.modelSelection ?? deps.modelSelection,
        });
        return { targetThreadId, alreadyDispatched: false };
      }
      const targetThreadId =
        input.destination === "fix-subthread" && input.fixThreadId
          ? ThreadId.make(input.fixThreadId)
          : deps.threadId;
      // An earlier round may have left the separate thread on another model.
      const modelSelection =
        input.modelSelection ??
        (targetThreadId === deps.threadId ? undefined : deps.modelSelection);
      await deps.dispatchMessage({
        threadId: targetThreadId,
        commandId,
        messageId,
        text: input.text,
        ...(modelSelection ? { modelSelection } : {}),
        managesProviders: deps.managesProviders,
      });
      return { targetThreadId, alreadyDispatched: false };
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
      const startedAt = Date.now();
      let deadline = startedAt + FIX_TIMEOUT_MS;
      let sawActive = false;
      let idleSince: number | null = null;
      let waitingSince: number | null = null;
      const setWaiting = (waiting: boolean) => {
        if (waiting === (waitingSince !== null)) return;
        // The agent isn't working while it waits for the user, so that time doesn't count.
        if (waitingSince !== null) deadline += Date.now() - waitingSince;
        waitingSince = waiting ? Date.now() : null;
        input.onApprovalPause(waiting);
      };

      try {
        while (!input.signal.aborted && (waitingSince !== null || Date.now() < deadline)) {
          const status = await deps
            .getThreadStatus(ThreadId.make(input.targetThreadId))
            .catch(() => null);
          if (status) {
            setWaiting(status.pendingRequestCount > 0);
            if (status.activeRunId !== null || status.pendingRequestCount > 0) {
              sawActive = true;
              idleSince = null;
            } else if (sawActive) {
              idleSince ??= Date.now();
              if (Date.now() - idleSince >= FIX_SETTLED_MS) {
                return { completed: true, summary: "The coding agent finished." };
              }
            } else if (Date.now() - startedAt > FIX_START_GRACE_MS) {
              return { completed: false, summary: "The coding agent didn't start on the fix." };
            }
          }
          await sleepAbortable(750, input.signal);
        }
      } finally {
        setWaiting(false);
      }
      return {
        completed: false,
        summary: input.signal.aborted
          ? "Stopped while the coding agent was working."
          : "The fix took longer than 10 minutes.",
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
            .pipe(
              Effect.as(true),
              Effect.catch(() => Effect.succeed(false)),
            ),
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
      const git = (...args: string[]) =>
        new Promise<string>((resolve) => {
          execFile(
            "git",
            args,
            { cwd: deps.cwd, encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
            (error, stdout) => resolve(error ? "" : stdout),
          );
        });
      const [status, mergeBase] = await Promise.all([
        git("status", "--porcelain=v1"),
        git("merge-base", "HEAD", "origin/HEAD"),
      ]);
      const touched = new Set<string>();
      for (const line of status.split("\n")) {
        const path = line
          .slice(3)
          .trim()
          .replace(/^.* -> /, "")
          .replace(/^"|"$/g, "");
        if (path) touched.add(path);
      }
      // Agents often commit as they go, so this branch's own commits count as changes too.
      const base = mergeBase.trim();
      const [committed, diffText] = await Promise.all([
        base ? git("diff", "--name-only", `${base}..HEAD`) : "",
        git("diff", "--stat", base || "HEAD"),
      ]);
      for (const path of committed.split("\n")) if (path) touched.add(path);
      return { diffText: diffText.slice(0, 4000), touchedFiles: [...touched].slice(0, 40) };
    },

    async probeContext(onApps): Promise<AdapterProbeContext> {
      const context = (
        discoveredPorts: AdapterProbeContext["discoveredPorts"],
        bootedDevices: AdapterProbeContext["bootedDevices"],
      ): AdapterProbeContext => ({
        cwd: deps.cwd,
        projectId: deps.projectId,
        threadId: deps.threadId,
        platform: process.platform,
        desktopLiveAvailable: deps.desktopLiveAvailable,
        desktopControl: deps.desktop !== undefined && deps.desktopControlEnabled === true,
        discoveredPorts,
        bootedDevices,
      });
      let devices: AdapterProbeContext["bootedDevices"] | null = null;
      const devicesFound = findDevices().then((found) => (devices = found));
      const apps = await findApps();
      // Asking every simulator and device host can take far longer than reading local ports.
      if (devices === null) onApps?.(context(apps, []));
      return context(apps, await devicesFound);
    },

    ...(deps.desktop
      ? {
          openDesktop: () => ({
            request: (request) =>
              deps.runEffect(
                deps.desktop!.perform({ threadId: deps.threadId, title: "Juryrigg test" }, request),
              ),
          }),
        }
      : {}),

    openPhone: (input) =>
      openPhoneDriver({
        ...input,
        deviceService: deps.deviceService,
        runEffect: deps.runEffect,
        threadId: deps.threadId,
        cwd: deps.cwd,
      }),

    getKnownSecrets: collectKnownSecrets,
  };
}

export { AuthProvidersManageScope };

import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { TextGenerationError } from "@t3tools/contracts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { OPEN_DESIGN_DRIVER_KIND } from "../client.ts";
import { OpenDesignSettings } from "../settings.ts";
import { type OpenDesignAdapterV2DriverEnv, OpenDesignAdapterV2Driver } from "./adapter.ts";
import { cancelOpenDesignDaemonRun, resolveOpenDesignDaemon } from "./daemon.ts";
import { buildInitialOpenDesignProviderSnapshot, checkOpenDesignProviderStatus } from "./status.ts";

const decodeOpenDesignSettings = Schema.decodeSync(OpenDesignSettings);

async function runOpenDesignChatTextGeneration(input: {
  readonly daemonUrl: string;
  readonly prompt: string;
  readonly cwd: string;
  readonly qualifiedModel: string;
  readonly signal?: AbortSignal;
}): Promise<string> {
  const timeoutSignal = AbortSignal.timeout(12_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;

  let activeRunId: string | null = null;
  let completed = false;
  try {
    // @effect-diagnostics-next-line globalFetch:off
    const res = await fetch(new URL("/api/chat", input.daemonUrl), {
      method: "POST",
      headers: {
        Origin: new URL(input.daemonUrl).origin,
        "x-od-client": "desktop",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: input.prompt,
        cwd: input.cwd,
        agentId: "opencode",
        model: input.qualifiedModel,
        sessionMode: "chat",
      }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let out = "";
    let streamError: string | null = null;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const data = JSON.parse(line.slice(6)) as Record<string, unknown>;
            if (typeof data["runId"] === "string" && data["runId"].trim()) {
              activeRunId = data["runId"].trim();
            }
            if (data["type"] === "done" || data["type"] === "complete") {
              completed = true;
            }
            if (data["type"] === "text_delta" && typeof data["delta"] === "string") {
              out += data["delta"];
            } else if (typeof data["delta"] === "string") {
              out += data["delta"];
            } else if (typeof data["chunk"] === "string") {
              out += data["chunk"];
            } else if (typeof data["data"] === "string") {
              out += data["data"];
            } else if (
              typeof (data["event"] as Record<string, unknown> | undefined)?.["delta"] === "string"
            ) {
              out += (data["event"] as Record<string, unknown>)["delta"];
            } else if (
              typeof (data["event"] as Record<string, unknown> | undefined)?.["text"] === "string"
            ) {
              out += (data["event"] as Record<string, unknown>)["text"];
            } else if (
              typeof data["error"] === "object" &&
              data["error"] !== null &&
              typeof (data["error"] as Record<string, unknown>)["message"] === "string"
            ) {
              streamError = (data["error"] as Record<string, unknown>)["message"] as string;
            }
          } catch {
            // ignore non-JSON SSE keepalives
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    completed = true;
    const cleaned = out.replace(/<od-done\b[^>]*\/?>\s*/gi, "").trim();
    if (!cleaned && streamError) {
      throw new Error(streamError);
    }
    const unfenced = cleaned
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    try {
      const parsed = JSON.parse(unfenced) as Record<string, unknown>;
      if (typeof parsed["transcription"] === "string" && parsed["transcription"].trim()) {
        return parsed["transcription"].trim();
      }
    } catch {
      const match = /"transcription"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(unfenced);
      if (match?.[1]) {
        try {
          const decoded = JSON.parse(`"${match[1]}"`) as string;
          if (decoded.trim()) return decoded.trim();
        } catch {
          // fall through to raw cleaned output
        }
      }
    }
    return cleaned;
  } finally {
    if (activeRunId && !completed) {
      await cancelOpenDesignDaemonRun(input.daemonUrl, activeRunId);
    }
  }
}

function makeOpenDesignTextGeneration(
  settings: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
): ProviderTextGeneration {
  const unsupported = (operation: string) =>
    Effect.fail(
      new TextGenerationError({
        operation,
        detail: `Open Design does not provide ${operation}.`,
      }),
    );
  return {
    generateCommitMessage: () => unsupported("generateCommitMessage"),
    generatePrContent: () => unsupported("generatePrContent"),
    generateBranchName: () => unsupported("generateBranchName"),
    generateThreadTitle: () => unsupported("generateThreadTitle"),
    generateReviewGuide: () => unsupported("generateReviewGuide"),
    generateTranscriptionPostProcessing: Effect.fn(
      "OpenDesign.generateTranscriptionPostProcessing",
    )(function* (input) {
      const endpoints = yield* Effect.promise(() =>
        resolveOpenDesignDaemon(settings, env, { autoStart: true }),
      );
      if (!endpoints) {
        return yield* new TextGenerationError({
          operation: "generateTranscriptionPostProcessing",
          detail: "Open Design daemon is not reachable.",
        });
      }
      const rawSlug = (input.modelSelection.model?.trim() || "deepseek-v4.1-flash")
        .replace(/^(?:open-design\/)?(?:amr:|od:)/i, "")
        .trim();
      const qualifiedModel = rawSlug.includes("/") ? rawSlug : `open-design/${rawSlug}`;
      const text = yield* Effect.tryPromise({
        try: (signal) =>
          runOpenDesignChatTextGeneration({
            daemonUrl: endpoints.daemonUrl,
            prompt: input.prompt,
            cwd: input.cwd,
            qualifiedModel,
            signal,
          }),
        catch: (cause) =>
          new TextGenerationError({
            operation: "generateTranscriptionPostProcessing",
            detail: `Open Design Flash enhancement error: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      });
      return { transcription: text };
    }),
  };
}

export type OpenDesignDriverEnv = OpenDesignAdapterV2DriverEnv | ProviderHost.ProviderHost;

export const OpenDesignDriver: ProviderDriver<OpenDesignSettings, OpenDesignDriverEnv> = {
  driverKind: OPEN_DESIGN_DRIVER_KIND,
  metadata: {
    displayName: "Open Design",
    supportsMultipleInstances: true,
  },
  configSchema: OpenDesignSettings,
  defaultConfig: (): OpenDesignSettings => decodeOpenDesignSettings({}),
  create: Effect.fn("OpenDesignDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const processEnv = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: OPEN_DESIGN_DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: OPEN_DESIGN_DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = {
      ...config,
      enabled,
      binaryPath: expandHomePath(config.binaryPath, yield* HostProcess.HomeDirectory),
    } satisfies OpenDesignSettings;

    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<OpenDesignSettings>>(
      {
        resolveMaintenance: () =>
          Effect.succeed(
            makeManualOnlyProviderMaintenanceCapabilities({
              provider: OPEN_DESIGN_DRIVER_KIND,
              packageName: null,
            }),
          ),
        getSettings: snapshotSettings.getSettings,
        streamSettings: snapshotSettings.streamSettings,
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: (settings) =>
          buildInitialOpenDesignProviderSnapshot(settings.provider).pipe(Effect.map(stampIdentity)),
        checkProvider: checkOpenDesignProviderStatus(effectiveConfig, processEnv).pipe(
          Effect.map(stampIdentity),
        ),
      },
    ).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: OPEN_DESIGN_DRIVER_KIND,
            instanceId,
            detail: "Failed to build the Open Design provider snapshot.",
            cause,
          }),
      ),
    );

    const orchestrationAdapter = yield* OpenDesignAdapterV2Driver.create({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config: effectiveConfig,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: OPEN_DESIGN_DRIVER_KIND,
            instanceId,
            detail: "Failed to build the Open Design orchestration adapter.",
            cause,
          }),
      ),
    );

    return {
      instanceId,
      driverKind: OPEN_DESIGN_DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      textGeneration: makeOpenDesignTextGeneration(effectiveConfig, processEnv),
    } satisfies ProviderInstance;
  }),
};

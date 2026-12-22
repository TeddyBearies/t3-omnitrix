import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedRunCapabilities, TesterSetup } from "@t3tools/contracts";
import { redactText } from "../secretMask.ts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";

function findMaestroFlows(cwd: string): string[] {
  const dirs = [join(cwd, ".maestro"), join(cwd, "maestro"), join(cwd, "e2e", "maestro")];
  const flows: string[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (/\.ya?ml$/i.test(entry) && !/^config\./i.test(entry)) flows.push(join(dir, entry));
    }
  }
  return flows;
}

function agentDeviceInstalled(cwd: string): boolean {
  const probe = process.platform === "win32" ? "where" : "which";
  return (
    existsSync(join(cwd, "node_modules", ".bin", "agent-device")) ||
    spawnSync(probe, ["agent-device"], { stdio: "ignore", windowsHide: true }).status === 0
  );
}

/**
 * Maestro Mobile Provider (v2) backed by T3's bundled `agent-device` Maestro runner
 * (`packages/maestro`) with resumable YAML execution.
 */
export const maestroProviderAdapter: TesterProviderAdapter = {
  id: "maestro-ad",
  version: "1.0.0",
  displayName: "Maestro",
  description:
    "Executes resumable Maestro YAML flows against booted iOS Simulators and Android Emulators via T3 DeviceService.",
  supportedSurfaces: ["ios", "android"],
  supportsAI: false,
  supportsDeterministic: true,
  supportsLiveView: false,
  supportsLivePause: true,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,
  card: {
    summary: "Runs this project's Maestro flows on a phone",
    needsModel: false,
    watchMode: "progress",
    goals: ["regression-suite"],
    limits: [],
  },

  async preflight(
    setup: TesterSetup,
    probe: AdapterProbeContext,
  ): Promise<ResolvedRunCapabilities> {
    const devices = probe.bootedDevices.filter((d) => d.platform === setup.surfaceKind);
    const flows = findMaestroFlows(probe.cwd);

    if (devices.length === 0) {
      return {
        ready: false,
        targetLabel: setup.surfaceKind === "ios" ? "iOS Simulator" : "Android Emulator",
        providerLabel: "Maestro",
        executionMode: "Maestro flows",
        setupReason: `No ${setup.surfaceKind === "ios" ? "iOS Simulator" : "Android Emulator"} is running.`,
        setupAction: "Start one in the Device panel.",
        blockedBy: "app",
        mediaMode: "artifacts",
        controls: ["pause"],
        evidenceKinds: ["maestro-steps"],
        exportFormats: ["maestro"],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: true,
      };
    }

    if (flows.length === 0 && !setup.specFilter.trim()) {
      return {
        ready: false,
        targetLabel: devices[0]!.name,
        providerLabel: "Maestro",
        executionMode: "Maestro flows",
        setupReason: "This project has no Maestro flows in .maestro/ or maestro/.",
        setupAction: "Add a .maestro/*.yaml file, then check again.",
        mediaMode: "artifacts",
        controls: ["pause"],
        evidenceKinds: ["maestro-steps"],
        exportFormats: ["maestro"],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: true,
      };
    }

    if (!agentDeviceInstalled(probe.cwd)) {
      return {
        ready: false,
        targetLabel: devices[0]!.name,
        providerLabel: "Maestro",
        executionMode: "Maestro flows",
        setupReason: "agent-device isn't installed in this project, and it runs the flows.",
        setupAction: "Install agent-device, then check again.",
        mediaMode: "artifacts",
        controls: ["pause"],
        evidenceKinds: ["maestro-steps"],
        exportFormats: ["maestro"],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: true,
      };
    }

    return {
      ready: true,
      targetLabel: devices[0]!.name,
      providerLabel: "Maestro",
      executionMode: "Maestro flows",
      setupReason: null,
      setupAction: null,
      mediaMode: "artifacts",
      controls: ["pause"],
      evidenceKinds: ["maestro-steps"],
      exportFormats: ["maestro"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: true,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const flows = ctx.setup.specFilter.trim()
      ? ctx.setup.specFilter
          .split("\n")
          .map((f) => f.trim())
          .filter(Boolean)
          .map((f) => join(ctx.cwd, f))
      : findMaestroFlows(ctx.cwd);

    if (flows.length === 0) {
      throw new Error("No Maestro YAML flow files found in .maestro/ or maestro/.");
    }

    ctx.setKnownStepTotal(flows.length);
    let passed = 0;
    let failed = 0;

    for (const flowFile of flows) {
      ctx.signal.throwIfAborted();
      await ctx.checkpoint();
      ctx.setPhaseDetail(`Maestro: ${flowFile.split("/").at(-1)}`);

      const started = Date.now();
      const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
        const args = [
          "--no-install",
          "agent-device",
          "maestro",
          "run",
          flowFile,
          "--platform",
          ctx.setup.surfaceKind === "android" ? "android" : "ios",
          ...(ctx.setup.deviceId ? ["--device", ctx.setup.deviceId] : []),
        ];
        const proc = spawn("npx", args, {
          cwd: ctx.cwd,
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        const append = (chunk: Buffer) => {
          if (output.length < 4000) output += chunk.toString("utf8");
        };
        proc.stdout?.on("data", append);
        proc.stderr?.on("data", append);
        const onAbort = () => proc.kill("SIGKILL");
        ctx.signal.addEventListener("abort", onAbort, { once: true });
        proc.once("error", (err) => {
          ctx.signal.removeEventListener("abort", onAbort);
          resolve({ code: -1, output: err.message });
        });
        proc.once("close", (code) => {
          ctx.signal.removeEventListener("abort", onAbort);
          resolve({ code, output });
        });
      });

      if (result.code === -1) throw new Error(`Couldn't start Maestro: ${result.output}`);
      const ok = result.code === 0;
      if (ok) passed += 1;
      else failed += 1;

      const step = ctx.recordStep({
        loopIndex: ctx.loopIndex,
        attemptId: ctx.attemptId,
        phase: "assert",
        status: ok ? "passed" : "failed",
        title: `Maestro flow ${flowFile.split("/").at(-1)}`,
        actionSummary: ok
          ? "Flow passed"
          : redactText(result.output || "Maestro flow failed", { maxLength: 600 }),
        routeOrScreen: ctx.setup.deviceId || ctx.setup.surfaceKind,
        durationMs: Date.now() - started,
      });

      if (!ok) {
        ctx.recordFinding({
          causalKey: `maestro:${flowFile}`,
          title: `Maestro flow failed: ${flowFile.split("/").at(-1)}`,
          summary: redactText(result.output || `Exited with status ${result.code}`, {
            maxLength: 1200,
          }),
          category: "app_defect",
          severity: "high",
          confidence: "confirmed",
          expected: `Maestro flow ${flowFile.split("/").at(-1)} succeeds`,
          actual: redactText(result.output || "Maestro flow failed", { maxLength: 600 }),
          routeOrScreen: ctx.setup.deviceId || ctx.setup.surfaceKind,
          reproSteps: [`Run Maestro flow: ${flowFile}`],
          stepSeq: step.seq,
          stepId: step.stepId,
          verificationRecipe: {
            routeOrScreen: ctx.setup.deviceId || ctx.setup.surfaceKind,
            steps: [{ intent: `Run Maestro flow ${flowFile}`, action: "maestro" }],
            expectedAssertion: `Maestro flow ${flowFile.split("/").at(-1)} passes`,
            expectedAbsentSignals: [`maestro:${flowFile}`],
          },
        });
      }
    }

    return {
      completedChecks: passed + failed,
      passedChecks: passed,
      failedChecks: failed,
      blockedChecks: 0,
      skippedChecks: 0,
      summary: `${passed} passed · ${failed} failed`,
    };
  },
};

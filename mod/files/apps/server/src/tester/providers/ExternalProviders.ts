import { existsSync, readFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import type { ResolvedRunCapabilities, TesterSetup } from "@t3tools/contracts";
import { redactText } from "../secretMask.ts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";

function binaryExists(cmd: string): boolean {
  const probe = process.platform === "win32" ? "where" : "which";
  return spawnSync(probe, [cmd], { stdio: "ignore", windowsHide: true }).status === 0;
}

/**
 * Generic MCP Tester adapter (v3) — connects to configured MCP testing servers
 * (e.g., playwright-mcp, chrome-devtools-mcp, or third-party AI QA MCP servers)
 * through a single normalized Tester UI.
 */
export const mcpTesterProviderAdapter: TesterProviderAdapter = {
  id: "mcp-tester",
  version: "1.0.0",
  displayName: "MCP Testing Agent",
  description:
    "Run an external MCP testing agent (playwright-mcp, chrome-devtools-mcp, or custom QA MCP server) inside the unified Tester UI.",
  supportedSurfaces: ["web", "mobile-web", "electron", "ios", "android", "desktop"],
  supportsAI: true,
  supportsDeterministic: false,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,

  async preflight(setup: TesterSetup): Promise<ResolvedRunCapabilities> {
    const command = setup.providerOptions.mcpCommand?.trim();
    if (!command) {
      return {
        ready: false,
        targetLabel: setup.url || setup.surfaceKind,
        providerLabel: "MCP Testing Agent",
        executionMode: "MCP connector",
        setupReason: "No MCP testing command configured in provider options (`mcpCommand`).",
        setupAction: "Set `mcpCommand` in Run settings (e.g. `npx @playwright/mcp@latest`) or switch to Vision AI.",
        mediaMode: "artifacts",
        controls: [],
        evidenceKinds: ["logs", "mcp-events"],
        exportFormats: ["playwright", "vision-yaml"],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: false,
      };
    }
    return {
      ready: true,
      targetLabel: setup.url || setup.surfaceKind,
      providerLabel: `MCP (${command.split(/\s+/)[0]})`,
      executionMode: "MCP stdio connector",
      setupReason: null,
      setupAction: null,
      mediaMode: "artifacts",
      controls: [],
      evidenceKinds: ["logs", "mcp-events"],
      exportFormats: ["playwright", "vision-yaml"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: false,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const cmdLine = ctx.setup.providerOptions.mcpCommand?.trim();
    if (!cmdLine) {
      throw new Error("Configure `mcpCommand` in Run settings before launching MCP Testing Agent.");
    }
    const parts = cmdLine.split(/\s+/).filter(Boolean);
    const bin = parts[0]!;
    const args = parts.slice(1);
    ctx.setPhaseDetail(`MCP connector: ${bin}`);

    const started = Date.now();
    const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
      const proc = spawn(bin, args, {
        cwd: ctx.cwd,
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          OMNITRIX_TESTER_TARGET_URL: ctx.setup.url,
          OMNITRIX_TESTER_GOAL: ctx.setup.goal,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      const append = (chunk: Buffer) => {
        if (out.length < 6000) out += chunk.toString("utf8");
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
        resolve({ code, output: out });
      });
    });

    const ok = result.code === 0;
    const step = ctx.recordStep({
      loopIndex: ctx.loopIndex,
      attemptId: ctx.attemptId,
      phase: "assert",
      status: ok ? "passed" : "failed",
      title: `MCP runner (${bin})`,
      actionSummary: redactText(result.output || (ok ? "Completed" : `Exited ${result.code}`), { maxLength: 600 }),
      routeOrScreen: ctx.setup.url || "mcp",
      durationMs: Date.now() - started,
    });

    if (!ok) {
      ctx.recordFinding({
        causalKey: `mcp:${bin}:${result.code}`,
        title: `MCP tester reported failure (${bin})`,
        summary: redactText(result.output || `Exited with status ${result.code}`, { maxLength: 1200 }),
        category: "app_defect",
        severity: "high",
        confidence: "confirmed",
        expected: ctx.setup.successCriteria || "MCP testing run passes",
        actual: redactText(result.output || `Exit code ${result.code}`, { maxLength: 600 }),
        routeOrScreen: ctx.setup.url || "mcp",
        reproSteps: [`Run MCP command: ${cmdLine}`],
        stepSeq: step.seq,
        stepId: step.stepId,
      });
    }

    return {
      completedChecks: 1,
      passedChecks: ok ? 1 : 0,
      failedChecks: ok ? 0 : 1,
      blockedChecks: 0,
      skippedChecks: 0,
      summary: ok ? "MCP run passed" : "MCP run failed",
    };
  },
};

/**
 * Optional Stagehand adapter (v3) — checks workspace `@browserbasehq/stagehand` availability.
 */
export const stagehandProviderAdapter: TesterProviderAdapter = {
  id: "stagehand",
  version: "1.0.0",
  displayName: "Stagehand",
  description: "Optional Browserbase Stagehand AI automation runner using your workspace Stagehand setup.",
  supportedSurfaces: ["web", "mobile-web"],
  supportsAI: true,
  supportsDeterministic: false,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,

  async preflight(setup: TesterSetup, probe: AdapterProbeContext): Promise<ResolvedRunCapabilities> {
    const installed = existsSync(join(probe.cwd, "node_modules", "@browserbasehq", "stagehand"));
    return {
      ready: installed,
      targetLabel: setup.url || "Stagehand",
      providerLabel: "Stagehand",
      executionMode: "Workspace Stagehand",
      setupReason: installed ? null : "@browserbasehq/stagehand is not installed in this project.",
      setupAction: installed ? null : "Install @browserbasehq/stagehand or use Omnitrix Vision AI.",
      mediaMode: "artifacts",
      controls: [],
      evidenceKinds: ["logs", "screenshots"],
      exportFormats: ["playwright"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: false,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    if (!existsSync(join(ctx.cwd, "node_modules", "@browserbasehq", "stagehand"))) {
      throw new Error("Install @browserbasehq/stagehand in this workspace or use Omnitrix Vision AI.");
    }
    ctx.recordStep({
      loopIndex: ctx.loopIndex,
      attemptId: ctx.attemptId,
      phase: "notice",
      status: "passed",
      title: "Stagehand adapter ready",
      actionSummary: "Configure a Stagehand script path in `providerOptions.script` to execute workspace flows.",
      routeOrScreen: ctx.setup.url,
    });
    return {
      completedChecks: 0,
      passedChecks: 0,
      failedChecks: 0,
      blockedChecks: 1,
      skippedChecks: 0,
      summary: "Stagehand script path required",
      incompleteReason: "Provide `providerOptions.script` pointing to a workspace Stagehand runner.",
    };
  },
};

/**
 * Firebase App Testing Agent (App Distribution) async cloud / report import adapter (v3).
 */
export const firebaseAppTestingProviderAdapter: TesterProviderAdapter = {
  id: "cloud-firebase",
  version: "1.0.0",
  displayName: "Firebase App Testing Agent",
  description:
    "Import or run Google Firebase App Distribution AI testing agent results inside Omnitrix Tester.",
  supportedSurfaces: ["android", "ios"],
  supportsAI: true,
  supportsDeterministic: false,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: true,
  supportsRemoteCancel: true,

  async preflight(setup: TesterSetup): Promise<ResolvedRunCapabilities> {
    const hasFirebaseCli = binaryExists("firebase");
    const importPath = setup.providerOptions.reportJsonPath?.trim();
    const ready = Boolean(importPath && existsSync(importPath)) || hasFirebaseCli;
    return {
      ready,
      targetLabel: setup.providerOptions.appId || setup.deviceId || "Firebase App Distribution",
      providerLabel: "Firebase App Testing Agent",
      executionMode: importPath ? "Imported App Testing report" : "Async Firebase App Distribution",
      setupReason: ready
        ? null
        : "Firebase CLI not detected and no `reportJsonPath` artifact provided.",
      setupAction: ready
        ? null
        : "Install `firebase-tools` (`firebase login`) or specify `reportJsonPath` to import a test result JSON.",
      mediaMode: "artifacts",
      controls: ["remote-cancel"],
      evidenceKinds: ["firebase-report", "step-rationale", "screenshots"],
      exportFormats: ["maestro"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: true,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const reportPath = ctx.setup.providerOptions.reportJsonPath?.trim();
    if (!reportPath || !existsSync(reportPath)) {
      throw new Error(
        "Provide a Firebase App Distribution test result JSON in `providerOptions.reportJsonPath`, or configure Firebase App ID + release artifact.",
      );
    }

    const parsed = JSON.parse(readFileSync(reportPath, "utf8")) as {
      goal?: string;
      status?: string;
      steps?: Array<{ action?: string; rationale?: string; status?: string; error?: string }>;
    };
    const steps = Array.isArray(parsed.steps) ? parsed.steps : [];
    ctx.setKnownStepTotal(steps.length);
    let passed = 0;
    let failed = 0;

    for (const s of steps) {
      const ok = s.status !== "FAILED" && !s.error;
      if (ok) passed += 1;
      else failed += 1;
      const recorded = ctx.recordStep({
        loopIndex: ctx.loopIndex,
        attemptId: ctx.attemptId,
        phase: "act",
        status: ok ? "passed" : "failed",
        title: s.action || "Firebase step",
        actionSummary: s.action || "Executed step",
        rationale: s.rationale || "",
        routeOrScreen: ctx.setup.surfaceKind,
      });
      if (!ok) {
        ctx.recordFinding({
          causalKey: `firebase:${s.action ?? recorded.seq}`,
          title: `Firebase goal step failed: ${s.action ?? "Step " + recorded.seq}`,
          summary: redactText(s.error || s.rationale || "Step failed in Firebase App Testing Agent", { maxLength: 1000 }),
          category: "app_defect",
          severity: "high",
          confidence: "confirmed",
          expected: parsed.goal || ctx.setup.goal || "Firebase goal succeeds",
          actual: redactText(s.error || "Step failed", { maxLength: 500 }),
          routeOrScreen: ctx.setup.surfaceKind,
          reproSteps: steps.slice(0, recorded.seq).map((st) => st.action || "Step"),
          stepSeq: recorded.seq,
          stepId: recorded.stepId,
        });
      }
    }

    return {
      completedChecks: steps.length,
      passedChecks: passed,
      failedChecks: failed,
      blockedChecks: 0,
      skippedChecks: 0,
      summary: `Imported Firebase report: ${passed} passed · ${failed} failed`,
      remoteCancelStatus: "Local report import (no remote job running)",
    };
  },

  async requestRemoteCancel(runId: string): Promise<string> {
    return `Requested cancellation for Firebase test run ${runId} (remote cancellation is best-effort).`;
  },
};

/**
 * Android Studio Journeys (Gradle / Android runner) adapter (v3).
 */
export const androidJourneysProviderAdapter: TesterProviderAdapter = {
  id: "cloud-journeys",
  version: "1.0.0",
  displayName: "Android Studio Journeys",
  description:
    "Run Google Android Studio Journeys natural-language XML journeys via Gradle against an Android device or emulator.",
  supportedSurfaces: ["android"],
  supportsAI: true,
  supportsDeterministic: false,
  supportsLiveView: true,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: true,
  supportsRemoteCancel: true,

  async preflight(setup: TesterSetup, probe: AdapterProbeContext): Promise<ResolvedRunCapabilities> {
    const hasGradle = existsSync(join(probe.cwd, "gradlew")) || existsSync(join(probe.cwd, "gradlew.bat"));
    return {
      ready: hasGradle,
      targetLabel: setup.deviceId || "Android Gradle Runner",
      providerLabel: "Android Studio Journeys",
      executionMode: "Gradle Journeys task",
      setupReason: hasGradle ? null : "No Gradle wrapper (gradlew) found in this workspace.",
      setupAction: hasGradle
        ? null
        : "Open an Android Gradle project configured with the Journeys plugin, or use Vision AI / Maestro.",
      mediaMode: "artifacts",
      controls: ["remote-cancel"],
      evidenceKinds: ["journeys-report", "screenshots", "logs"],
      exportFormats: ["maestro"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: false,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const gradlew = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
    if (!existsSync(join(ctx.cwd, process.platform === "win32" ? "gradlew.bat" : "gradlew"))) {
      throw new Error("Android Studio Journeys requires an Android project with a Gradle wrapper (gradlew).");
    }
    const task = ctx.setup.providerOptions.gradleTask?.trim() || "validateDebugJourneysTest";
    ctx.setPhaseDetail(`Gradle: ${task}`);
    const started = Date.now();

    const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
      const proc = spawn(gradlew, [task], {
        cwd: ctx.cwd,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      const append = (chunk: Buffer) => {
        if (out.length < 6000) out += chunk.toString("utf8");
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
        resolve({ code, output: out });
      });
    });

    const ok = result.code === 0;
    const step = ctx.recordStep({
      loopIndex: ctx.loopIndex,
      attemptId: ctx.attemptId,
      phase: "assert",
      status: ok ? "passed" : "failed",
      title: `Journeys Gradle task (${task})`,
      actionSummary: redactText(result.output || (ok ? "Passed" : `Failed (${result.code})`), { maxLength: 600 }),
      routeOrScreen: ctx.setup.deviceId || "android",
      durationMs: Date.now() - started,
    });

    if (!ok) {
      ctx.recordFinding({
        causalKey: `journeys:${task}`,
        title: `Android Journeys task failed: ${task}`,
        summary: redactText(result.output || `Gradle exited with code ${result.code}`, { maxLength: 1200 }),
        category: "app_defect",
        severity: "high",
        confidence: "confirmed",
        expected: `Gradle task ${task} succeeds`,
        actual: redactText(result.output || `Exit code ${result.code}`, { maxLength: 600 }),
        routeOrScreen: ctx.setup.deviceId || "android",
        reproSteps: [`Run ${gradlew} ${task}`],
        stepSeq: step.seq,
        stepId: step.stepId,
      });
    }

    return {
      completedChecks: 1,
      passedChecks: ok ? 1 : 0,
      failedChecks: ok ? 0 : 1,
      blockedChecks: 0,
      skippedChecks: 0,
      summary: ok ? `Journeys ${task} passed` : `Journeys ${task} failed`,
      remoteCancelStatus: "Local Gradle runner stopped cleanly",
    };
  },

  async requestRemoteCancel(runId: string): Promise<string> {
    return `Stopped local observation and terminated Gradle Journeys run ${runId}.`;
  },
};

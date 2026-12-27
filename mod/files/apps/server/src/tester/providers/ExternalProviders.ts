import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { ResolvedRunCapabilities, TesterSetup } from "@t3tools/contracts";
import { readReport } from "../customTesters.ts";
import { redactText } from "../secretMask.ts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";

/**
 * Runs the user's own test command and reads its exit code. The id and option key keep their
 * first names so saved setups still load.
 */
export const mcpTesterProviderAdapter: TesterProviderAdapter = {
  id: "mcp-tester",
  version: "1.0.0",
  displayName: "Your own command",
  description: "Runs a test command from this project. It passes when the command exits with 0.",
  supportedSurfaces: ["web", "mobile-web", "electron", "ios", "android", "desktop"],
  supportsAI: false,
  supportsDeterministic: true,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,
  card: {
    summary: "Runs a command such as npm test and tells you if it passed",
    needsModel: false,
    watchMode: "results",
    goals: ["regression-suite", "goal"],
    limits: [],
    setupFields: [
      {
        key: "mcpCommand",
        label: "Command",
        kind: "command",
        placeholder: "npm run test:e2e",
        help: "Runs in this project's folder. OMNITRIX_TESTER_TARGET_URL holds the app's address.",
        required: true,
      },
    ],
  },

  async preflight(setup: TesterSetup): Promise<ResolvedRunCapabilities> {
    const command = setup.providerOptions.mcpCommand?.trim();
    if (!command) {
      return {
        ready: false,
        targetLabel: setup.url || setup.surfaceKind,
        providerLabel: "Your own command",
        executionMode: "Command",
        setupReason: "Enter the command to run.",
        setupAction: null,
        mediaMode: "artifacts",
        controls: [],
        evidenceKinds: ["logs"],
        exportFormats: [],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: false,
      };
    }
    return {
      ready: true,
      targetLabel: setup.url || setup.surfaceKind,
      providerLabel: "Your own command",
      executionMode: command,
      setupReason: null,
      setupAction: null,
      mediaMode: "artifacts",
      controls: [],
      evidenceKinds: ["logs"],
      exportFormats: [],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: false,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const cmdLine = ctx.setup.providerOptions.mcpCommand?.trim();
    if (!cmdLine) {
      throw new Error("Enter the command to run first.");
    }
    const parts = cmdLine.split(/\s+/).filter(Boolean);
    const bin = parts[0]!;
    const args = parts.slice(1);
    ctx.setPhaseDetail(cmdLine);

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

    if (result.code === -1) throw new Error(`Couldn't start "${bin}": ${result.output}`);
    const ok = result.code === 0;
    const results = ctx.setup.providerOptions.mcpResults?.trim();
    // Files are stamped coarsely, so a report written right at the start still counts.
    const cases = results ? readReport(ctx.cwd, results, started - 2000) : [];
    const failed = cases.filter((entry) => entry.failure !== null);
    const step = ctx.recordStep({
      loopIndex: ctx.loopIndex,
      attemptId: ctx.attemptId,
      phase: "assert",
      status: ok ? "passed" : "failed",
      title: cmdLine.slice(0, 120),
      actionSummary: redactText(result.output || (ok ? "Completed" : `Exited ${result.code}`), {
        maxLength: 600,
      }),
      routeOrScreen: ctx.setup.url || "command",
      durationMs: Date.now() - started,
    });

    // A report names what failed, so each failure is its own bug.
    for (const entry of failed.slice(0, 12)) {
      ctx.recordFinding({
        causalKey: `mcp:${bin}:${entry.name}`,
        title: entry.name.slice(0, 160),
        summary: redactText(entry.failure ?? "", { maxLength: 1200 }),
        category: "app_defect",
        severity: "high",
        confidence: "confirmed",
        expected: "This test passes",
        actual: redactText(entry.failure ?? "", { maxLength: 600 }),
        routeOrScreen: ctx.setup.url || "command",
        reproSteps: [`Run: ${cmdLine}`],
        stepSeq: step.seq,
        stepId: step.stepId,
      });
    }

    if (!ok && failed.length === 0) {
      ctx.recordFinding({
        causalKey: `mcp:${bin}:${result.code}`,
        title: `"${cmdLine.slice(0, 80)}" failed`,
        summary: redactText(result.output || `Exited with status ${result.code}`, {
          maxLength: 1200,
        }),
        category: "app_defect",
        severity: "high",
        confidence: "confirmed",
        expected: ctx.setup.successCriteria || "The command passes",
        actual: redactText(result.output || `Exit code ${result.code}`, { maxLength: 600 }),
        routeOrScreen: ctx.setup.url || "command",
        reproSteps: [`Run: ${cmdLine}`],
        stepSeq: step.seq,
        stepId: step.stepId,
      });
    }

    if (cases.length > 0 && (ok || failed.length > 0)) {
      const passed = cases.length - failed.length;
      return {
        completedChecks: cases.length,
        passedChecks: passed,
        failedChecks: failed.length,
        blockedChecks: 0,
        skippedChecks: 0,
        summary: `${passed} of ${cases.length} tests passed`,
      };
    }
    return {
      completedChecks: 1,
      passedChecks: ok ? 1 : 0,
      failedChecks: ok ? 0 : 1,
      blockedChecks: 0,
      skippedChecks: 0,
      summary: ok ? "The command passed" : "The command failed",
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
  description:
    "Optional Browserbase Stagehand AI automation runner using your workspace Stagehand setup.",
  supportedSurfaces: ["web", "mobile-web"],
  supportsAI: true,
  supportsDeterministic: false,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,
  card: {
    summary: "Runs a Stagehand script from this project",
    notFinished: "Running Stagehand scripts isn't built yet.",
    needsModel: false,
    watchMode: "results",
    goals: ["regression-suite"],
    limits: [],
  },

  async preflight(
    setup: TesterSetup,
    probe: AdapterProbeContext,
  ): Promise<ResolvedRunCapabilities> {
    const installed = existsSync(join(probe.cwd, "node_modules", "@browserbasehq", "stagehand"));
    return {
      ready: installed,
      targetLabel: setup.url || "Stagehand",
      providerLabel: "Stagehand",
      executionMode: "Workspace Stagehand",
      setupReason: installed ? null : "@browserbasehq/stagehand is not installed in this project.",
      setupAction: installed ? null : "Install @browserbasehq/stagehand or use the AI tester.",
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
      throw new Error("Install @browserbasehq/stagehand in this workspace or use the AI tester.");
    }
    ctx.recordStep({
      loopIndex: ctx.loopIndex,
      attemptId: ctx.attemptId,
      phase: "notice",
      status: "passed",
      title: "Stagehand adapter ready",
      actionSummary:
        "Configure a Stagehand script path in `providerOptions.script` to execute workspace flows.",
      routeOrScreen: ctx.setup.url,
    });
    return {
      completedChecks: 0,
      passedChecks: 0,
      failedChecks: 0,
      blockedChecks: 1,
      skippedChecks: 0,
      summary: "Stagehand script path required",
      incompleteReason:
        "Provide `providerOptions.script` pointing to a workspace Stagehand runner.",
    };
  },
};

/**
 * Firebase App Testing Agent (App Distribution) async cloud / report import adapter (v3).
 */
export const firebaseAppTestingProviderAdapter: TesterProviderAdapter = {
  id: "cloud-firebase",
  version: "1.0.0",
  displayName: "Firebase report",
  description: "Reads a Firebase App Testing result file and turns failed steps into bugs.",
  supportedSurfaces: ["android", "ios"],
  supportsAI: false,
  supportsDeterministic: false,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,
  card: {
    summary: "Turns a Firebase App Testing report into a bug list",
    needsModel: false,
    watchMode: "results",
    goals: ["regression-suite"],
    limits: [],
    setupFields: [
      {
        key: "reportJsonPath",
        label: "Report file",
        kind: "file",
        placeholder: "/path/to/result.json",
        help: "The JSON result you downloaded from Firebase.",
        required: true,
      },
      { key: "appId", label: "App ID", kind: "text", required: false },
    ],
  },

  async preflight(setup: TesterSetup): Promise<ResolvedRunCapabilities> {
    const importPath = setup.providerOptions.reportJsonPath?.trim();
    const ready = Boolean(importPath && existsSync(importPath));
    return {
      ready,
      targetLabel: setup.providerOptions.appId || setup.deviceId || "Firebase App Distribution",
      providerLabel: "Firebase report",
      executionMode: "Imported report",
      setupReason: ready
        ? null
        : importPath
          ? `There is no file at ${importPath}.`
          : "Choose a report file.",
      setupAction: null,
      mediaMode: "artifacts",
      controls: [],
      evidenceKinds: ["firebase-report", "step-rationale", "screenshots"],
      exportFormats: ["maestro"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: true,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const reportPath = ctx.setup.providerOptions.reportJsonPath?.trim();
    if (!reportPath || !existsSync(reportPath)) {
      throw new Error("Choose a Firebase report file first.");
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
          summary: redactText(
            s.error || s.rationale || "Step failed in Firebase App Testing Agent",
            { maxLength: 1000 },
          ),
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
    };
  },
};

/**
 * Android Studio Journeys (Gradle / Android runner) adapter (v3).
 */
export const androidJourneysProviderAdapter: TesterProviderAdapter = {
  id: "cloud-journeys",
  version: "1.0.0",
  displayName: "Android Journeys",
  description:
    "Run Google Android Studio Journeys natural-language XML journeys via Gradle against an Android device or emulator.",
  supportedSurfaces: ["android"],
  supportsAI: false,
  supportsDeterministic: false,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,
  card: {
    summary: "Runs your Android Studio Journeys through Gradle",
    needsModel: false,
    watchMode: "results",
    goals: ["regression-suite"],
    limits: [],
    setupFields: [
      {
        key: "gradleTask",
        label: "Gradle task",
        kind: "text",
        placeholder: "validateDebugJourneysTest",
        defaultValue: "validateDebugJourneysTest",
        required: false,
      },
    ],
  },

  async preflight(
    setup: TesterSetup,
    probe: AdapterProbeContext,
  ): Promise<ResolvedRunCapabilities> {
    const hasGradle =
      existsSync(join(probe.cwd, "gradlew")) || existsSync(join(probe.cwd, "gradlew.bat"));
    return {
      ready: hasGradle,
      targetLabel: setup.deviceId || "Android Gradle Runner",
      providerLabel: "Android Journeys",
      executionMode: "Gradle Journeys task",
      setupReason: hasGradle ? null : "This project has no Gradle wrapper (gradlew).",
      setupAction: hasGradle ? null : "Open an Android project that has the Journeys plugin.",
      mediaMode: "artifacts",
      controls: [],
      evidenceKinds: ["journeys-report", "screenshots", "logs"],
      exportFormats: ["maestro"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: false,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const gradlew = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
    if (!existsSync(join(ctx.cwd, process.platform === "win32" ? "gradlew.bat" : "gradlew"))) {
      throw new Error(
        "Android Studio Journeys requires an Android project with a Gradle wrapper (gradlew).",
      );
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

    if (result.code === -1) throw new Error(`Couldn't start Gradle: ${result.output}`);
    const ok = result.code === 0;
    const step = ctx.recordStep({
      loopIndex: ctx.loopIndex,
      attemptId: ctx.attemptId,
      phase: "assert",
      status: ok ? "passed" : "failed",
      title: `Journeys Gradle task (${task})`,
      actionSummary: redactText(result.output || (ok ? "Passed" : `Failed (${result.code})`), {
        maxLength: 600,
      }),
      routeOrScreen: ctx.setup.deviceId || "android",
      durationMs: Date.now() - started,
    });

    if (!ok) {
      ctx.recordFinding({
        causalKey: `journeys:${task}`,
        title: `Android Journeys task failed: ${task}`,
        summary: redactText(result.output || `Gradle exited with code ${result.code}`, {
          maxLength: 1200,
        }),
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
    };
  },
};

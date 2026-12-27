import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import type { ResolvedRunCapabilities, TesterSetup, TesterSetupField } from "@t3tools/contracts";
import { parseStackFrames } from "../OracleSidecar.ts";
import { PLAYWRIGHT_PICTURE_HOOK } from "../pictureHook.ts";
import { redactText } from "../secretMask.ts";
import type {
  AdapterProbeContext,
  ProviderRunOutcome,
  TesterProviderAdapter,
  TesterRunContext,
} from "../types.ts";

/**
 * Custom FD3 Playwright reporter preserving the workspace's own config, fixtures,
 * projects, and retries while streaming structured step/failure/artifact events to Tester.
 */
const PLAYWRIGHT_FD3_REPORTER = `
const fs = require("node:fs");
const path = require("node:path");
function send(event) {
  try { fs.writeSync(3, JSON.stringify(event) + "\\n"); } catch {}
}
module.exports = class OmnitrixPlaywrightReporter {
  onBegin(_config, suite) {
    this.suite = suite;
    send({ type: "begin", count: suite.allTests().length });
  }
  onTestBegin(test, result) {
    send({
      type: "test_begin",
      id: test.id,
      title: test.titlePath().filter(Boolean).join(" › ").slice(0, 260),
      retry: result.retry,
    });
  }
  onStepEnd(test, _result, step) {
    if (step.category !== "test.step" && step.category !== "expect") return;
    send({
      type: "step",
      testId: test.id,
      title: (step.title || step.category).slice(0, 220),
      duration: step.duration || 0,
      error: step.error ? String(step.error.message || "").slice(0, 800) : null,
    });
  }
  onTestEnd(test, result) {
    const attachments = (result.attachments || [])
      .filter((a) => a.path)
      .map((a) => ({
        name: a.name || "attachment",
        contentType: a.contentType || "",
        path: a.path,
      }))
      .slice(0, 6);
    send({
      type: "test_end",
      id: test.id,
      title: test.titlePath().filter(Boolean).join(" › ").slice(0, 260),
      status: result.status,
      duration: result.duration || 0,
      retry: result.retry,
      error: result.error ? { message: String(result.error.message || "").slice(0, 1400), stack: String(result.error.stack || "").slice(0, 2000) } : null,
      attachments,
    });
  }
  onError(error) {
    send({ type: "error", detail: String(error.message || "Playwright setup error").slice(0, 1200) });
  }
  onEnd(result) {
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    for (const test of this.suite?.allTests() || []) {
      const outcome = test.outcome();
      if (outcome === "expected" || outcome === "flaky") passed += 1;
      else if (outcome === "skipped") skipped += 1;
      else if (outcome === "unexpected") {
        failed += 1;
        const last = test.results.at(-1);
        const relPaths = (last?.attachments || [])
          .filter((a) => a.path)
          .map((a) => ({ name: a.name, contentType: a.contentType || "", path: a.path }))
          .slice(0, 6);
        send({
          type: "failure",
          key: test.id,
          title: test.titlePath().filter(Boolean).join(" › ").slice(0, 260),
          message: String(last?.error?.message || "Unexpected Playwright test failure").slice(0, 1400),
          stack: String(last?.error?.stack || "").slice(0, 2000),
          attachments: relPaths,
        });
      }
    }
    send({ type: "end", status: result.status, passed, failed, skipped });
  }
};
`;

export function resolvePlaywrightCli(cwd: string): string | null {
  try {
    const req = createRequire(join(cwd, "package.json"));
    try {
      return req.resolve("@playwright/test/cli");
    } catch {
      return req.resolve("playwright/cli");
    }
  } catch {
    return null;
  }
}

export function detectWorkspacePlaywrightConfig(cwd: string): string | null {
  const candidates = [
    "playwright.config.ts",
    "playwright.config.mts",
    "playwright.config.js",
    "playwright.config.mjs",
    "playwright.config.cjs",
  ];
  for (const name of candidates) {
    const full = join(cwd, name);
    if (existsSync(full)) return full;
  }
  return null;
}

/** Playwright reads filters as patterns, so picked files are escaped; one filter per line. */
export function playwrightFilters(specFilter: string, cwd: string): string[] {
  const text = specFilter.trim();
  if (existsSync(join(cwd, text))) return [escapePattern(text)];
  return text
    .split(text.includes("\n") ? "\n" : /\s+/)
    .map((f) => f.trim())
    .filter((f) => f && !f.startsWith("-"))
    .map((f) => (existsSync(join(cwd, f)) ? escapePattern(f) : f));
}

const escapePattern = (path: string) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function readScreenshotAttachment(
  attachments: ReadonlyArray<{ name: string; contentType: string; path: string }>,
): Buffer | null {
  for (const att of attachments) {
    if (
      !/image\/(png|jpeg|webp)/i.test(att.contentType) &&
      !/\.(png|jpe?g|webp)$/i.test(att.path)
    ) {
      continue;
    }
    if (!existsSync(att.path)) continue;
    try {
      const buf = readFileSync(att.path);
      if (buf.byteLength <= 1_500_000) return buf;
    } catch {
      // Ignore unreadable attachment
    }
  }
  return null;
}

/** How the project's specs run. Shared with the tester that runs both. */
export const PLAYWRIGHT_MODE_FIELD: TesterSetupField = {
  key: "playwrightMode",
  label: "How Playwright runs",
  kind: "choice",
  help: "One at a time shows the test browser as it runs. Your config's way can be faster.",
  required: false,
  options: [
    { value: "workspace", label: "Use my config" },
    { value: "watch-live", label: "One at a time" },
  ],
  defaultValue: "workspace",
};

/** The panel answers setup fields through `providerOptions`; older setups set the mode directly. */
function runsOneAtATime(setup: TesterSetup): boolean {
  return (
    (setup.providerOptions[PLAYWRIGHT_MODE_FIELD.key] ?? setup.playwrightMode) === "watch-live"
  );
}

export const playwrightProviderAdapter: TesterProviderAdapter = {
  id: "playwright",
  version: "2.0.0",
  displayName: "Playwright",
  description:
    "Run workspace Playwright specs with existing fixtures & retries, or bind a Chromium project via Watch live mode.",
  supportedSurfaces: ["web", "mobile-web", "electron"],
  supportsAI: false,
  supportsDeterministic: true,
  supportsLiveView: false,
  supportsLivePause: false,
  supportsTakeover: false,
  supportsVisionOverlay: false,
  supportsAsyncCloud: false,
  supportsRemoteCancel: false,
  card: {
    summary: "Runs the Playwright tests saved in this project",
    needsModel: false,
    watchMode: "progress",
    goals: ["regression-suite"],
    limits: [],
    setupFields: [PLAYWRIGHT_MODE_FIELD],
  },

  async preflight(
    setup: TesterSetup,
    probe: AdapterProbeContext,
  ): Promise<ResolvedRunCapabilities> {
    const cli = resolvePlaywrightCli(probe.cwd);
    if (!cli) {
      return {
        ready: false,
        targetLabel: setup.url || "Workspace Playwright",
        providerLabel: "Playwright",
        executionMode: runsOneAtATime(setup) ? "One spec at a time" : "Your Playwright config",
        setupReason: "Playwright isn't installed in this project.",
        setupAction: "Install @playwright/test, then check again.",
        mediaMode: "artifacts",
        controls: [],
        evidenceKinds: ["trace", "screenshots", "logs"],
        exportFormats: ["playwright"],
        supportsVisionOverlay: false,
        supportsKnownStepTotal: true,
      };
    }

    const isWatchLive = runsOneAtATime(setup);
    const configPath = detectWorkspacePlaywrightConfig(probe.cwd);

    return {
      ready: true,
      targetLabel: configPath ? relative(probe.cwd, configPath) : "Workspace Playwright",
      providerLabel: "Playwright",
      executionMode: isWatchLive ? "One spec at a time" : "Your Playwright config",
      setupReason: null,
      setupAction: null,
      // The specs run in Playwright's own browser, so there is nothing to pause or take over.
      mediaMode: "artifacts",
      controls: [],
      evidenceKinds: ["screenshots", "trace", "logs"],
      exportFormats: ["playwright"],
      supportsVisionOverlay: false,
      supportsKnownStepTotal: true,
    };
  },

  async run(ctx: TesterRunContext): Promise<ProviderRunOutcome> {
    const cli = resolvePlaywrightCli(ctx.cwd);
    if (!cli) {
      throw new Error("Install @playwright/test in this workspace before running its suite.");
    }

    const isWatchLive = runsOneAtATime(ctx.setup);
    const scratch = await mkdtemp(join(tmpdir(), "omnitrix-playwright-"));

    let watching: ReturnType<typeof setInterval> | null = null;
    try {
      const reporterScript = join(scratch, "omnitrix-reporter.cjs");
      await writeFile(reporterScript, PLAYWRIGHT_FD3_REPORTER, { mode: 0o600 });
      await ctx.checkpoint();

      const args = [cli, "test"];
      if (ctx.setup.specFilter.trim()) {
        args.push(...playwrightFilters(ctx.setup.specFilter, ctx.cwd));
      }
      if (isWatchLive) {
        args.push("--workers=1");
      }

      // One spec at a time can be watched: the workers save pictures of the test browser.
      const picture = join(scratch, "picture.jpg");
      const hook = join(scratch, "omnitrix-picture.cjs");
      if (isWatchLive) {
        await writeFile(hook, PLAYWRIGHT_PICTURE_HOOK, { mode: 0o600 });
        let shown = 0;
        watching = setInterval(() => {
          try {
            const { mtimeMs } = statSync(picture);
            if (mtimeMs === shown) return;
            shown = mtimeMs;
            ctx.showPicture?.(readFileSync(picture).toString("base64"));
          } catch {
            // No picture yet.
          }
        }, 700);
      }

      const proc = spawn("node", args, {
        cwd: ctx.cwd,
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        env: {
          ...process.env,
          PW_TEST_REPORTER: reporterScript,
          FORCE_COLOR: "0",
          ...(ctx.setup.url ? { PLAYWRIGHT_TEST_BASE_URL: ctx.setup.url } : {}),
          ...(isWatchLive
            ? {
                OMNITRIX_TESTER_WATCH_LIVE: "1",
                OMNITRIX_TESTER_PICTURE: picture,
                NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require ${JSON.stringify(hook)}`]
                  .filter(Boolean)
                  .join(" "),
              }
            : {}),
        },
        stdio: ["ignore", "ignore", "pipe", "pipe"],
      });

      let stderrTail = "";
      proc.stderr?.on("data", (chunk: Buffer) => {
        if (stderrTail.length < 3000) stderrTail += chunk.toString("utf8");
      });

      const done = new Promise<number | null>((resolve, reject) => {
        proc.once("error", reject);
        proc.once("close", resolve);
      });

      const terminate = () => {
        if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return;
        if (process.platform === "win32") {
          spawn("taskkill", ["/pid", String(proc.pid), "/t", "/f"], {
            windowsHide: true,
            stdio: "ignore",
          }).on("error", () => proc.kill());
        } else {
          try {
            process.kill(-proc.pid, "SIGKILL");
          } catch {
            proc.kill("SIGKILL");
          }
        }
      };

      ctx.signal.addEventListener("abort", terminate, { once: true });

      let seenEnd = false;
      let passed = 0;
      let failed = 0;
      let skipped = 0;
      let lastError = "";
      const stepByTestId = new Map<string, { seq: number; stepId: string }>();

      const lines = createInterface({ input: proc.stdio[3] as Readable });
      lines.on("line", (line) => {
        if (ctx.signal.aborted || line.length > 32_000) return;
        try {
          const event = JSON.parse(line) as Record<string, unknown>;
          if (event.type === "begin" && typeof event.count === "number") {
            ctx.setKnownStepTotal(event.count);
            ctx.setPhaseDetail(`Running 0 of ${event.count} specs`);
            ctx.recordStep({
              loopIndex: ctx.loopIndex,
              attemptId: ctx.attemptId,
              phase: "plan",
              status: "passed",
              title: "Playwright suite started",
              actionSummary: `${event.count} test(s) discovered`,
              routeOrScreen: ctx.setup.url || "workspace",
            });
          } else if (event.type === "test_begin" && typeof event.title === "string") {
            ctx.setPhaseDetail(event.title);
          } else if (event.type === "test_end" && typeof event.title === "string") {
            const statusStr = String(event.status ?? "failed");
            const attachments = Array.isArray(event.attachments)
              ? (event.attachments as Array<{ name: string; contentType: string; path: string }>)
              : [];
            const frameBuf = readScreenshotAttachment(attachments);
            const rec = ctx.recordStep({
              loopIndex: ctx.loopIndex,
              attemptId: ctx.attemptId,
              phase: "assert",
              status:
                statusStr === "passed" ? "passed" : statusStr === "skipped" ? "skipped" : "failed",
              title: event.title,
              actionSummary: `${statusStr} · ${Number(event.duration ?? 0)} ms (attempt ${Number(event.retry ?? 0) + 1})`,
              routeOrScreen: ctx.setup.url || "playwright",
              durationMs: Number(event.duration ?? 0),
              afterFrame: frameBuf,
            });
            if (typeof event.id === "string") stepByTestId.set(event.id, rec);
          } else if (event.type === "error" && typeof event.detail === "string") {
            lastError = redactText(event.detail, { maxLength: 1200 });
          } else if (event.type === "failure" && typeof event.title === "string") {
            const attachments = Array.isArray(event.attachments)
              ? (event.attachments as Array<{ name: string; contentType: string; path: string }>)
              : [];
            const relPaths = attachments
              .map((a) => {
                const rel = relative(ctx.cwd, a.path);
                return rel && !rel.startsWith("..") && !isAbsolute(rel)
                  ? `${a.name}: ${rel}`
                  : null;
              })
              .filter((v): v is string => v !== null);
            const message = redactText(String(event.message ?? "Test failed"), { maxLength: 1200 });
            const stack = typeof event.stack === "string" ? event.stack : undefined;
            const frames = parseStackFrames(stack, ctx.cwd);
            const stepInfo =
              typeof event.key === "string" ? stepByTestId.get(event.key) : undefined;
            const frameBuf = readScreenshotAttachment(attachments);
            ctx.recordFinding({
              causalKey: `pw:${String(event.key ?? event.title)}`,
              title: event.title,
              summary: [message, ...relPaths].join("\n"),
              category: "app_defect",
              severity: "high",
              confidence: "confirmed",
              expected: `Playwright test "${event.title}" passes`,
              actual: message,
              routeOrScreen: ctx.setup.url || "playwright",
              reproSteps: [
                `Run Playwright spec: ${event.title}`,
                ...relPaths.map((p) => `Inspect artifact: ${p}`),
              ],
              stepSeq: stepInfo?.seq ?? null,
              stepId: stepInfo?.stepId ?? null,
              frame: frameBuf,
              signals:
                frames.length > 0
                  ? [
                      {
                        id: `pw_sig_${Date.now()}`,
                        kind: "page_error",
                        severity: "high",
                        at: Date.now(),
                        stepSeq: stepInfo?.seq ?? null,
                        navigationId: 1,
                        message,
                        detail: redactText(stack ?? message, { maxLength: 1800 }),
                        routeOrScreen: ctx.setup.url || "playwright",
                        causalKey: `pw:${String(event.key ?? event.title)}`,
                        stackFrames: frames,
                        request: null,
                      },
                    ]
                  : [],
              verificationRecipe: {
                routeOrScreen: ctx.setup.url || "playwright",
                steps: [{ intent: `Run Playwright test "${event.title}"`, action: "playwright" }],
                expectedAssertion: `Playwright test "${event.title}" passes`,
                expectedAbsentSignals: [`pw:${String(event.key ?? event.title)}`],
              },
            });
          } else if (event.type === "end") {
            seenEnd = true;
            passed = Number(event.passed ?? 0);
            failed = Number(event.failed ?? 0);
            skipped = Number(event.skipped ?? 0);
            if (event.status !== "passed") {
              lastError ||= `Playwright finished with status "${String(event.status)}".`;
            }
          }
        } catch (err) {
          lastError =
            err instanceof Error ? err.message : "Could not parse Playwright event stream.";
          terminate();
        }
      });

      try {
        if (ctx.signal.aborted) terminate();
        const code = await done;
        ctx.signal.throwIfAborted();
        if (!seenEnd || (!failed && (code !== 0 || (lastError && passed === 0)))) {
          const detail =
            lastError ||
            redactText(stderrTail, { maxLength: 800 }) ||
            "No completed Playwright checks. Verify your Playwright configuration and test match.";
          throw new Error(detail);
        }
        ctx.recordStep({
          loopIndex: ctx.loopIndex,
          attemptId: ctx.attemptId,
          phase: "assert",
          status: failed > 0 ? "failed" : "passed",
          title: "Playwright suite complete",
          actionSummary: `${passed} passed · ${failed} failed · ${skipped} skipped`,
          routeOrScreen: ctx.setup.url || "playwright",
        });
        return {
          completedChecks: passed + failed,
          passedChecks: passed,
          failedChecks: failed,
          blockedChecks: 0,
          skippedChecks: skipped,
          summary: `${passed} passed · ${failed} failed${skipped > 0 ? ` · ${skipped} skipped` : ""}`,
        };
      } finally {
        lines.close();
        ctx.signal.removeEventListener("abort", terminate);
      }
    } finally {
      if (watching) clearInterval(watching);
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  },
};

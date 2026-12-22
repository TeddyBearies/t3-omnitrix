import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { spawn } from "node:child_process";
import type { ConsoleMessage, Frame, Page, Response, Worker } from "playwright-core";
import type { FailedRequestEvidence, OracleSignal, SourceStackFrame } from "@t3tools/contracts";
import { AhoCorasickMasker, normalizeForFingerprint, redactText } from "./secretMask.ts";

export const RESPONSE_BODY_TIMEOUT_MS = 5_000;
export const RESPONSE_BODY_MAX_CHARS = 10_000;
export const STUCK_SPINNER_THRESHOLD_MS = 15_000;

const IGNORE_LIST_PATTERNS = [
  /node_modules\//i,
  /\/@vite\//i,
  /\/@fs\//i,
  /\/__vite/i,
  /webpack-internal/i,
  /chunk-[a-z0-9]+\.js/i,
  /^node:/i,
  /^chrome-extension:/i,
  /^eval\b/i,
];

const REACT_ERROR_PATTERNS = [
  /hydration failed/i,
  /text content did not match/i,
  /minified react error/i,
  /the above error occurred in the <[^>]+> component/i,
  /uncaught .*error boundary/i,
];

/** Chrome's line for a request that got no answer at all, with the reason it gives. */
const NO_ANSWER = /^Failed to load resource: net::(ERR_[A-Z_]+)/;
/** The page or an extension dropped the request itself, so nothing is broken. */
const DROPPED_ON_PURPOSE = new Set(["ERR_ABORTED", "ERR_BLOCKED_BY_CLIENT"]);
const ASK_AGAIN_AFTER_MS = 800;

/** Whether an address answers now. Any status counts: this only settles a lost connection. */
async function answersNow(url: string): Promise<boolean> {
  await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_AFTER_MS));
  return fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4_000) }).then(
    () => true,
    () => false,
  );
}

export interface OracleSidecarOptions {
  readonly cwd: string;
  readonly allowedOrigins: ReadonlySet<string>;
  readonly knownSecrets: ReadonlyArray<string>;
  readonly getStepSeq: () => number | null;
  readonly onSignal: (signal: OracleSignal) => void;
}

export interface DomAuditResult {
  readonly brokenImages: number;
  readonly brokenImageSrcs: ReadonlyArray<string>;
  readonly viewportWidth: number;
  readonly scrollWidth: number;
  readonly clippedControls: ReadonlyArray<string>;
  readonly blankScreen: boolean;
  readonly activeSpinnerCount: number;
  readonly errorBoundaryText: string | null;
}

interface CustomStateCheck {
  readonly name: string;
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  readonly timeoutMs?: number;
}

interface ProjectTesterConfig {
  readonly stateChecks?: ReadonlyArray<CustomStateCheck>;
  readonly beforeLoopReset?: string;
}

function signalId(seed: string): string {
  return "sig_" + createHash("sha256").update(seed).digest("hex").slice(0, 14);
}

/**
 * Parses JS stack traces into structured frames, flagging third-party / bundler
 * frames via ignore-list heuristics and mapping local workspace paths cleanly.
 */
export function parseStackFrames(stack: string | undefined, cwd: string): SourceStackFrame[] {
  if (!stack) return [];
  const lines = stack.split("\n").slice(0, 24);
  const frames: SourceStackFrame[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const match =
      line.match(
        /^at\s+(?:(?<fn>[^\s(]+)\s+)?\(?(?<file>https?:\/\/[^):\s]+|\/[^):\s]+|[A-Za-z]:\\[^):\s]+):(?<line>\d+):(?<col>\d+)\)?/,
      ) ??
      line.match(/^(?<fn>[^@]*)@(?<file>https?:\/\/[^:\s]+|\/[^:\s]+):(?<line>\d+):(?<col>\d+)/);
    if (!match?.groups?.file) continue;

    const rawFile = match.groups.file;
    const lineNum = Number.parseInt(match.groups.line ?? "", 10);
    const colNum = Number.parseInt(match.groups.col ?? "", 10);
    const fn = match.groups.fn?.trim() || null;

    let workspaceRelative: string | null = null;
    if (rawFile.startsWith("http://") || rawFile.startsWith("https://")) {
      try {
        const pathname = decodeURIComponent(new URL(rawFile).pathname).replace(/^\/+/, "");
        const candidate = join(cwd, pathname);
        if (existsSync(candidate)) {
          workspaceRelative = pathname;
        }
      } catch {
        // Keep null
      }
    } else if (isAbsolute(rawFile)) {
      const rel = relative(cwd, rawFile);
      if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
        workspaceRelative = rel;
      }
    }

    const ignored =
      !workspaceRelative && IGNORE_LIST_PATTERNS.some((pattern) => pattern.test(rawFile));

    frames.push({
      file: workspaceRelative ?? rawFile,
      line: Number.isFinite(lineNum) ? lineNum : null,
      column: Number.isFinite(colNum) ? colNum : null,
      functionName: fn,
      ignored,
      workspaceRelative,
    });
  }

  // Sort workspace frames first while preserving relative order inside each group
  return [...frames.filter((f) => !f.ignored), ...frames.filter((f) => f.ignored)];
}

export function formatStackFrames(frames: ReadonlyArray<SourceStackFrame>): string | null {
  if (frames.length === 0) return null;
  return frames
    .slice(0, 12)
    .map((f) => {
      const loc =
        f.line !== null ? `${f.file}:${f.line}${f.column !== null ? `:${f.column}` : ""}` : f.file;
      const prefix = f.ignored ? "  [lib] " : "  at ";
      return `${prefix}${f.functionName ? `${f.functionName} (${loc})` : loc}`;
    })
    .join("\n");
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * Reads optional `.omnitrix/tester.json` project state-assertion hooks.
 */
export function loadProjectTesterConfig(cwd: string): ProjectTesterConfig | null {
  const path = join(cwd, ".omnitrix", "tester.json");
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as ProjectTesterConfig;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Multi-signal passive diagnostic sidecar attached to a Playwright Page.
 *
 * Implements:
 * - SPA-safe navigation scoping (`framenavigated` with document change only)
 * - Page + Web Worker uncaught exceptions with ignore-listed stack frames
 * - Console errors & React hydration/error-boundary detection
 * - HTTP 4xx/5xx + 5s-timeout bounded response inspection + GraphQL `200 OK { errors }`
 * - Isolated-world DOM integrity audit (broken images, overflow, clipped controls,
 *   blank white screen, and stuck loading spinners > 15s)
 * - Steel-style Aho-Corasick + regex redaction before any signal is stored
 */
export class OracleSidecar {
  private readonly masker: AhoCorasickMasker;
  private readonly signals: OracleSignal[] = [];
  private readonly seenKeys = new Set<string>();
  private readonly pendingReads = new Set<Promise<void>>();
  private readonly attachedWorkers = new Set<Worker>();
  private navigationId = 1;
  private lastMainDocumentUrl = "";
  private spinnerFirstSeenAt: number | null = null;
  private closed = false;
  private pausedForSensitive = false;
  private page: Page | null = null;

  private readonly onPageError: (error: Error) => void;
  private readonly onCrash: () => void;
  private readonly onConsole: (message: ConsoleMessage) => void;
  private readonly onResponse: (response: Response) => void;
  private readonly onFrameNavigated: (frame: Frame) => void;
  private readonly onWorker: (worker: Worker) => void;

  private readonly opts: OracleSidecarOptions;

  constructor(opts: OracleSidecarOptions) {
    this.opts = opts;
    this.masker = new AhoCorasickMasker(opts.knownSecrets);

    this.onFrameNavigated = (frame) => {
      if (this.closed || !this.page || frame !== this.page.mainFrame()) return;
      const nextUrl = frame.url();
      // Rotate navigation bucket only on document origin/path transitions (SPA-safe)
      const prevBase = this.lastMainDocumentUrl.split("#")[0]?.split("?")[0] ?? "";
      const nextBase = nextUrl.split("#")[0]?.split("?")[0] ?? "";
      if (prevBase && nextBase && prevBase !== nextBase) {
        this.navigationId += 1;
        this.spinnerFirstSeenAt = null;
      }
      this.lastMainDocumentUrl = nextUrl;
    };

    this.onPageError = (error) => {
      if (this.closed || this.pausedForSensitive || !this.page) return;
      if (!this.isAllowedUrl(this.page.url())) return;
      const cleanMessage = this.clean(error.message || "Uncaught page exception", 600);
      const frames = parseStackFrames(error.stack, this.opts.cwd);
      const stackText = formatStackFrames(frames) ?? this.clean(error.stack ?? "", 1800);
      this.pushSignal({
        kind: "page_error",
        severity: "blocker",
        message: cleanMessage,
        detail: stackText || cleanMessage,
        routeOrScreen: this.safeRoute(this.page.url()),
        causalKey: `page_error:${normalizeForFingerprint(cleanMessage)}`,
        stackFrames: frames,
        request: null,
      });
    };

    this.onConsole = (message) => {
      if (this.closed || this.pausedForSensitive || !this.page) return;
      if (message.type() !== "error") return;
      if (!this.isAllowedUrl(this.page.url())) return;

      const text = this.clean(message.text(), 1000);
      if (
        !text ||
        text === "Failed to load resource: the server responded with a status of 404 (Not Found)"
      ) {
        // 4xx/5xx requests are captured with richer structured request evidence by onResponse
        return;
      }
      const loc = message.location();
      const ownResource = Boolean(loc.url) && this.isAllowedUrl(loc.url);
      // onResponse reports the app's own failed requests, with more to go on.
      if (ownResource && text.startsWith("Failed to load resource: the server responded")) return;
      const noAnswer = NO_ANSWER.exec(text)?.[1];
      if (noAnswer && DROPPED_ON_PURPOSE.has(noAnswer)) return;
      if (noAnswer && ownResource) {
        this.trackRead(this.reportIfUnreachable(loc.url, noAnswer));
        return;
      }
      const locFrames = loc.url
        ? parseStackFrames(
            `at ${loc.url}:${(loc.lineNumber ?? 0) + 1}:${(loc.columnNumber ?? 0) + 1}`,
            this.opts.cwd,
          )
        : [];
      const isReactCrash = REACT_ERROR_PATTERNS.some((re) => re.test(text));
      this.pushSignal({
        kind: "console_error",
        severity: isReactCrash ? "blocker" : "high",
        message: isReactCrash ? `Framework error: ${text.slice(0, 180)}` : text.slice(0, 220),
        detail: text,
        routeOrScreen: this.safeRoute(this.page.url()),
        causalKey: `console:${normalizeForFingerprint(text.slice(0, 200))}`,
        stackFrames: locFrames,
        request: null,
      });
    };

    this.onResponse = (response) => {
      if (this.closed || this.pausedForSensitive) return;
      const rawUrl = response.url();
      if (!this.isAllowedUrl(rawUrl)) return;
      const status = response.status();
      const method = response.request().method();
      const route = this.safeRoute(rawUrl);
      // Browsers ask for this on their own, and hardly any local app has one.
      if (route === "/favicon.ico") return;

      if (status >= 400) {
        const readWork = (async () => {
          let bodySnippet: string | undefined;
          const contentType = response.headers()["content-type"] ?? "";
          if (/json|text|xml|problem/i.test(contentType)) {
            const text = await withTimeout(response.text(), RESPONSE_BODY_TIMEOUT_MS);
            if (text && !this.closed && !this.pausedForSensitive) {
              bodySnippet = this.clean(text.slice(0, RESPONSE_BODY_MAX_CHARS), 900);
            }
          }
          if (this.closed || this.pausedForSensitive) return;
          const req: FailedRequestEvidence = {
            method,
            url: route,
            status,
            ...(bodySnippet ? { bodySnippet } : {}),
          };
          this.pushSignal({
            kind: "http_error",
            severity: status >= 500 ? "blocker" : "high",
            message: `${method} ${route} returned HTTP ${status}`,
            detail: bodySnippet
              ? `${method} ${route} (${status})\n${bodySnippet}`
              : `${method} ${route} (${status})`,
            routeOrScreen: this.safeRoute(this.page?.url() ?? rawUrl),
            causalKey: `http:${method}:${normalizeForFingerprint(route)}:${status}`,
            stackFrames: [],
            request: req,
          });
        })();
        this.trackRead(readWork);
        return;
      }

      // Sniff 200 OK GraphQL responses for `{ errors: [...] }`
      const contentType = response.headers()["content-type"] ?? "";
      const isJson = /application\/json|application\/graphql-response\+json/i.test(contentType);
      const isLikelyGraphql = /graphql/i.test(route) || (method === "POST" && isJson);
      if (status === 200 && isJson && isLikelyGraphql && this.pendingReads.size < 10) {
        const contentLength = Number(response.headers()["content-length"] ?? "0");
        if (contentLength > 256_000) return;
        const readWork = (async () => {
          const text = await withTimeout(response.text(), RESPONSE_BODY_TIMEOUT_MS);
          if (!text || this.closed || this.pausedForSensitive) return;
          if (text.length > RESPONSE_BODY_MAX_CHARS * 4) return;
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            return;
          }
          if (!parsed || typeof parsed !== "object") return;
          const obj = parsed as { errors?: unknown; error?: unknown };
          const gqlErrors: string[] = [];
          if (Array.isArray(obj.errors) && obj.errors.length > 0) {
            for (const entry of obj.errors.slice(0, 5)) {
              if (typeof entry === "string") gqlErrors.push(this.clean(entry, 300));
              else if (entry && typeof entry === "object" && "message" in entry) {
                gqlErrors.push(this.clean(String((entry as { message: unknown }).message), 300));
              }
            }
          } else if (typeof obj.error === "string" && obj.error.trim() && /graphql/i.test(route)) {
            gqlErrors.push(this.clean(obj.error, 300));
          }
          if (gqlErrors.length === 0) return;
          const req: FailedRequestEvidence = {
            method,
            url: route,
            status: 200,
            bodySnippet: this.clean(gqlErrors.join("; "), 800),
            graphqlErrors: gqlErrors,
          };
          this.pushSignal({
            kind: "graphql_error",
            severity: "high",
            message: `GraphQL error on ${method} ${route}: ${gqlErrors[0]}`,
            detail: `${method} ${route} returned 200 OK with ${gqlErrors.length} error(s):\n${gqlErrors.join("\n")}`,
            routeOrScreen: this.safeRoute(this.page?.url() ?? rawUrl),
            causalKey: `graphql:${normalizeForFingerprint(route)}:${normalizeForFingerprint(gqlErrors[0] ?? "")}`,
            stackFrames: [],
            request: req,
          });
        })();
        this.trackRead(readWork);
      }
    };

    this.onCrash = () => {
      if (this.closed || !this.page) return;
      this.pushSignal({
        kind: "crash",
        severity: "blocker",
        message: "Browser renderer process crashed",
        detail: `Page crashed while inspecting ${this.safeRoute(this.page.url())}.`,
        routeOrScreen: this.safeRoute(this.page.url()),
        causalKey: `crash:${normalizeForFingerprint(this.safeRoute(this.page.url()))}`,
        stackFrames: [],
        request: null,
      });
    };

    this.onWorker = (worker) => {
      if (this.closed || this.attachedWorkers.has(worker)) return;
      this.attachedWorkers.add(worker);
      // Capture worker console errors if supported by this Playwright version
      const anyWorker = worker as unknown as {
        on?: (ev: string, fn: (arg: unknown) => void) => void;
      };
      anyWorker.on?.("console", (msg: unknown) => {
        if (this.closed || this.pausedForSensitive) return;
        const cMsg = msg as { type?: () => string; text?: () => string };
        if (cMsg.type?.() !== "error") return;
        const text = this.clean(cMsg.text?.() ?? "Worker error", 800);
        this.pushSignal({
          kind: "worker_error",
          severity: "high",
          message: `Worker error: ${text.slice(0, 180)}`,
          detail: text,
          routeOrScreen: this.safeRoute(this.page?.url() ?? worker.url()),
          causalKey: `worker_error:${normalizeForFingerprint(text.slice(0, 180))}`,
          stackFrames: [],
          request: null,
        });
      });
      worker.on("close", () => this.attachedWorkers.delete(worker));
    };
  }

  attach(page: Page): void {
    this.detach();
    this.page = page;
    this.lastMainDocumentUrl = page.url();
    page.on("pageerror", this.onPageError);
    page.on("crash", this.onCrash);
    page.on("console", this.onConsole);
    page.on("response", this.onResponse);
    page.on("framenavigated", this.onFrameNavigated);
    page.on("worker", this.onWorker);
    for (const worker of page.workers()) {
      this.onWorker(worker);
    }
  }

  setPausedForSensitive(paused: boolean): void {
    this.pausedForSensitive = paused;
  }

  /**
   * Runs a lightweight isolated-world DOM & visual integrity audit on the page.
   */
  async auditPage(page: Page): Promise<DomAuditResult | null> {
    if (this.closed || this.pausedForSensitive) return null;
    if (!this.isAllowedUrl(page.url())) return null;

    const audit = await page
      .evaluate(() => {
        const g = globalThis as any;
        const doc = g.document;
        const win = g.window;
        const isVisible = (el: any) => {
          const rects = el.getClientRects();
          if (!rects || rects.length === 0) return false;
          const style = g.getComputedStyle(el);
          return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
        };
        const brokenImgs = Array.from(doc.images as any[]).filter(
          (img: any) =>
            isVisible(img) && img.complete && Boolean(img.currentSrc) && img.naturalWidth === 0,
        );
        const viewportWidth = Number(win.innerWidth || 0);
        const scrollWidth = Number(doc.documentElement?.scrollWidth || 0);

        const clipped: string[] = [];
        const interactive = doc.querySelectorAll(
          'button,a[href],[role="button"],input[type="submit"]',
        );
        for (const el of Array.from(interactive as any[]).slice(0, 120)) {
          if (!isVisible(el)) continue;
          const rect = el.getBoundingClientRect();
          if (
            rect.width > 12 &&
            rect.height > 12 &&
            (rect.right > viewportWidth + 4 || rect.left < -4)
          ) {
            const label = String(el.getAttribute("aria-label") || el.innerText || el.tagName || "")
              .trim()
              .slice(0, 60);
            if (label) clipped.push(label);
            if (clipped.length >= 5) break;
          }
        }

        const bodyText = String(doc.body?.innerText || "").trim();
        const blankScreen =
          doc.readyState === "complete" &&
          bodyText.length === 0 &&
          doc.querySelectorAll("canvas,svg,img,video,iframe").length === 0;

        const spinners = Array.from(
          doc.querySelectorAll(
            '[role="progressbar"],[aria-busy="true"],[data-loading="true"],.spinner,.loading-spinner',
          ) as any[],
        ).filter(isVisible);

        const boundary = doc.querySelector('[data-error-boundary],[role="alert"].error-boundary');
        const errorBoundaryText =
          boundary && isVisible(boundary)
            ? String(boundary.textContent || "")
                .trim()
                .slice(0, 300)
            : null;

        return {
          brokenImages: brokenImgs.length,
          brokenImageSrcs: brokenImgs
            .slice(0, 4)
            .map((i: any) => String(i.currentSrc || "").slice(0, 160)),
          viewportWidth,
          scrollWidth,
          clippedControls: clipped,
          blankScreen,
          activeSpinnerCount: spinners.length,
          errorBoundaryText,
        };
      })
      .catch(() => null);

    if (!audit) return null;
    const route = this.safeRoute(page.url());

    if (audit.blankScreen) {
      this.pushSignal({
        kind: "blank_screen",
        severity: "blocker",
        message: `Blank screen detected on ${route}`,
        detail: `Document finished loading on ${route} with zero visible text or media elements.`,
        routeOrScreen: route,
        causalKey: `blank_screen:${normalizeForFingerprint(route)}`,
        stackFrames: [],
        request: null,
      });
    }

    if (audit.errorBoundaryText) {
      const cleanBoundary = this.clean(audit.errorBoundaryText, 300);
      this.pushSignal({
        kind: "page_error",
        severity: "blocker",
        message: `Error boundary rendered on ${route}`,
        detail: cleanBoundary,
        routeOrScreen: route,
        causalKey: `error_boundary:${normalizeForFingerprint(route)}:${normalizeForFingerprint(cleanBoundary)}`,
        stackFrames: [],
        request: null,
      });
    }

    if (audit.scrollWidth > audit.viewportWidth + 2) {
      this.pushSignal({
        kind: "layout_overflow",
        severity: audit.viewportWidth <= 480 ? "high" : "medium",
        message: `Horizontal overflow (${audit.scrollWidth}px in ${audit.viewportWidth}px viewport)`,
        detail: `Page ${route} content width is ${audit.scrollWidth}px inside a ${audit.viewportWidth}px viewport.`,
        routeOrScreen: route,
        causalKey: `overflow:${normalizeForFingerprint(route)}:${audit.viewportWidth <= 480 ? "mobile" : "desktop"}`,
        stackFrames: [],
        request: null,
      });
    }

    if (audit.clippedControls.length > 0) {
      const labels = audit.clippedControls.map((c) => this.clean(c, 60));
      this.pushSignal({
        kind: "clipped_control",
        severity: "high",
        message: `Interactive control clipped off-screen (${labels[0]})`,
        detail: `Controls extending past viewport width (${audit.viewportWidth}px) on ${route}: ${labels.join(", ")}`,
        routeOrScreen: route,
        causalKey: `clipped:${normalizeForFingerprint(route)}:${normalizeForFingerprint(labels[0] ?? "")}`,
        stackFrames: [],
        request: null,
      });
    }

    if (audit.brokenImages > 0) {
      this.pushSignal({
        kind: "broken_image",
        severity: "medium",
        message: `${audit.brokenImages} broken image(s) on ${route}`,
        detail: audit.brokenImageSrcs.map((s) => this.clean(s, 180)).join("\n"),
        routeOrScreen: route,
        causalKey: `broken_image:${normalizeForFingerprint(route)}`,
        stackFrames: [],
        request: null,
      });
    }

    if (audit.activeSpinnerCount > 0) {
      const now = Date.now();
      if (this.spinnerFirstSeenAt === null) {
        this.spinnerFirstSeenAt = now;
      } else if (now - this.spinnerFirstSeenAt >= STUCK_SPINNER_THRESHOLD_MS) {
        this.pushSignal({
          kind: "stuck_spinner",
          severity: "high",
          message: `Loading spinner stuck for >${Math.round((now - this.spinnerFirstSeenAt) / 1000)}s on ${route}`,
          detail: `${audit.activeSpinnerCount} visible loading indicator(s) remained active on ${route}.`,
          routeOrScreen: route,
          causalKey: `stuck_spinner:${normalizeForFingerprint(route)}`,
          stackFrames: [],
          request: null,
        });
      }
    } else {
      this.spinnerFirstSeenAt = null;
    }

    return audit;
  }

  /**
   * Executes optional project state-assertion hooks declared in `.omnitrix/tester.json`.
   */
  async runProjectStateChecks(routeOrScreen: string): Promise<void> {
    const config = loadProjectTesterConfig(this.opts.cwd);
    if (!config?.stateChecks?.length) return;

    for (const check of config.stateChecks.slice(0, 6)) {
      if (this.closed) return;
      const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
        const proc = spawn(check.command, [...(check.args ?? [])], {
          cwd: this.opts.cwd,
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let buf = "";
        const append = (chunk: Buffer) => {
          if (buf.length < 4000) buf += chunk.toString("utf8");
        };
        proc.stdout?.on("data", append);
        proc.stderr?.on("data", append);
        const timer = setTimeout(() => {
          proc.kill("SIGKILL");
          resolve({ code: -1, output: "State check timed out." });
        }, check.timeoutMs ?? 15_000);
        proc.once("error", (err) => {
          clearTimeout(timer);
          resolve({ code: -1, output: err.message });
        });
        proc.once("close", (code) => {
          clearTimeout(timer);
          resolve({ code, output: buf });
        });
      });

      if (result.code !== 0) {
        this.pushSignal({
          kind: "state_assertion",
          severity: "high",
          message: `State check "${check.name}" failed`,
          detail: this.clean(result.output || `Exited with status ${result.code}`, 1200),
          routeOrScreen,
          causalKey: `state_check:${normalizeForFingerprint(check.name)}`,
          stackFrames: [],
          request: null,
        });
      }
    }
  }

  /**
   * Manually records a signal from external/mobile/desktop collectors (e.g., iOS dSYM crash or logcat).
   */
  recordExternalSignal(
    input: Omit<OracleSignal, "id" | "at" | "stepSeq" | "navigationId">,
  ): OracleSignal | null {
    if (this.closed) return null;
    return this.pushSignal({
      ...input,
      message: this.clean(input.message, 500),
      detail: this.clean(input.detail, 2000),
    });
  }

  getSignals(): ReadonlyArray<OracleSignal> {
    return this.signals;
  }

  getSignalsSince(index: number): ReadonlyArray<OracleSignal> {
    return this.signals.slice(index);
  }

  async drain(timeoutMs = 2000): Promise<void> {
    if (this.pendingReads.size === 0) return;
    await withTimeout(Promise.allSettled([...this.pendingReads]), timeoutMs);
  }

  detach(): void {
    if (!this.page) return;
    this.page.off("pageerror", this.onPageError);
    this.page.off("crash", this.onCrash);
    this.page.off("console", this.onConsole);
    this.page.off("response", this.onResponse);
    this.page.off("framenavigated", this.onFrameNavigated);
    this.page.off("worker", this.onWorker);
    this.page = null;
    this.attachedWorkers.clear();
  }

  close(): void {
    this.closed = true;
    this.detach();
  }

  /** One dropped connection is a hiccup. A request that still gets no answer is a bug. */
  private async reportIfUnreachable(url: string, reason: string): Promise<void> {
    const page = this.page?.url() ?? url;
    if (await answersNow(url)) return;
    if (this.closed || this.pausedForSensitive) return;
    const route = this.safeRoute(url);
    this.pushSignal({
      kind: "console_error",
      severity: "high",
      message: `Couldn't load ${route}: no answer from the server`,
      detail: `${url} failed with ${reason}, and still didn't answer a moment later.`,
      routeOrScreen: this.safeRoute(page),
      causalKey: `unreachable:${normalizeForFingerprint(route)}`,
      stackFrames: [],
      request: null,
    });
  }

  private trackRead(work: Promise<void>): void {
    this.pendingReads.add(work);
    void work.finally(() => this.pendingReads.delete(work));
  }

  private clean(text: string, maxLength: number): string {
    return redactText(text, { masker: this.masker, maxLength });
  }

  private isAllowedUrl(urlString: string): boolean {
    try {
      const parsed = new URL(urlString);
      return this.opts.allowedOrigins.size === 0 || this.opts.allowedOrigins.has(parsed.origin);
    } catch {
      return false;
    }
  }

  private safeRoute(urlString: string): string {
    try {
      const parsed = new URL(urlString);
      return parsed.pathname || "/";
    } catch {
      return "/";
    }
  }

  private pushSignal(
    input: Omit<OracleSignal, "id" | "at" | "stepSeq" | "navigationId">,
  ): OracleSignal | null {
    const dedupeKey = `${this.navigationId}:${input.causalKey}`;
    if (this.seenKeys.has(dedupeKey)) return null;
    this.seenKeys.add(dedupeKey);

    const signal: OracleSignal = {
      id: signalId(`${Date.now()}:${this.signals.length}:${input.causalKey}`),
      at: Date.now(),
      stepSeq: this.opts.getStepSeq(),
      navigationId: this.navigationId,
      ...input,
    };
    this.signals.push(signal);
    this.opts.onSignal(signal);
    return signal;
  }
}

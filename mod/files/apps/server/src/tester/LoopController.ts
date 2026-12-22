import type { BugTicket, LoopRecord, TesterSetup } from "@t3tools/contracts";

export interface CircuitBreakerEvaluation {
  readonly shouldHalt: boolean;
  readonly reason: string | null;
  readonly kind: "stagnation" | "oscillation" | "regression_spike" | "max_loops" | null;
}

export interface BuildHealthResult {
  readonly healthy: boolean;
  readonly compileError: string | null;
}

const BUILD_ERROR_PATTERNS = [
  /<vite-error-overlay/i,
  /id="__next_error__"/i,
  /Failed to compile/i,
  /Module build failed/i,
  /Transform failed with \d+ error/i,
  /SyntaxError:\s[^\n<]{8,}/i,
];

/**
 * Checks whether the target dev server is reachable and free of Vite/Next/Metro
 * compile error overlays before starting Loop k+1 (Build & HMR Health Gate).
 */
export async function waitForBuildHealthy(
  url: string,
  signal: AbortSignal,
  timeoutMs = 20_000,
): Promise<BuildHealthResult> {
  if (!url || !/^https?:\/\//i.test(url)) {
    return { healthy: true, compileError: null };
  }

  const deadline = Date.now() + timeoutMs;
  let lastError: string | null = null;

  while (Date.now() < deadline && !signal.aborted) {
    try {
      const res = await fetch(url, {
        method: "GET",
        signal: AbortSignal.any([signal, AbortSignal.timeout(3_500)]),
      });
      const text = await res.text();
      const overlayMatch = BUILD_ERROR_PATTERNS.find((re) => re.test(text));
      if (overlayMatch) {
        const snippet = text
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 600);
        lastError = `Build/compile error overlay detected: ${snippet}`;
      } else if (res.status < 500) {
        return { healthy: true, compileError: null };
      } else {
        lastError = `Dev server returned HTTP ${res.status} while rebuilding.`;
      }
    } catch (err) {
      if (signal.aborted) {
        return { healthy: false, compileError: "Aborted while waiting for rebuild." };
      }
      lastError = err instanceof Error ? err.message : "Dev server unreachable during rebuild.";
    }
    await sleepAbortable(600, signal);
  }

  return {
    healthy: false,
    compileError: lastError ?? "Timed out waiting for dev server rebuild.",
  };
}

/** Whether an app on this computer answers at all. Other addresses aren't contacted here. */
export async function localAppAnswers(url: string): Promise<boolean> {
  let host: string;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return true;
    host = parsed.hostname;
  } catch {
    return true;
  }
  if (!/^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\])$|\.localhost$/.test(host)) return true;
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(4_000) });
    await res.body?.cancel();
    return true;
  } catch (err) {
    // A local certificate the browser accepts can still fail here; the app did answer.
    return url.startsWith("https:") && !/ECONNREFUSED/.test(String((err as Error)?.cause ?? err));
  }
}

/**
 * Evaluates anti-churn circuit breakers after Loop `k` triage:
 * 1. Stagnation: a confirmed defect stays open across >= 2 consecutive fix attempts.
 * 2. Oscillation: ticket A fixes while B regresses, then B fixes while A regresses.
 * 3. Regression Spike: a fix edit regresses >= 2 previously passing checks.
 * 4. Max Loops reached.
 */
export function evaluateCircuitBreakers(input: {
  readonly loopIndex: number;
  readonly setup: TesterSetup;
  readonly tickets: ReadonlyArray<BugTicket>;
  readonly loops: ReadonlyArray<LoopRecord>;
  readonly historyByLoop: ReadonlyArray<{
    readonly fixedFingerprints: ReadonlySet<string>;
    readonly regressedFingerprints: ReadonlySet<string>;
  }>;
}): CircuitBreakerEvaluation {
  const { loopIndex, setup, tickets, historyByLoop } = input;
  const activeConfirmed = tickets.filter(
    (t) =>
      t.category === "app_defect" &&
      t.confidence === "confirmed" &&
      t.status !== "fixed" &&
      t.status !== "dismissed",
  );

  // 1. Regression spike (>= 2 regressions in a single loop)
  const latestRegressed = tickets.filter(
    (t) => t.status === "regressed" && t.lastSeenLoop === loopIndex,
  );
  if (setup.autoPauseOnRegressions && latestRegressed.length >= 2) {
    return {
      shouldHalt: true,
      kind: "regression_spike",
      reason: `Regression spike: ${latestRegressed.length} previously passing checks regressed in Loop ${loopIndex}. Use Undo fix or review before continuing.`,
    };
  }

  // 2. Oscillation detection (A fixed & B regressed in k-1, then B fixed & A regressed in k)
  if (historyByLoop.length >= 2) {
    const prev = historyByLoop.at(-2)!;
    const curr = historyByLoop.at(-1)!;
    let oscillated = false;
    for (const fp of curr.regressedFingerprints) {
      if (prev.fixedFingerprints.has(fp)) {
        for (const otherFp of curr.fixedFingerprints) {
          if (prev.regressedFingerprints.has(otherFp)) {
            oscillated = true;
            break;
          }
        }
      }
      if (oscillated) break;
    }
    if (oscillated) {
      return {
        shouldHalt: true,
        kind: "oscillation",
        reason: `Oscillation detected across Loops ${loopIndex - 1}–${loopIndex}: fixing one bug regressed another back and forth.`,
      };
    }
  }

  // 3. Stagnation: same confirmed ticket remains open after >= 2 fix attempts (loopIndex >= 3)
  if (loopIndex >= 3) {
    const stagnant = activeConfirmed.find((t) => t.consecutiveOpenLoops >= 3);
    if (stagnant) {
      return {
        shouldHalt: true,
        kind: "stagnation",
        reason: `Stagnation: "${stagnant.title}" stayed open across 2 consecutive fix attempts. Escalating for human review.`,
      };
    }
  }

  // 4. Max loops reached
  if (loopIndex >= setup.maxLoops) {
    return {
      shouldHalt: true,
      kind: "max_loops",
      reason: `Reached configured loop limit (${setup.maxLoops}).`,
    };
  }

  return { shouldHalt: false, kind: null, reason: null };
}

export function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

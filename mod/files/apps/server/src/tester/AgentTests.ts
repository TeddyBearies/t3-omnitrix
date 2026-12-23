/**
 * Tests a thread's own agent starts. They reuse the person's saved setup with stricter rules:
 * no automatic fixing, a cap between replies, and a yes first for anything that bills an account.
 */
import type {
  ModelSelection,
  ServerProviderAuth,
  TesterNotice,
  TesterRun,
  TesterSetup,
} from "@t3tools/contracts";
import { sleepAbortable } from "./LoopController.ts";
import { buildFailureDigest } from "./TicketSynthesizer.ts";
import type { TesterService } from "./TesterService.ts";
import type { TesterHostBridge } from "./types.ts";

export type Billing = "plan" | "paid" | "unknown";

/** Only sign-ins known to be a plan run without asking. Anything else may cost money. */
export function billingFromAuth(auth: Pick<ServerProviderAuth, "type" | "label">): Billing {
  if (auth.type === "chatgpt" || /subscription/i.test(auth.label ?? "")) return "plan";
  const keyed = ["apiKey", "api_key", "bedrock", "customEndpoint"];
  return keyed.includes(auth.type ?? "") ? "paid" : "unknown";
}

export const MAX_AGENT_RUNS = 3;
const APPROVAL_TIMEOUT_MS = 3 * 60_000;
/** Short enough that an agent's tool call doesn't time out while it waits. */
const WAIT_MS = 45_000;
const WAIT_STEP_MS = 400;

const LOCAL_HOST = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.localhost)$/i;

function originOf(url: string): { readonly origin: string; readonly local: boolean } | null {
  try {
    const parsed = new URL(url);
    return { origin: parsed.origin, local: LOCAL_HOST.test(parsed.hostname) };
  } catch {
    return null;
  }
}

/** The person's setup, with the rules an agent can't loosen. */
export function agentSetupFrom(saved: TesterSetup, checks: ReadonlyArray<string>): TesterSetup {
  const { fixModel: _fixModel, ...rest } = saved;
  return {
    ...rest,
    startedBy: "agent",
    handoffMode: "review",
    maxLoops: 1,
    pauseBetweenLoops: false,
    promoteFixedToTests: false,
    ...(checks.length
      ? {
          checks: [...checks],
          goal: "",
          runMode: saved.runMode === "exploratory" ? "goal" : saved.runMode,
          expectedText: "",
          successCriteria: "",
        }
      : {}),
  };
}

interface Pending {
  readonly requestId: string;
  readonly threadId: string;
  readonly host: TesterHostBridge;
  readonly setup: TesterSetup;
  readonly billing: Billing | null;
  readonly at: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class AgentTests {
  private readonly pending = new Map<string, Pending>();
  /** Why the last request never ran, until the agent has heard it. */
  private readonly refused = new Map<string, string>();
  private readonly used = new Map<string, { since: number | null; count: number }>();
  private readonly listeners = new Set<() => void>();
  /** How each thread's last agent test is paid for, for the line that says so. */
  private readonly billed = new Map<string, Billing | null>();

  private readonly tester: TesterService;
  private readonly options: {
    readonly enabled: () => boolean;
    readonly billing: (model: ModelSelection) => Promise<Billing>;
    readonly newId: () => string;
    readonly approvalTimeoutMs?: number;
  };

  constructor(tester: TesterService, options: AgentTests["options"]) {
    this.tester = tester;
    this.options = options;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  billingOf(threadId: string): Billing | null {
    return this.billed.get(threadId) ?? null;
  }

  /** The approval cards to show: one per thread that is asking. */
  asking(): ReadonlyArray<TesterNotice> {
    return [...this.pending.values()].map((request) => ({
      threadId: request.threadId as TesterNotice["threadId"],
      kind: "ask" as const,
      startedByAgent: true,
      detail: (request.setup.checks?.[0] ?? request.setup.goal) || request.setup.url,
      requestId: request.requestId,
      billing: request.billing,
      checksDone: 0,
      checksTotal: 0,
      bugs: 0,
      at: request.at,
    }));
  }

  async start(input: {
    readonly threadId: string;
    readonly host: TesterHostBridge;
    /** The thread's model, which runs the test when the setup names none. */
    readonly threadModel: ModelSelection;
    /** When the person last wrote, which is what resets the cap. */
    readonly userSpokeAt: number | null;
    readonly checks?: ReadonlyArray<string> | undefined;
    /** The chat isn't in Full access, so even a plan model waits for a yes. */
    readonly askFirst?: boolean;
  }): Promise<string> {
    const { threadId, host } = input;
    if (!this.options.enabled()) {
      throw new Error("The person has turned off tests started by agents. Ask them to run it.");
    }
    if (this.tester.isFixing(threadId)) {
      throw new Error(
        "You're fixing bugs from a Juryrigg test. It tests again by itself when you finish.",
      );
    }
    if (this.pending.has(threadId) || this.tester.isRunning(threadId)) {
      throw new Error("A test is already running or waiting to. Use wait.");
    }
    const earlier = this.used.get(threadId);
    const count = earlier && earlier.since === input.userSpokeAt ? earlier.count : 0;
    if (count >= MAX_AGENT_RUNS) {
      throw new Error(
        `You've started ${MAX_AGENT_RUNS} tests since the person last wrote. Ask them before testing again.`,
      );
    }
    const saved = this.tester.savedSetup(threadId, host.projectId);
    if (!saved) {
      throw new Error(
        "Juryrigg has no saved setup here. Ask the person to open the Juryrigg Tester panel and start a test once.",
      );
    }
    const setup = agentSetupFrom(saved, input.checks ?? []);
    // Phones and desktop windows are on this computer already, and have no address to check.
    if (!["ios", "android", "desktop"].includes(setup.surfaceKind) && setup.url) {
      const site = originOf(setup.url);
      const allowed = setup.allowedOrigins.some((url) => originOf(url)?.origin === site?.origin);
      if (!site || (!site.local && !allowed)) {
        throw new Error(
          `Tests you start only run on apps on this computer. The person can add ${site?.origin ?? setup.url} to the allowed sites.`,
        );
      }
    }
    const capabilities = await this.tester.preflight(setup, host);
    if (!capabilities.ready) {
      throw new Error(
        [capabilities.setupReason, capabilities.setupAction].filter(Boolean).join(" ") ||
          "Juryrigg isn't ready to test this.",
      );
    }
    const billing = await this.billingFor(setup, input.threadModel);

    this.used.set(threadId, { since: input.userSpokeAt, count: count + 1 });
    this.billed.set(threadId, billing);
    this.refused.delete(threadId);
    if (!input.askFirst && (billing === null || billing === "plan")) {
      await this.run(threadId, setup, host);
      return "The test has started. Call wait for the result.";
    }
    const requestId = this.options.newId();
    const timer = setTimeout(
      () => this.refuse(requestId, "Nobody answered, so the test didn't run."),
      this.options.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS,
    );
    timer.unref?.();
    this.pending.set(threadId, {
      requestId,
      threadId,
      host,
      setup,
      billing,
      at: Date.now(),
      timer,
    });
    this.changed();
    return "The person has to allow this test first. Nothing runs unless they press Run. Call wait.";
  }

  /** The person's answer to the approval card. A card that already timed out does nothing. */
  async answer(requestId: string, allow: boolean): Promise<void> {
    if (!allow) return this.refuse(requestId, "The person said not to run it.");
    const request = this.take(requestId);
    if (!request) return;
    await this.run(request.threadId, request.setup, request.host).catch((error: unknown) => {
      this.refused.set(request.threadId, error instanceof Error ? error.message : String(error));
      throw error;
    });
  }

  /** Waits a while for something the agent can act on. */
  async wait(threadId: string, signal: AbortSignal, waitMs = WAIT_MS): Promise<string> {
    const until = Date.now() + waitMs;
    for (;;) {
      const run = this.tester.latestRun(threadId);
      const busy = this.pending.has(threadId) || this.tester.isRunning(threadId);
      if (!busy || run?.phase === "paused_human" || Date.now() >= until) break;
      await sleepAbortable(WAIT_STEP_MS, signal);
    }
    return this.results(threadId);
  }

  results(threadId: string): string {
    if (this.pending.has(threadId)) {
      return "Still waiting for the person to allow the test. Call wait again.";
    }
    const refusal = this.refused.get(threadId);
    if (refusal) return refusal;
    const run = this.tester.latestRun(threadId);
    if (!run) return "No test has run in this thread.";
    if (this.tester.isRunning(threadId)) return progressOf(run);
    return reportOf(run);
  }

  async stop(threadId: string, host: TesterHostBridge): Promise<string> {
    const request = this.pending.get(threadId);
    if (request) {
      this.refuse(request.requestId, "You cancelled the test before it ran.");
      return "Cancelled.";
    }
    const run = this.tester.latestRun(threadId);
    if (!run || !this.tester.isRunning(threadId)) return "No test is running.";
    if (run.setup.startedBy !== "agent") {
      throw new Error("The person started this test, so only they can stop it.");
    }
    await this.tester.command(
      {
        threadId: threadId as TesterNotice["threadId"],
        action: { _tag: "control", runId: run.id, mode: "stop" },
      },
      host,
    );
    return "Stopped.";
  }

  private async billingFor(
    setup: TesterSetup,
    threadModel: ModelSelection,
  ): Promise<Billing | null> {
    if (!this.tester.needsModel(setup)) return null;
    const models = [setup.testerModel ?? threadModel, setup.locatorModel].filter(
      (model) => model !== undefined,
    );
    const billed = await Promise.all(models.map((model) => this.options.billing(model)));
    return billed.includes("paid") ? "paid" : billed.includes("unknown") ? "unknown" : "plan";
  }

  private async run(threadId: string, setup: TesterSetup, host: TesterHostBridge): Promise<void> {
    await this.tester.command(
      {
        threadId: threadId as TesterNotice["threadId"],
        action: { _tag: "start", id: this.options.newId(), setup },
      },
      host,
    );
    this.changed();
  }

  private take(requestId: string): Pending | undefined {
    const request = [...this.pending.values()].find((entry) => entry.requestId === requestId);
    if (!request) return undefined;
    clearTimeout(request.timer);
    this.pending.delete(request.threadId);
    this.changed();
    return request;
  }

  /** A test that never ran doesn't count against the cap. */
  private refuse(requestId: string, why: string): void {
    const request = this.take(requestId);
    if (!request) return;
    const used = this.used.get(request.threadId);
    if (used) this.used.set(request.threadId, { ...used, count: used.count - 1 });
    this.refused.set(request.threadId, why);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}

function progressOf(run: TesterRun): string {
  if (run.phase === "paused_human") {
    return `The test is waiting for the person: ${run.takeover?.message ?? run.phaseDetail} Tell them, then call wait.`;
  }
  const checks = run.checks ?? [];
  const done = checks.filter((c) => c.result !== "waiting" && c.result !== "running").length;
  return `Still testing${checks.length ? `: ${done} of ${checks.length} checks done` : ""}. Call wait again.`;
}

function reportOf(run: TesterRun): string {
  const open = run.tickets.filter((t) => t.status !== "dismissed" && t.status !== "fixed");
  const lines = [
    `Juryrigg finished: ${run.outcome ?? "stopped"}. ${run.phaseDetail}`.trim(),
    ...(run.checks ?? []).map((c) => `- ${c.result}: ${c.title}`),
  ];
  if (open.length === 0) return [...lines, "No open bugs."].join("\n");
  const unsure = open.filter((t) => t.confidence !== "confirmed").length;
  return [
    ...lines,
    ...(unsure
      ? [`${unsure} of these are only worth a look: check them before changing anything.`]
      : []),
    buildFailureDigest({
      runId: run.id,
      loopIndex: run.activeLoop,
      targetUrl: run.setup.url,
      providerLabel: run.capabilities.providerLabel,
      selectedTickets: open,
      fixedTickets: [],
      regressedTickets: [],
      priorAuthoredPaths: [],
    }),
  ].join("\n");
}

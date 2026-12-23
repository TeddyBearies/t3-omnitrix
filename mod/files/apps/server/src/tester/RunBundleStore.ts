import { describeRun } from "./runReport.ts";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import {
  TesterAuthProfile,
  TesterEvidenceResult,
  TesterModelCheck,
  TesterRun,
  TesterRunProfile,
  TesterSetup,
  type TesterEvent,
  type TesterLiveUpdate,
  type TesterState,
} from "@t3tools/contracts";
import type { RecordedFixDelta } from "./UndoEngine.ts";

const MAX_RUNS_PER_THREAD = 20;
const MAX_FRAMES_PER_RUN = 40;
const MAX_FRAME_BYTES = 900_000;

const hashKey = (raw: string) => createHash("sha256").update(raw).digest("hex").slice(0, 24);

const PendingHandoffSchema = Schema.Struct({
  commandId: Schema.String,
  runId: Schema.String,
  loopIndex: Schema.Int,
  ticketIds: Schema.Array(Schema.String),
  destination: Schema.Literals(["active-thread", "fix-subthread"]),
  dispatchedThreadId: Schema.NullOr(Schema.String),
});

const ThreadJournalSchema = Schema.Struct({
  version: Schema.Literal(2),
  eventSeq: Schema.Int,
  runs: Schema.Array(TesterRun),
  pendingHandoff: Schema.NullOr(PendingHandoffSchema),
});
type ThreadJournal = typeof ThreadJournalSchema.Type;

const ProjectSettingsSchema = Schema.Struct({
  version: Schema.Literal(2),
  /** What the person last ran here, which an agent's test reuses. */
  lastSetup: Schema.optional(TesterSetup),
  /** Commands from project files that the person has allowed. */
  allowedCommands: Schema.optional(Schema.Array(Schema.String)),
  profiles: Schema.Array(TesterRunProfile),
  authProfiles: Schema.Array(TesterAuthProfile),
  dismissedFingerprints: Schema.Array(Schema.String),
});
type ProjectSettings = typeof ProjectSettingsSchema.Type;

let tmpCounter = 0;

function atomicWrite(path: string, data: string | Buffer): void {
  mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  tmpCounter += 1;
  const tmp = `${path}.${process.pid}.${Date.now()}.${tmpCounter}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

function readJsonSafe<T>(path: string, decode: (u: unknown) => T, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return decode(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return fallback;
  }
}

export type TesterEventListener = (event: TesterEvent) => void;

/**
 * Durable Run Bundle Store + monotonic `TesterEvent` publisher.
 *
 * Persists per-thread run journals, per-run frames (`frames/before-<seq>.jpg`,
 * `frames/after-<seq>.jpg`, `frames/a11y-<seq>.txt`), `events.jsonl`, `tickets.json`,
 * `digest-loop-<k>.md`, and per-loop undo deltas under `<stateDir>/tester-runs/`.
 * Also handles LRU cleanup (20 runs/thread), restart recovery (`incomplete` notice),
 * and one-click export into `<project>/artifacts/tester-<runId>/`.
 */
export class RunBundleStore {
  private readonly stateDir: string;
  private readonly listeners = new Map<string, Set<TesterEventListener>>();
  private readonly recentEvents = new Map<string, TesterEvent[]>();
  /** Read once per thread: decoding the whole journal on every change made long runs slow. */
  private readonly journals = new Map<string, ThreadJournal>();

  private readonly stateListeners = new Set<(threadId: string, state: TesterState) => void>();

  /** Every thread's full states, for what is shown outside the panel. */
  onState(listener: (threadId: string, state: TesterState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Threads opened to fix bugs, which may not start tests of their own. */
  private get fixThreadsFile(): string {
    return join(this.stateDir, "tester-runs", "fix-threads.json");
  }

  isFixThread(threadId: string): boolean {
    return this.readFixThreads().includes(threadId);
  }

  rememberFixThread(threadId: string): void {
    if (this.isFixThread(threadId)) return;
    atomicWrite(
      this.fixThreadsFile,
      JSON.stringify([threadId, ...this.readFixThreads()].slice(0, 500)),
    );
  }

  private readFixThreads(): ReadonlyArray<string> {
    return readJsonSafe(
      this.fixThreadsFile,
      Schema.decodeUnknownSync(Schema.Array(Schema.String)),
      [],
    );
  }

  constructor(stateDir: string) {
    this.stateDir = stateDir;
  }

  /** How many days a test's pictures are kept. Null keeps them while the run is listed. */
  keepRecordingDays: () => number | null = () => null;

  /** Deletes pictures older than the person asked to keep. Results and bugs stay. */
  sweepRecordings(now: number): void {
    const days = this.keepRecordingDays();
    if (days === null) return;
    const cutoff = now - days * 86_400_000;
    const list = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);
    const threads = join(this.stateDir, "tester-runs", "threads");
    for (const thread of list(threads)) {
      const runs = join(threads, thread, "runs");
      for (const run of list(runs)) {
        const frames = join(runs, run, "frames");
        if (existsSync(frames) && statSync(frames).mtimeMs < cutoff) {
          rmSync(frames, { recursive: true, force: true });
        }
      }
    }
  }

  private threadDir(threadId: string): string {
    const dir = join(this.stateDir, "tester-runs", "threads", hashKey(threadId));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  private runDir(threadId: string, runId: string): string {
    const dir = join(this.threadDir(threadId), "runs", hashKey(runId));
    mkdirSync(join(dir, "frames"), { recursive: true, mode: 0o700 });
    return dir;
  }

  private projectFile(projectId: string): string {
    const dir = join(this.stateDir, "tester-runs", "projects");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return join(dir, `${hashKey(projectId)}.json`);
  }

  readJournal(threadId: string, activeRunId: string | null): ThreadJournal {
    const held = this.journals.get(threadId);
    const saved =
      held ??
      readJsonSafe(
        join(this.threadDir(threadId), "journal.json"),
        Schema.decodeUnknownSync(ThreadJournalSchema),
        { version: 2 as const, eventSeq: 0, runs: [], pendingHandoff: null },
      );
    if (!held) this.journals.set(threadId, saved);

    // Recover interrupted runs after a server restart
    const needsRecovery = saved.runs.some((r) => !r.finishedAt && r.id !== activeRunId);
    if (!needsRecovery) return saved;

    const recoveredRuns = saved.runs.map((r) => {
      if (r.finishedAt || r.id === activeRunId) return r;
      const nextSeq = (r.steps.at(-1)?.seq ?? 0) + 1;
      return {
        ...r,
        phase: "halted" as const,
        outcome: "incomplete" as const,
        phaseDetail: "Interrupted by server restart",
        finishedAt: Date.now(),
        tabId: null,
        activeTabId: null,
        takeover: null,
        autoCountdown: null,
        steps: [
          ...r.steps,
          {
            seq: nextSeq,
            stepId: `step_restart_${nextSeq}`,
            loopIndex: r.activeLoop,
            attemptId: "recovery",
            flowId: null,
            flowTitle: null,
            at: Date.now(),
            durationMs: 0,
            phase: "notice" as const,
            status: "failed" as const,
            hitBy: null,
            title: "Run interrupted",
            actionSummary: "The server restarted before this run could complete.",
            rationale: "",
            routeOrScreen: r.setup.url || r.setup.surfaceKind,
            logicalSize: null,
            logicalPoint: null,
            searchAreaRect: null,
            targetRect: null,
            semanticLocator: null,
            hasBeforeFrame: false,
            hasAfterFrame: false,
            hasA11ySnapshot: false,
            capturePausedReason: null,
            tokenCostUsd: 0,
            oracleSignalIds: [],
          },
        ],
      };
    });

    const recovered: ThreadJournal = {
      ...saved,
      eventSeq: saved.eventSeq + 1,
      runs: recoveredRuns,
    };
    this.saveJournal(threadId, recovered);
    return recovered;
  }

  saveJournal(threadId: string, journal: ThreadJournal): void {
    const trimmedRuns = journal.runs.slice(0, MAX_RUNS_PER_THREAD);
    const dropped = journal.runs.slice(MAX_RUNS_PER_THREAD);
    for (const old of dropped) {
      rmSync(join(this.threadDir(threadId), "runs", hashKey(old.id)), {
        recursive: true,
        force: true,
      });
    }
    const text = JSON.stringify({ ...journal, runs: trimmedRuns });
    atomicWrite(join(this.threadDir(threadId), "journal.json"), text);
    // Parsed back so what is held matches the file, with no `undefined` keys.
    this.journals.set(threadId, JSON.parse(text) as ThreadJournal);
  }

  /** Keeps a change that only the live view shows. The next save writes it. */
  holdJournal(threadId: string, journal: ThreadJournal): void {
    this.journals.set(threadId, journal);
  }

  readProjectSettings(projectId: string): ProjectSettings {
    return readJsonSafe(
      this.projectFile(projectId),
      Schema.decodeUnknownSync(ProjectSettingsSchema),
      {
        version: 2 as const,
        profiles: [],
        authProfiles: [],
        dismissedFingerprints: [],
      },
    );
  }

  saveProjectSettings(projectId: string, settings: ProjectSettings): void {
    atomicWrite(this.projectFile(projectId), JSON.stringify(settings));
  }

  private get modelChecksFile(): string {
    return join(this.stateDir, "tester-runs", "model-checks.json");
  }

  readModelChecks(): ReadonlyArray<TesterModelCheck> {
    return readJsonSafe(
      this.modelChecksFile,
      Schema.decodeUnknownSync(Schema.Array(TesterModelCheck)),
      [],
    );
  }

  saveModelCheck(check: TesterModelCheck): void {
    const others = this.readModelChecks().filter(
      (c) => c.instanceId !== check.instanceId || c.model !== check.model,
    );
    atomicWrite(this.modelChecksFile, JSON.stringify([check, ...others].slice(0, 200)));
  }

  saveStepEvidence(
    threadId: string,
    runId: string,
    seq: number,
    payload: {
      readonly beforeFrame?: Buffer | null | undefined;
      readonly afterFrame?: Buffer | null | undefined;
      readonly a11ySnapshot?: string | null | undefined;
      readonly currentFrameCount: number;
    },
  ): {
    readonly hasBeforeFrame: boolean;
    readonly hasAfterFrame: boolean;
    readonly hasA11ySnapshot: boolean;
  } {
    const dir = this.runDir(threadId, runId);
    const framesDir = join(dir, "frames");
    let frameSlots = payload.currentFrameCount;
    let hasBeforeFrame = false;
    let hasAfterFrame = false;
    let hasA11ySnapshot = false;

    if (
      payload.beforeFrame &&
      payload.beforeFrame.byteLength <= MAX_FRAME_BYTES &&
      frameSlots < MAX_FRAMES_PER_RUN
    ) {
      atomicWrite(join(framesDir, `before-${seq}.jpg`), payload.beforeFrame);
      hasBeforeFrame = true;
      frameSlots += 1;
    }

    if (
      payload.afterFrame &&
      payload.afterFrame.byteLength <= MAX_FRAME_BYTES &&
      frameSlots < MAX_FRAMES_PER_RUN
    ) {
      atomicWrite(join(framesDir, `after-${seq}.jpg`), payload.afterFrame);
      hasAfterFrame = true;
      frameSlots += 1;
    }

    if (payload.a11ySnapshot && payload.a11ySnapshot.trim().length > 0) {
      atomicWrite(join(framesDir, `a11y-${seq}.txt`), payload.a11ySnapshot.slice(0, 20_000));
      hasA11ySnapshot = true;
    }

    return { hasBeforeFrame, hasAfterFrame, hasA11ySnapshot };
  }

  readStepEvidence(
    threadId: string,
    runId: string,
    seq: number,
  ): typeof TesterEvidenceResult.Type | null {
    const framesDir = join(this.runDir(threadId, runId), "frames");
    const beforePath = join(framesDir, `before-${seq}.jpg`);
    const afterPath = join(framesDir, `after-${seq}.jpg`);
    const a11yPath = join(framesDir, `a11y-${seq}.txt`);

    const beforeBase64 = existsSync(beforePath)
      ? readFileSync(beforePath).toString("base64")
      : null;
    const afterBase64 = existsSync(afterPath) ? readFileSync(afterPath).toString("base64") : null;
    const a11ySnapshot = existsSync(a11yPath) ? readFileSync(a11yPath, "utf8") : null;

    if (!beforeBase64 && !afterBase64 && !a11ySnapshot) return null;
    return {
      runId,
      seq,
      beforeBase64,
      afterBase64,
      a11ySnapshot,
      mime: "image/jpeg",
    };
  }

  appendRunEventLog(threadId: string, runId: string, entry: Record<string, unknown>): void {
    try {
      const dir = this.runDir(threadId, runId);
      appendFileSync(
        join(dir, "events.jsonl"),
        JSON.stringify({ at: Date.now(), ...entry }) + "\n",
        {
          mode: 0o600,
        },
      );
    } catch {
      // Best-effort JSONL audit log
    }
  }

  writeTicketsSnapshot(threadId: string, runId: string, tickets: TesterRun["tickets"]): void {
    try {
      atomicWrite(
        join(this.runDir(threadId, runId), "tickets.json"),
        JSON.stringify(tickets, null, 2),
      );
    } catch {
      // Best-effort
    }
  }

  writeDigestMarkdown(threadId: string, runId: string, loopIndex: number, markdown: string): void {
    try {
      atomicWrite(join(this.runDir(threadId, runId), `digest-loop-${loopIndex}.md`), markdown);
    } catch {
      // Best-effort
    }
  }

  saveUndoDelta(threadId: string, runId: string, delta: RecordedFixDelta): void {
    const file = join(this.runDir(threadId, runId), `undo-loop-${delta.loopIndex}.json`);
    atomicWrite(file, JSON.stringify(delta));
  }

  readUndoDelta(threadId: string, runId: string, loopIndex: number): RecordedFixDelta | null {
    const file = join(this.runDir(threadId, runId), `undo-loop-${loopIndex}.json`);
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, "utf8")) as RecordedFixDelta;
    } catch {
      return null;
    }
  }

  /**
   * Exports a run's screenshots, tickets, digests, and event log into
   * `<projectRoot>/artifacts/tester-<runId>/` for T3's Artifacts explorer.
   */
  exportRunToProjectArtifacts(cwd: string, threadId: string, run: TesterRun): string {
    const shortId = run.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "run";
    const destDir = join(cwd, "artifacts", `tester-${shortId}`);
    mkdirSync(join(destDir, "frames"), { recursive: true });

    const srcDir = this.runDir(threadId, run.id);
    const srcFrames = join(srcDir, "frames");
    if (existsSync(srcFrames)) {
      for (const file of readdirSync(srcFrames)) {
        copyFileSync(join(srcFrames, file), join(destDir, "frames", file));
      }
    }

    writeFileSync(join(destDir, "tickets.json"), JSON.stringify(run.tickets, null, 2), "utf8");
    const summaryMd = describeRun(run);
    writeFileSync(join(destDir, "README.md"), summaryMd + "\n", "utf8");

    return destDir;
  }

  publishEvent(
    threadId: string,
    sessionId: string,
    kind: TesterEvent["kind"],
    seq: number,
    state: TesterState,
  ): void {
    const event: TesterEvent = {
      threadId: threadId as TesterEvent["threadId"],
      sessionId,
      seq,
      at: Date.now(),
      kind,
      state,
    };
    const history = this.recentEvents.get(threadId) ?? [];
    history.push(event);
    if (history.length > 40) history.splice(0, history.length - 40);
    this.recentEvents.set(threadId, history);
    this.notify(threadId, event);
    for (const listener of this.stateListeners) listener(threadId, state);
  }

  /** Not kept for late subscribers: the state they get first already has it. */
  publishLive(threadId: string, seq: number, live: TesterLiveUpdate): void {
    this.notify(threadId, {
      threadId: threadId as TesterEvent["threadId"],
      sessionId: live.runId,
      seq,
      at: Date.now(),
      kind: "activity",
      live,
    });
  }

  private notify(threadId: string, event: TesterEvent): void {
    for (const listener of this.listeners.get(threadId) ?? []) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  subscribe(threadId: string, listener: TesterEventListener, afterSeq?: number): () => void {
    let subs = this.listeners.get(threadId);
    if (!subs) {
      subs = new Set();
      this.listeners.set(threadId, subs);
    }
    subs.add(listener);

    if (afterSeq !== undefined) {
      const backlog = (this.recentEvents.get(threadId) ?? []).filter((e) => e.seq > afterSeq);
      for (const ev of backlog) {
        try {
          listener(ev);
        } catch {
          // Ignore
        }
      }
    }

    return () => {
      subs?.delete(listener);
      if (subs && subs.size === 0) {
        this.listeners.delete(threadId);
      }
    };
  }
}

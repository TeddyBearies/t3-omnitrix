import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ScopedThreadRef,
  TesterCommand,
  TesterCommandResult,
  TesterRun,
  TesterSessionPhase,
  TesterSetup,
  TesterState,
  TesterSuggestionsResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";
import { msg } from "gt-react";
import { create } from "zustand";

import type { TesterPreflight } from "~/components/tester/setup/setupFlow.logic";
import { useStableCallback } from "~/hooks/useStableCallback";
import { previewEnvironment } from "./preview";
import { rememberTesterEvidence, updateTesterMemory, useTesterMemory } from "./testerMemory";
import { useAtomCommand } from "./use-atom-command";

const NO_SUGGESTIONS: TesterSuggestionsResult = {
  suggestions: [],
  hasWorkspacePlaywright: false,
  hasTauriApp: false,
  hasElectronApp: false,
};

const UNKNOWN_FAILURE = msg("the server didn't say why");
const CHECKING: TesterPreflight = { status: "checking" };

export interface TesterThreadStatusSummary {
  readonly phase: TesterSessionPhase;
  readonly activeLoop: number;
  readonly maxLoops: number;
  readonly openConfirmedCount: number;
  readonly needsHumanInput: boolean;
  readonly isRunning: boolean;
  readonly isClean: boolean;
  readonly phaseDetail: string;
}

interface TesterStatusBadgeStore {
  readonly byThreadKey: Readonly<Record<string, TesterThreadStatusSummary>>;
  readonly setSummary: (threadKey: string, summary: TesterThreadStatusSummary) => void;
  readonly clearSummary: (threadKey: string) => void;
}

export const useTesterStatusBadgeStore = create<TesterStatusBadgeStore>()((set) => ({
  byThreadKey: {},
  setSummary(threadKey, summary) {
    set((state) => ({
      byThreadKey: { ...state.byThreadKey, [threadKey]: summary },
    }));
  },
  clearSummary(threadKey) {
    set((state) => {
      if (!(threadKey in state.byThreadKey)) return state;
      const next = { ...state.byThreadKey };
      delete next[threadKey];
      return { byThreadKey: next };
    });
  },
}));

export function summarizeTesterState(state: TesterState | null): TesterThreadStatusSummary | null {
  if (!state || !state.enabled) return null;
  const run =
    (state.activeRunId ? state.runs.find((r) => r.id === state.activeRunId) : null) ??
    state.runs[0] ??
    null;
  if (!run) {
    return {
      phase: "idle",
      activeLoop: 0,
      maxLoops: 1,
      openConfirmedCount: 0,
      needsHumanInput: false,
      isRunning: false,
      isClean: false,
      phaseDetail: "",
    };
  }
  const openConfirmedCount = run.tickets.filter(
    (t) =>
      t.category === "app_defect" &&
      t.confidence === "confirmed" &&
      t.status !== "fixed" &&
      t.status !== "dismissed",
  ).length;
  const isRunning =
    run.phase === "preflight" ||
    run.phase === "running" ||
    run.phase === "triaging" ||
    run.phase === "fixing" ||
    run.phase === "waiting_rebuild";
  const needsHumanInput = run.phase === "paused_human" || run.takeover !== null;
  const isClean =
    run.phase === "completed" &&
    (run.outcome === "passed" || run.outcome === "no_findings") &&
    openConfirmedCount === 0;

  return {
    phase: run.phase,
    activeLoop: run.activeLoop,
    maxLoops: run.setup.maxLoops,
    openConfirmedCount,
    needsHumanInput,
    isRunning,
    isClean,
    phaseDetail: run.phaseDetail,
  };
}

export function useTesterBadgeSummary(
  threadRef: ScopedThreadRef | null,
): TesterThreadStatusSummary | null {
  const key = threadRef ? scopedThreadKey(threadRef) : null;
  return useTesterStatusBadgeStore((s) => (key ? (s.byThreadKey[key] ?? null) : null));
}

export function useTotalTesterOpenBugs(): number {
  return useTesterStatusBadgeStore((s) =>
    Object.values(s.byThreadKey).reduce((acc, item) => acc + item.openConfirmedCount, 0),
  );
}

function unwrapCommandResult<A, E>(result: AtomCommandResult<A, E>): A {
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

/** A server that just started has yet to look for apps. What was running before still counts. */
function keepTargets(known: TesterState | null, next: TesterState): TesterState {
  if (!next.looking || !known?.targets.length) return next;
  const { looking: _, ...rest } = next;
  return { ...rest, targets: known.targets };
}

/**
 * Live Tester session hook backed by T3's WS RPC push stream (`tester.subscribe`),
 * with automatic sequence deduplication, diff suggestions, and on-demand frame/ARIA evidence
 * loading. What it learns outlives the panel, so coming back to a thread shows it at once.
 */
export function useTesterSession(threadRef: ScopedThreadRef) {
  const threadKey = scopedThreadKey(threadRef);
  const { state, suggestions, evidence: evidenceCache } = useTesterMemory(threadKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestedEvidence = useRef(new Set<string>());

  const readState = useAtomCommand(previewEnvironment.testerRead);
  const suggest = useAtomCommand(previewEnvironment.testerSuggestions);
  const run = useAtomCommand(previewEnvironment.testerCommand);
  const readEvidence = useAtomCommand(previewEnvironment.testerEvidence);

  const { environmentId, threadId } = threadRef;
  const eventResult = useAtomValue(
    previewEnvironment.testerEvents({ environmentId, input: { threadId } }),
  );

  const applyIncomingState = useStableCallback((next: TesterState, seq?: number) => {
    updateTesterMemory(threadKey, (memory) => {
      if (seq !== undefined && seq < memory.lastSeq) return {};
      return { state: keepTargets(memory.state, next), lastSeq: seq ?? memory.lastSeq };
    });
    const summary = summarizeTesterState(next);
    if (summary) useTesterStatusBadgeStore.getState().setSummary(threadKey, summary);
  });

  const appliedState = useRef<TesterState | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Merges the server's push stream with command replies, dropping whichever is older.
  useEffect(() => {
    if (!AsyncResult.isSuccess(eventResult)) return;
    const { state: pushed, seq, live, picture } = eventResult.value;
    if (picture) updateTesterMemory(threadKey, () => ({ picture }));
    // A live update repeats the last full state, which a command reply may since have replaced.
    if (pushed !== appliedState.current) {
      appliedState.current = pushed;
      applyIncomingState(pushed, seq);
    }
    if (!live) return;
    updateTesterMemory(threadKey, (memory) => {
      if (!memory.state || seq < memory.lastSeq) return {};
      const runs = memory.state.runs.map((candidate) =>
        candidate.id === live.runId
          ? { ...candidate, phaseDetail: live.phaseDetail, activity: live.activity }
          : candidate,
      );
      return { state: { ...memory.state, runs } };
    });
  }, [eventResult, applyIncomingState, threadKey]);

  /** `fresh` waits for a new look at what's running; otherwise the server says what it knows. */
  const read = useStableCallback(async (fresh: boolean) => {
    void suggest({ environmentId, input: { threadId } }).then((result) => {
      // Suggestions are a shortcut; without them the person writes their own checks.
      updateTesterMemory(threadKey, (memory) => ({
        suggestions:
          result._tag === "Success" ? result.value : (memory.suggestions ?? NO_SUGGESTIONS),
      }));
    });
    try {
      const input = { threadId, ...(fresh ? { fresh } : {}) };
      applyIncomingState(unwrapCommandResult(await readState({ environmentId, input })));
    } catch (cause) {
      setError(thrownErrorMessage(cause));
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the server what it knows once, when the panel opens.
  useEffect(() => {
    void read(false);
  }, [read]);

  const dispatchCommand = async (
    action: TesterCommand["action"],
  ): Promise<TesterCommandResult | null> => {
    setBusy(true);
    setError(null);
    let result: TesterCommandResult | null = null;
    try {
      result = unwrapCommandResult(await run({ environmentId, input: { threadId, action } }));
      applyIncomingState(result.state);
    } catch (cause) {
      setError(thrownErrorMessage(cause));
    }
    setBusy(false);
    return result;
  };

  const loadStepEvidence = useStableCallback(async (runId: string, seq: number) => {
    const key = `${runId}:${seq}`;
    if (requestedEvidence.current.has(key) || key in evidenceCache) return;
    requestedEvidence.current.add(key);
    const result = await readEvidence({ environmentId, input: { threadId, runId, seq } });
    const evidence = result._tag === "Success" ? result.value : null;
    if (evidence) {
      rememberTesterEvidence(threadKey, key, evidence);
    } else {
      // Opening the step again tries again.
      requestedEvidence.current.delete(key);
    }
  });

  const activeRun: TesterRun | null =
    state?.runs.find((candidate) => candidate.id === state.activeRunId) ?? state?.runs[0] ?? null;

  return {
    state,
    activeRun,
    suggestions,
    busy,
    error,
    clearError: () => setError(null),
    refresh: () => read(true),
    dispatchCommand,
    loadStepEvidence,
    evidenceCache,
  };
}

/**
 * Asks the server whether a setup can run, shortly after it stops changing. A failed question is
 * reported as such: the panel must not offer to start something nobody could check.
 */
export function useTesterPreflight(
  threadRef: ScopedThreadRef,
  setup: TesterSetup,
  /** Changes when the server would answer differently for the same setup. */
  revision = "",
) {
  const { environmentId, threadId } = threadRef;
  const ask = useAtomCommand(previewEnvironment.testerPreflight);
  const threadKey = scopedThreadKey(threadRef);
  const { preflight: answer } = useTesterMemory(threadKey);

  // Only what can change the answer. Text a person is typing shouldn't ask again.
  const key = JSON.stringify([
    setup.surfaceKind,
    setup.provider,
    setup.runMode,
    setup.playwrightMode,
    setup.url,
    setup.deviceId,
    setup.observationOnly,
    setup.allowedOrigins,
    setup.providerOptions,
    setup.specFilter,
    revision,
  ]);
  /** False once the setup has moved on, so a slow answer can't cover a newer one. */
  const isCurrent = useStableCallback((asked: string) => asked === key);
  const checkFor = useStableCallback(async (asked: string): Promise<TesterPreflight> => {
    let result: TesterPreflight;
    try {
      const reply = await ask({ environmentId, input: { threadId, setup } });
      result = { status: "done", capabilities: unwrapCommandResult(reply) };
    } catch (cause) {
      result = { status: "failed", message: thrownErrorMessage(cause) ?? UNKNOWN_FAILURE };
    }
    if (isCurrent(asked)) {
      updateTesterMemory(threadKey, () => ({ preflight: { key: asked, result } }));
    }
    return result;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the server once the setup has been still for a moment; a change cancels the timer.
  useEffect(() => {
    const timer = window.setTimeout(() => void checkFor(key), 250);
    return () => window.clearTimeout(timer);
  }, [checkFor, key]);

  const preflight: TesterPreflight = answer?.key === key ? answer.result : CHECKING;
  return { preflight, check: () => checkFor(key) };
}

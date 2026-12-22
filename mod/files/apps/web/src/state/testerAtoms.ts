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
  TesterEvidenceResult,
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

/**
 * Live Tester session hook backed by T3's WS RPC push stream (`tester.subscribe`),
 * with automatic sequence deduplication, diff suggestions, and on-demand frame/ARIA evidence
 * loading. Mount it once per thread: it keeps no state for another one.
 */
export function useTesterSession(threadRef: ScopedThreadRef) {
  const threadKey = scopedThreadKey(threadRef);
  const [state, setState] = useState<TesterState | null>(null);
  const [suggestions, setSuggestions] = useState<TesterSuggestionsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evidenceCache, setEvidenceCache] = useState<
    Readonly<Record<string, TesterEvidenceResult>>
  >({});
  const requestedEvidence = useRef(new Set<string>());

  const lastSeqRef = useRef<number>(-1);
  const read = useAtomCommand(previewEnvironment.testerRead);
  const suggest = useAtomCommand(previewEnvironment.testerSuggestions);
  const run = useAtomCommand(previewEnvironment.testerCommand);
  const readEvidence = useAtomCommand(previewEnvironment.testerEvidence);

  const { environmentId, threadId } = threadRef;
  const eventResult = useAtomValue(
    previewEnvironment.testerEvents({ environmentId, input: { threadId } }),
  );

  const applyIncomingState = useStableCallback((next: TesterState, seq?: number) => {
    if (seq !== undefined && seq < lastSeqRef.current) return;
    if (seq !== undefined) lastSeqRef.current = seq;
    setState(next);
    const summary = summarizeTesterState(next);
    if (summary) useTesterStatusBadgeStore.getState().setSummary(threadKey, summary);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Merges the server's push stream with command replies, dropping whichever is older.
  useEffect(() => {
    if (AsyncResult.isSuccess(eventResult)) {
      applyIncomingState(eventResult.value.state, eventResult.value.seq);
    }
  }, [eventResult, applyIncomingState]);

  /** Also runs whenever the person asks to look for apps and changes again. */
  const refresh = useStableCallback(async () => {
    void suggest({ environmentId, input: { threadId } }).then((result) => {
      // Suggestions are a shortcut; without them the person writes their own checks.
      setSuggestions(result._tag === "Success" ? result.value : NO_SUGGESTIONS);
    });
    try {
      applyIncomingState(unwrapCommandResult(await read({ environmentId, input: { threadId } })));
    } catch (cause) {
      setError(thrownErrorMessage(cause));
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the server to look for running apps once, when the panel opens.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const dispatchCommand = async (
    action: TesterCommand["action"],
  ): Promise<TesterCommandResult | null> => {
    setBusy(true);
    setError(null);
    try {
      const value = unwrapCommandResult(await run({ environmentId, input: { threadId, action } }));
      applyIncomingState(value.state);
      return value;
    } catch (cause) {
      setError(thrownErrorMessage(cause));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const loadStepEvidence = useStableCallback(async (runId: string, seq: number) => {
    const key = `${runId}:${seq}`;
    if (requestedEvidence.current.has(key)) return;
    requestedEvidence.current.add(key);
    const result = await readEvidence({ environmentId, input: { threadId, runId, seq } });
    const evidence = result._tag === "Success" ? result.value : null;
    if (evidence) {
      setEvidenceCache((cache) => ({ ...cache, [key]: evidence }));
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
    refresh,
    dispatchCommand,
    loadStepEvidence,
    evidenceCache,
  };
}

/**
 * Asks the server whether a setup can run, shortly after it stops changing. A failed question is
 * reported as such: the panel must not offer to start something nobody could check.
 */
export function useTesterPreflight(threadRef: ScopedThreadRef, setup: TesterSetup) {
  const { environmentId, threadId } = threadRef;
  const ask = useAtomCommand(previewEnvironment.testerPreflight);
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly result: TesterPreflight;
  } | null>(null);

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
    if (isCurrent(asked)) setAnswer({ key: asked, result });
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

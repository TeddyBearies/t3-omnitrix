import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ResolvedRunCapabilities,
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";

import { previewEnvironment } from "./preview";
import { useAtomCommand } from "./use-atom-command";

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
 * with automatic sequence deduplication, preflight resolution, diff suggestions,
 * and on-demand frame/ARIA evidence loading.
 */
export function useTesterSession(threadRef: ScopedThreadRef, setup: TesterSetup) {
  const threadKey = scopedThreadKey(threadRef);
  const [state, setState] = useState<TesterState | null>(null);
  const [capabilities, setCapabilities] = useState<ResolvedRunCapabilities | null>(null);
  const [suggestions, setSuggestions] = useState<TesterSuggestionsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evidenceCache, setEvidenceCache] = useState<Record<string, TesterEvidenceResult | null>>({});
  const evidenceCacheRef = useRef<Record<string, TesterEvidenceResult | null>>({});
  const evidenceInflightRef = useRef<Set<string>>(new Set());

  const lastSeqRef = useRef<number>(-1);
  const readCmd = useAtomCommand(previewEnvironment.testerRead);
  const preflightCmd = useAtomCommand(previewEnvironment.testerPreflight);
  const suggestionsCmd = useAtomCommand(previewEnvironment.testerSuggestions);
  const runCmd = useAtomCommand(previewEnvironment.testerCommand);
  const evidenceCmd = useAtomCommand(previewEnvironment.testerEvidence);

  // Store latest command runners in refs so effects never re-fire on every render
  const readCmdRef = useRef(readCmd);
  readCmdRef.current = readCmd;
  const preflightCmdRef = useRef(preflightCmd);
  preflightCmdRef.current = preflightCmd;
  const suggestionsCmdRef = useRef(suggestionsCmd);
  suggestionsCmdRef.current = suggestionsCmd;
  const runCmdRef = useRef(runCmd);
  runCmdRef.current = runCmd;
  const evidenceCmdRef = useRef(evidenceCmd);
  evidenceCmdRef.current = evidenceCmd;
  const setupRef = useRef(setup);
  setupRef.current = setup;

  // Real-time push subscription
  const subKey = useMemo(
    () => ({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
    [threadRef.environmentId, threadRef.threadId],
  );
  const eventResult = useAtomValue(previewEnvironment.testerEvents(subKey));

  const applyIncomingState = useCallback(
    (next: TesterState, seq?: number) => {
      if (seq !== undefined && seq < lastSeqRef.current) return;
      if (seq !== undefined) lastSeqRef.current = seq;
      setState(next);
      setLoading(false);
      const summary = summarizeTesterState(next);
      if (summary) {
        useTesterStatusBadgeStore.getState().setSummary(threadKey, summary);
      }
    },
    [threadKey],
  );

  // Apply streamed push events as they arrive
  useEffect(() => {
    if (AsyncResult.isSuccess(eventResult)) {
      applyIncomingState(eventResult.value.state, eventResult.value.seq);
    }
  }, [eventResult, applyIncomingState]);

  // Initial read & diff suggestions
  const refresh = useCallback(async () => {
    try {
      const res = await readCmdRef.current({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId },
      });
      const next = unwrapCommandResult(res);
      applyIncomingState(next);
    } catch (err) {
      setError(thrownErrorMessage(err));
      setLoading(false);
    }
  }, [threadRef.environmentId, threadRef.threadId, applyIncomingState]);

  useEffect(() => {
    let cancelled = false;
    lastSeqRef.current = -1;
    setLoading(true);
    setError(null);
    void refresh();
    void suggestionsCmdRef
      .current({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId },
      })
      .then((res) => {
        if (!cancelled && res._tag === "Success") setSuggestions(res.value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refresh, threadRef.environmentId, threadRef.threadId]);

  // Live preflight check whenever setup changes
  const setupSignature = JSON.stringify({
    surfaceKind: setup.surfaceKind,
    provider: setup.provider,
    runMode: setup.runMode,
    playwrightMode: setup.playwrightMode,
    viewport: setup.viewport,
    url: setup.url,
    observationOnly: setup.observationOnly,
    allowedOrigins: setup.allowedOrigins,
    providerOptions: setup.providerOptions,
  });

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void preflightCmdRef
        .current({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, setup: setupRef.current },
        })
        .then((res) => {
          if (!cancelled && res._tag === "Success") setCapabilities(res.value);
        })
        .catch(() => undefined);
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [threadRef.environmentId, threadRef.threadId, setupSignature]);

  const dispatchCommand = useCallback(
    async (action: TesterCommand["action"]): Promise<TesterCommandResult | null> => {
      setBusy(true);
      setError(null);
      try {
        const res = await runCmdRef.current({
          environmentId: threadRef.environmentId,
          input: {
            threadId: threadRef.threadId,
            action,
          },
        });
        const value = unwrapCommandResult(res);
        applyIncomingState(value.state);
        return value;
      } catch (err) {
        setError(thrownErrorMessage(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [threadRef.environmentId, threadRef.threadId, applyIncomingState],
  );

  const loadStepEvidence = useCallback(
    async (runId: string, seq: number): Promise<TesterEvidenceResult | null> => {
      const cacheKey = `${runId}:${seq}`;
      if (cacheKey in evidenceCacheRef.current) {
        return evidenceCacheRef.current[cacheKey] ?? null;
      }
      if (evidenceInflightRef.current.has(cacheKey)) {
        return null;
      }
      evidenceInflightRef.current.add(cacheKey);
      try {
        const res = await evidenceCmdRef.current({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, runId, seq },
        });
        const value = res._tag === "Success" ? res.value : null;
        evidenceCacheRef.current = { ...evidenceCacheRef.current, [cacheKey]: value };
        setEvidenceCache(evidenceCacheRef.current);
        return value;
      } catch {
        return null;
      } finally {
        evidenceInflightRef.current.delete(cacheKey);
      }
    },
    [threadRef.environmentId, threadRef.threadId],
  );

  const activeRun: TesterRun | null = useMemo(() => {
    if (!state) return null;
    if (state.activeRunId) {
      return state.runs.find((r) => r.id === state.activeRunId) ?? state.runs[0] ?? null;
    }
    return state.runs[0] ?? null;
  }, [state]);

  return {
    state,
    activeRun,
    capabilities,
    suggestions,
    loading,
    busy,
    error,
    clearError: () => setError(null),
    refresh,
    dispatchCommand,
    loadStepEvidence,
    evidenceCache,
  };
}

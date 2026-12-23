import type {
  ModelSelection,
  TesterEvidenceResult,
  TesterFixDestination,
  TesterState,
  TesterSuggestionsResult,
} from "@t3tools/contracts";
import { create } from "zustand";

import type { SetupStepId, TesterPreflight } from "~/components/tester/setup/setupFlow.logic";
import type { TesterView } from "~/components/tester/testerRun.logic";

/** What the person has decided about a run's bugs and not sent yet. */
export interface TesterTriage {
  readonly decisions: Readonly<Record<string, "fix" | "skip">>;
  /** The bug on screen. */
  readonly opened: string | null;
  /** They're on the last page before the bugs are sent. */
  readonly sending: boolean;
  /** Null until they choose one other than the setup's. */
  readonly destination: TesterFixDestination | null;
  /** Who fixes them: undefined until they choose, null for the thread's own model. */
  readonly fixModel: ModelSelection | null | undefined;
  readonly note: string;
}

export const NO_TRIAGE: TesterTriage = {
  decisions: {},
  opened: null,
  sending: false,
  destination: null,
  fixModel: undefined,
  note: "",
};

/** Where the person is in a thread's Juryrigg panel. */
export interface TesterScreen {
  /** A screen they picked over the one the run would show, and the moment they picked it. */
  readonly picked: { readonly view: TesterView; readonly during: string } | null;
  readonly pastRunId: string | null;
  readonly selection: { readonly runId: string; readonly seq: number } | null;
  readonly signInTabId: string | null;
  /** The open setup question, null for the summary, or undefined before they've been anywhere. */
  readonly openStep: SetupStepId | null | undefined;
  /** Kept for one round of one run. A newer round has other bugs to decide on. */
  readonly triage: ({ readonly round: string } & TesterTriage) | null;
  readonly tip: { readonly runId: string; readonly text: string } | null;
}

export interface TesterMemory {
  readonly state: TesterState | null;
  readonly suggestions: TesterSuggestionsResult | null;
  readonly evidence: Readonly<Record<string, TesterEvidenceResult>>;
  readonly preflight: { readonly key: string; readonly result: TesterPreflight } | null;
  /** The app as last pictured, for runs with no browser tab. */
  readonly picture: { readonly runId: string; readonly data: string } | null;
  /** The newest event applied, so an older one can't undo it. */
  readonly lastSeq: number;
  readonly screen: TesterScreen;
}

const NOTHING: TesterMemory = {
  state: null,
  suggestions: null,
  evidence: {},
  preflight: null,
  picture: null,
  lastSeq: -1,
  screen: {
    picked: null,
    pastRunId: null,
    selection: null,
    signInTabId: null,
    openStep: undefined,
    triage: null,
    tip: null,
  },
};

const MAX_THREADS = 20;
/** Pictures are the bulk of it, and the server still has the older ones. */
const MAX_PICTURES = 40;

interface TesterMemoryStore {
  /** Oldest first, so the thread nobody has touched for longest goes when there are too many. */
  readonly byThread: Readonly<Record<string, TesterMemory>>;
}

/**
 * What the panel knows about each thread. The panel itself is taken down whenever the person
 * switches chats, so nothing they'd miss can live inside it.
 */
export const useTesterMemoryStore = create<TesterMemoryStore>()(() => ({ byThread: {} }));

export function useTesterMemory(threadKey: string): TesterMemory {
  return useTesterMemoryStore((store) => store.byThread[threadKey] ?? NOTHING);
}

export function updateTesterMemory(
  threadKey: string,
  update: (memory: TesterMemory) => Partial<TesterMemory>,
): void {
  useTesterMemoryStore.setState((store) => {
    const { [threadKey]: current = NOTHING, ...others } = store.byThread;
    const kept = Object.entries(others).slice(-(MAX_THREADS - 1));
    return {
      byThread: { ...Object.fromEntries(kept), [threadKey]: { ...current, ...update(current) } },
    };
  });
}

export function updateTesterScreen(threadKey: string, patch: Partial<TesterScreen>): void {
  updateTesterMemory(threadKey, ({ screen }) => ({ screen: { ...screen, ...patch } }));
}

export function rememberTesterEvidence(
  threadKey: string,
  key: string,
  evidence: TesterEvidenceResult,
): void {
  updateTesterMemory(threadKey, (memory) => ({
    evidence: Object.fromEntries(
      [
        ...Object.entries(memory.evidence).filter(([other]) => other !== key),
        [key, evidence],
      ].slice(-MAX_PICTURES),
    ),
  }));
}

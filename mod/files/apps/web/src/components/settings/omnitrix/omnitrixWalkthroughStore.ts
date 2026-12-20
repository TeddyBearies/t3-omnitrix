import { useSyncExternalStore } from "react";

import { createLocalStore } from "../../omnitrix/createLocalStore";

/** Whether the first-run walkthrough has been finished or skipped on this device. */
export interface OmnitrixWalkthroughRecord {
  readonly seenAt: string | null;
  /** How it ended, for the settings page ("Finished" vs "Skipped"). */
  readonly outcome: "finished" | "skipped" | null;
}

const EMPTY: OmnitrixWalkthroughRecord = { seenAt: null, outcome: null };

export const OMNITRIX_WALKTHROUGH_STORAGE_KEY = "t3:omnitrix:walkthrough:v1";

function normalize(raw: unknown): OmnitrixWalkthroughRecord {
  if (!raw || typeof raw !== "object") return EMPTY;
  const input = raw as Partial<Record<keyof OmnitrixWalkthroughRecord, unknown>>;
  return {
    seenAt: typeof input.seenAt === "string" ? input.seenAt : null,
    outcome: input.outcome === "finished" || input.outcome === "skipped" ? input.outcome : null,
  };
}

const store = createLocalStore<OmnitrixWalkthroughRecord>({
  storageKey: OMNITRIX_WALKTHROUGH_STORAGE_KEY,
  fallback: EMPTY,
  normalize,
});

export const readOmnitrixWalkthrough = store.read;
export const useOmnitrixWalkthroughRecord = store.useStore;

export function markOmnitrixWalkthroughSeen(
  outcome: "finished" | "skipped",
  now: Date = new Date(),
): OmnitrixWalkthroughRecord {
  return store.commit({ seenAt: now.toISOString(), outcome });
}

export function resetOmnitrixWalkthrough(): OmnitrixWalkthroughRecord {
  return store.commit(EMPTY);
}

/** Show it automatically only once, and only in the desktop app (it is about desktop surfaces). */
export function shouldAutoOpenWalkthrough(
  record: OmnitrixWalkthroughRecord,
  hasDesktopBridge: boolean,
): boolean {
  return hasDesktopBridge && record.seenAt === null;
}

// In-memory "open" signal so Settings can re-open the walkthrough hosted in the app shell.
let open = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function openOmnitrixWalkthrough(): void {
  open = true;
  emit();
}

export function closeOmnitrixWalkthrough(): void {
  open = false;
  emit();
}

export function isOmnitrixWalkthroughOpen(): boolean {
  return open;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOmnitrixWalkthroughOpen(): boolean {
  return useSyncExternalStore(subscribe, isOmnitrixWalkthroughOpen, () => false);
}

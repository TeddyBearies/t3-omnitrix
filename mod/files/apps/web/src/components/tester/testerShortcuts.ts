import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

import { useRightPanelStore } from "~/rightPanelStore";

export type TesterShortcut = "test-changes" | "take-control" | "stop";

interface PendingShortcut {
  readonly threadKey: string;
  readonly shortcut: TesterShortcut;
  readonly pressedAt: number;
}

/** A panel that opens much later must not act on an old key press. */
const STALE_AFTER_MS = 15_000;

const usePendingStore = create<{ readonly pending: PendingShortcut | null }>()(() => ({
  pending: null,
}));

/** Opens Juryrigg if it's closed. The panel does the rest once it knows what is going on. */
export function pressTesterShortcut(threadRef: ScopedThreadRef, shortcut: TesterShortcut): void {
  usePendingStore.setState({
    pending: { threadKey: scopedThreadKey(threadRef), shortcut, pressedAt: Date.now() },
  });
  useRightPanelStore.getState().open(threadRef, "tester");
}

export function usePendingTesterShortcut(threadKey: string): PendingShortcut | null {
  return usePendingStore((store) =>
    store.pending?.threadKey === threadKey ? store.pending : null,
  );
}

/** Hands over a key press once, or nothing when it's too old to act on. */
export function takeTesterShortcut(pressed: PendingShortcut): TesterShortcut | null {
  usePendingStore.setState((store) => (store.pending === pressed ? { pending: null } : store));
  return Date.now() - pressed.pressedAt < STALE_AFTER_MS ? pressed.shortcut : null;
}

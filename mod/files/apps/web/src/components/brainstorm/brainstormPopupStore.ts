import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";

import { useComposerDraftStore } from "~/composerDraftStore";
import { readThreadShell } from "~/state/entities";

export interface BrainstormTarget {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Whose board to show; `null` is the project's. */
  readonly threadId: ThreadId | null;
}

interface BrainstormPopupState {
  /** Where the pop-up board is open, or `null` when it is closed. */
  readonly target: BrainstormTarget | null;
  readonly open: (target: BrainstormTarget) => void;
  readonly close: () => void;
}

export const useBrainstormPopupStore = create<BrainstormPopupState>()((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));

/** Opens the pop-up board. Every way into Brainstorm goes through here. */
export function openBrainstorm(target: BrainstormTarget) {
  useBrainstormPopupStore.getState().open(target);
}

/** Opens the board for a chat: its own board, or its project's. */
export function openBrainstormForThread(threadRef: ScopedThreadRef) {
  const draft = useComposerDraftStore.getState().draftThreadsByThreadKey[scopedThreadKey(threadRef)];
  const projectId = readThreadShell(threadRef)?.projectId ?? draft?.projectId ?? null;
  if (projectId === null) return;
  openBrainstorm({
    environmentId: threadRef.environmentId,
    projectId,
    threadId: threadRef.threadId,
  });
}

export function toggleBrainstormForThread(threadRef: ScopedThreadRef) {
  const { target, close } = useBrainstormPopupStore.getState();
  if (target !== null) close();
  else openBrainstormForThread(threadRef);
}

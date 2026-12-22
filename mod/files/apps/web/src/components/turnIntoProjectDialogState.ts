import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

/**
 * Which thread has the Turn into project dialog open. The thread menu and the sidebar menu both
 * close as their command runs, so one host in the app root renders the dialog.
 */
export const turnIntoProjectDialogThreadAtom = Atom.make<ScopedThreadRef | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("turn-into-project:dialog-thread"),
);

export function openTurnIntoProjectDialog(threadRef: ScopedThreadRef): void {
  appAtomRegistry.set(turnIntoProjectDialogThreadAtom, threadRef);
}

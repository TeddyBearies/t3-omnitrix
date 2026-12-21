import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ServerCustomUpdateAction, ServerCustomUpdateResult } from "@t3tools/contracts";
import { OMNITRIX_DISPLAY_NAME } from "@t3tools/shared/omnitrixPaths";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { APP_BASE_NAME } from "../branding";
import { isElectron } from "../env";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "./primaryEnvironment";
import { formatEnvironmentQueryError } from "./query";
import { serverEnvironment } from "./server";

/**
 * T3 Omnitrix updates through its own repacker, not the stock T3 Code updater. Only the packaged
 * desktop app can do that, so a browser tab on an Omnitrix server never shows these controls.
 */
export const isOmnitrixDesktop = isElectron && APP_BASE_NAME === OMNITRIX_DISPLAY_NAME;

export interface OmnitrixUpdateState {
  readonly snapshot: ServerCustomUpdateResult | null;
  /** The request in flight, so buttons can say what they are doing. */
  readonly busy: ServerCustomUpdateAction | null;
  /** Why the last request failed; cleared by the next one that works. */
  readonly error: string | null;
  /** When a check last got an answer, in milliseconds. */
  readonly checkedAt: number | null;
  /** An update or restore has started and is being followed to its end. */
  readonly watching: boolean;
}

const INITIAL_STATE: OmnitrixUpdateState = {
  snapshot: null,
  busy: null,
  error: null,
  checkedAt: null,
  watching: false,
};

export const omnitrixUpdateStateAtom = Atom.make<OmnitrixUpdateState>(INITIAL_STATE).pipe(
  Atom.keepAlive,
  Atom.withLabel("omnitrix-update-state"),
);

export function useOmnitrixUpdateState(): OmnitrixUpdateState {
  return useAtomValue(omnitrixUpdateStateAtom);
}

export function readOmnitrixUpdateState(): OmnitrixUpdateState {
  return appAtomRegistry.get(omnitrixUpdateStateAtom);
}

function patchState(patch: Partial<OmnitrixUpdateState>): void {
  appAtomRegistry.update(omnitrixUpdateStateAtom, (state) => ({ ...state, ...patch }));
}

export function setOmnitrixUpdateWatching(watching: boolean): void {
  patchState({ watching });
}

/** Reads and checks share one request while it is in flight, so mashing a button asks once. */
const inFlight = new Map<ServerCustomUpdateAction, Promise<ServerCustomUpdateResult | null>>();

const isQuiet = (action: ServerCustomUpdateAction) => action === "status";

/**
 * Asks this computer's Omnitrix server to do `action`. Resolves to its answer, or null when the
 * server could not be reached or refused; `error` then says why. The server is always the local
 * one: the app updating is the app running here, whichever machine's threads are on screen.
 */
export function runOmnitrixUpdateAction(
  action: ServerCustomUpdateAction,
): Promise<ServerCustomUpdateResult | null> {
  const existing = inFlight.get(action);
  if (existing) return existing;

  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  if (environmentId === null) {
    const error = m(msg("Omnitrix is still starting. Try again in a moment."));
    patchState({ error });
    return Promise.resolve(null);
  }

  // Polling a running update must not make the buttons flicker as if the user had pressed one.
  if (!isQuiet(action)) patchState({ busy: action });
  const request = runAtomCommand(
    appAtomRegistry,
    serverEnvironment.customUpdate,
    { environmentId, input: { action } },
    { reportFailure: false },
  )
    .then((result): ServerCustomUpdateResult | null => {
      if (result._tag === "Success") {
        patchState({
          snapshot: result.value,
          error: null,
          ...(action === "check" ? { checkedAt: Date.now() } : {}),
        });
        return result.value;
      }
      patchState({ error: formatEnvironmentQueryError(result.cause) });
      return null;
    })
    .finally(() => {
      inFlight.delete(action);
      if (!isQuiet(action)) patchState({ busy: null });
    });
  inFlight.set(action, request);
  return request;
}

/** Forgets everything; for tests. */
export function resetOmnitrixUpdateState(): void {
  inFlight.clear();
  appAtomRegistry.set(omnitrixUpdateStateAtom, INITIAL_STATE);
}

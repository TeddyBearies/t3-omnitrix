import type { EnvironmentId, ServerCustomUpdateResult } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  isOmnitrixDesktop,
  readOmnitrixUpdateState,
  runOmnitrixUpdateAction,
  setOmnitrixUpdateWatching,
} from "~/state/omnitrixUpdate";
import {
  pickOmnitrixBootNotice,
  safeOmnitrixReleaseUrl,
  type OmnitrixBootNotice,
} from "~/state/omnitrixUpdate.logic";
import { environmentPresentations } from "~/state/presentation";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { clearSavedUpdateEverythingResult, setUpdateEverythingRun } from "./updateEverythingRun";

const SEEN_NOTICE_KEY = "t3omnitrix:seen-update-key:v1";
const POLL_INTERVAL_MS = 1_500;
/** The repacker takes a moment to write its lock; a run that never appears did not start. */
const START_GRACE_MS = 20_000;
const MAX_WATCH_MS = 45 * 60_000;
const FIRST_CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60_000;

function readSeenNoticeKey(): string | null {
  try {
    return window.localStorage.getItem(SEEN_NOTICE_KEY);
  } catch {
    return null;
  }
}

function writeSeenNoticeKey(key: string): void {
  try {
    window.localStorage.setItem(SEEN_NOTICE_KEY, key);
  } catch {}
}

function openUpdateLog(): void {
  void window.desktopBridge?.omnitrix?.openUpdateLog?.().catch(() => {});
}

/** The run that was waiting to restart the app did not get that far; its capsule must not linger. */
function dropStalledRun(): void {
  setUpdateEverythingRun((run) => (run?.phase === "installing" ? null : run));
  clearSavedUpdateEverythingResult();
}

function showFailure(restoring: boolean, error: string | null): void {
  dropStalledRun();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: restoring ? m(msg("Could not restore Omnitrix")) : m(msg("Omnitrix did not update")),
      description: error ?? m(msg("The update stopped before it finished.")),
      actionProps: { children: m(msg("View log")), onClick: openUpdateLog },
    }),
  );
}

function showNotice(notice: OmnitrixBootNotice, snapshot: ServerCustomUpdateResult): void {
  if (notice.kind === "failed") {
    showFailure(notice.restoring, notice.error);
    return;
  }
  const restored = notice.kind === "restored";
  const url = safeOmnitrixReleaseUrl(
    notice.tag !== null && notice.tag === snapshot.omnitrixLatestTag
      ? snapshot.omnitrixReleaseUrl
      : null,
    snapshot.releaseRepo,
    notice.tag,
  );
  toastManager.add(
    stackedThreadToast({
      type: "success",
      title:
        notice.tag === null
          ? restored
            ? m(msg("Restored the previous Omnitrix"))
            : m(msg("Omnitrix updated"))
          : restored
            ? m(msg("Restored Omnitrix {tag}", { tag: notice.tag }))
            : m(msg("Updated to Omnitrix {tag}", { tag: notice.tag })),
      ...(notice.tag === null
        ? {}
        : {
            actionProps: {
              children: m(msg("Release notes")),
              onClick: () => void openDesktopUpdateReleaseNotes(window.desktopBridge, url),
            },
          }),
    }),
  );
}

/** Tells the user, once, how the last update or restore ended, if they have not heard yet. */
export function announceOmnitrixUpdateOutcome(snapshot: ServerCustomUpdateResult | null): void {
  const notice = pickOmnitrixBootNotice(snapshot, readSeenNoticeKey(), Date.now());
  if (notice === null || snapshot === null) return;
  writeSeenNoticeKey(notice.key);
  showNotice(notice, snapshot);
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let watching: Promise<void> | null = null;

/**
 * Follows an update or restore that has started, or was already running, until it finishes. It
 * stops at once if the app quits (the process goes with it), and says so if the run never began.
 */
export function watchOmnitrixUpdate(since: number = Date.now()): Promise<void> {
  if (watching !== null) return watching;
  setOmnitrixUpdateWatching(true);
  watching = (async () => {
    const begun = Date.now();
    let sawRunning = false;
    while (Date.now() - begun < MAX_WATCH_MS) {
      const snapshot = await runOmnitrixUpdateAction("status");
      if (snapshot?.updateRunning) {
        sawRunning = true;
      } else if (snapshot) {
        const startedAt = Date.parse(snapshot.lastUpdate?.startedAt ?? "");
        const isNewRun = Number.isFinite(startedAt) && startedAt >= since - 2_000;
        if (sawRunning || isNewRun) {
          announceOmnitrixUpdateOutcome(snapshot);
          return;
        }
        if (Date.now() - begun > START_GRACE_MS) {
          showFailure(false, m(msg("The update did not start. Details are in the update log.")));
          return;
        }
      }
      await wait(POLL_INTERVAL_MS);
    }
  })().finally(() => {
    watching = null;
    setOmnitrixUpdateWatching(false);
  });
  return watching;
}

/** This computer's environment once it is connected: the server that answers update requests. */
const connectedLocalEnvironmentAtom = Atom.make((get): EnvironmentId | null => {
  const environmentId = get(localEnvironmentIdAtom);
  if (environmentId === null) return null;
  const presentation = get(environmentPresentations.presentationsAtom).get(environmentId);
  return presentation?.connection.phase === "connected" ? environmentId : null;
}).pipe(Atom.withLabel("omnitrix-update-connected-local-environment"));

/**
 * Keeps the Omnitrix update state fresh: reads it as soon as the local server is up (and says how
 * the update that restarted the app went), checks GitHub shortly after launch and every few
 * hours, and follows a run that is in progress. Does nothing outside the Omnitrix desktop app.
 */
export function startOmnitrixUpdateLifecycle(): () => void {
  if (!isOmnitrixDesktop) return () => {};

  let handled: EnvironmentId | null = null;
  let firstCheck: ReturnType<typeof setTimeout> | null = null;
  let repeatCheck: ReturnType<typeof setInterval> | null = null;

  const backgroundCheck = () => {
    const { busy, snapshot } = readOmnitrixUpdateState();
    if (busy !== null || snapshot?.updateRunning === true || watching !== null) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void runOmnitrixUpdateAction("check");
  };

  const boot = async () => {
    const snapshot = await runOmnitrixUpdateAction("status");
    if (snapshot?.updateRunning) void watchOmnitrixUpdate(0);
    else announceOmnitrixUpdateOutcome(snapshot);
    if (firstCheck !== null) clearTimeout(firstCheck);
    firstCheck = setTimeout(backgroundCheck, FIRST_CHECK_DELAY_MS);
    if (repeatCheck === null) repeatCheck = setInterval(backgroundCheck, CHECK_INTERVAL_MS);
  };

  const unsubscribe = appAtomRegistry.subscribe(
    connectedLocalEnvironmentAtom,
    (environmentId) => {
      if (environmentId === null || environmentId === handled) return;
      handled = environmentId;
      void boot();
    },
    { immediate: true },
  );

  // A check that could not run offline should not wait out the interval once the network is back.
  const onOnline = () => {
    const { checkedAt } = readOmnitrixUpdateState();
    if (checkedAt === null || Date.now() - checkedAt > 60 * 60_000) backgroundCheck();
  };
  window.addEventListener("online", onOnline);

  return () => {
    unsubscribe();
    window.removeEventListener("online", onOnline);
    if (firstCheck !== null) clearTimeout(firstCheck);
    if (repeatCheck !== null) clearInterval(repeatCheck);
  };
}

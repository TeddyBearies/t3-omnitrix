import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  RefreshCwIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  readOmnitrixUpdateState,
  runOmnitrixUpdateAction,
  useOmnitrixUpdateState,
} from "../../state/omnitrixUpdate";
import {
  officialUpdateOffer,
  safeOmnitrixReleaseUrl,
  type OmnitrixUpdateSnapshot,
} from "../../state/omnitrixUpdate.logic";
import { watchOmnitrixUpdate } from "../sidebar/omnitrixUpdateLifecycle";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";

/** Opening the page re-checks GitHub unless a check already ran this recently. */
const RECHECK_AFTER_MS = 10 * 60_000;

const versionLine = (
  installed: string | null,
  latest: string | null,
  missing: string,
  unknown: string,
) => `${installed ?? missing} → ${latest ?? unknown}`;

function installedOmnitrixLabel(snapshot: OmnitrixUpdateSnapshot, gt: ReturnType<typeof useGT>) {
  return snapshot.omnitrixInstalledTag ?? gt("local build");
}

export function CustomUpdateSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const { snapshot, busy, error, watching } = useOmnitrixUpdateState();
  const [confirming, setConfirming] = useState(false);
  const [confirmingRestore, setConfirmingRestore] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks the remote release feed when the updater opens, unless a recent check already answered
  useEffect(() => {
    if (!environmentId) return;
    const { checkedAt, busy: inFlight } = readOmnitrixUpdateState();
    if (inFlight !== null) return;
    if (checkedAt === null || Date.now() - checkedAt > RECHECK_AFTER_MS) {
      void runOmnitrixUpdateAction("check");
    }
  }, [environmentId]);

  const handleAction = async (action: "check" | "update" | "update-omnitrix" | "rollback") => {
    const since = Date.now();
    const result = await runOmnitrixUpdateAction(action);
    if (action === "check") return;
    if (result?.started) {
      void watchOmnitrixUpdate(since);
      return;
    }
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title:
          action === "rollback" ? gt("Could not restore Omnitrix") : gt("Omnitrix did not update"),
        description:
          result?.summary || readOmnitrixUpdateState().error || gt("An unexpected error occurred."),
      }),
    );
  };

  const last = snapshot?.lastUpdate ?? null;
  const updateRunning = snapshot?.updateRunning === true || watching;
  const starting = busy === "update" || busy === "update-omnitrix" || busy === "rollback";
  const releaseUrl = safeOmnitrixReleaseUrl(null, snapshot?.releaseRepo, null);
  const officialOffer = officialUpdateOffer(snapshot);
  const canOpenLog = typeof window.desktopBridge?.omnitrix?.openUpdateLog === "function";

  return (
    <>
      <SettingsRow
        title={gt("Omnitrix updates")}
        description={gt(
          "Install the latest Omnitrix release here, or open GitHub to download the package.",
        )}
        control={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null || updateRunning || environmentId === null}
              onClick={() => void handleAction("check")}
            >
              <RefreshCwIcon className={`size-3.5 ${busy === "check" ? "animate-spin" : ""}`} />
              {busy === "check" ? <T>Checking...</T> : <T>Check for updates</T>}
            </Button>
            <Button
              size="sm"
              disabled={busy !== null || environmentId === null || updateRunning}
              onClick={() => setConfirming(true)}
            >
              <DownloadIcon className="size-3.5" />
              {starting ? (
                <T>Starting...</T>
              ) : updateRunning ? (
                <T>Updating...</T>
              ) : (
                <T>Update Omnitrix</T>
              )}
            </Button>
            <Button
              size="sm"
              variant="ghost-muted"
              render={<a href={releaseUrl} target="_blank" rel="noreferrer noopener" />}
            >
              <ExternalLinkIcon className="size-3.5" />
              <T>GitHub releases</T>
            </Button>
          </div>
        }
      />

      {snapshot ? (
        <div className="mt-3 rounded-xl border border-border bg-card p-3.5 text-xs">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <div className="rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5">
              <div className="text-muted-foreground">
                <T>Official T3 Code</T>
              </div>
              <div className="font-mono">
                {versionLine(
                  snapshot.officialInstalled,
                  snapshot.officialLatest,
                  gt("not installed"),
                  gt("unknown"),
                )}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5">
              <div className="text-muted-foreground">
                <T>
                  Omnitrix from <Var>{snapshot.releaseRepo}</Var>
                </T>
              </div>
              <div className="font-mono">
                {versionLine(
                  installedOmnitrixLabel(snapshot, gt),
                  snapshot.omnitrixLatestTag,
                  gt("not installed"),
                  gt("unknown"),
                )}
                {snapshot.omnitrixBuiltFor ? ` (T3 ${snapshot.omnitrixBuiltFor})` : ""}
              </div>
            </div>
          </div>
          {snapshot.summary ? (
            <div className="mt-2 text-muted-foreground">{snapshot.summary}</div>
          ) : null}
          {snapshot.localBuild ? (
            <div className="mt-2 text-muted-foreground">
              <T>
                This is a local build, so it isn't compared with published releases. Updating
                installs the latest release over it.
              </T>
            </div>
          ) : null}
          {snapshot.rateLimited ? (
            <div className="mt-2 text-muted-foreground">
              <T>GitHub is limiting checks right now, so this is the last result it gave.</T>
            </div>
          ) : snapshot.stale ? (
            <div className="mt-2 text-muted-foreground">
              <T>Couldn't reach GitHub, so this is the last result it gave.</T>
            </div>
          ) : null}
          {error ? <div className="mt-2 text-destructive">{error}</div> : null}
          {last ? (
            <div
              className={`mt-2 ${last.state === "failed" || last.state === "interrupted" ? "text-destructive" : ""}`}
            >
              {last.state === "running" ? (
                <T>
                  Update running: <Var>{last.steps.at(-1) ?? "starting"}</Var>
                </T>
              ) : last.state === "failed" || last.state === "interrupted" ? (
                <T>
                  Last update didn't finish: <Var>{last.error ?? "unknown error"}</Var>
                </T>
              ) : (
                <T>
                  Last update: <Var>{last.summary ?? "done"}</Var>
                </T>
              )}
            </div>
          ) : null}
          {last || snapshot.hasBackup ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {canOpenLog && last ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void window.desktopBridge?.omnitrix?.openUpdateLog?.()}
                >
                  <FileTextIcon className="size-3" />
                  <T>View update log</T>
                </Button>
              ) : null}
              {snapshot.hasBackup ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy !== null || updateRunning}
                  onClick={() => setConfirmingRestore(true)}
                >
                  <RotateCcwIcon className="size-3" />
                  {snapshot.backupReleaseTag ? (
                    <T>
                      Restore <Var>{snapshot.backupReleaseTag}</Var>
                    </T>
                  ) : (
                    <T>Restore previous Omnitrix</T>
                  )}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Update Omnitrix?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This downloads the latest Omnitrix release (and official T3 Code when it's safe),
                then closes Omnitrix, swaps in the new build and reopens it. Running agents in
                Omnitrix will stop. The old apps are kept as backups.
              </T>
            </AlertDialogDescription>
            {snapshot?.officialRunning ? (
              <AlertDialogDescription>
                <T>
                  Official T3 Code is open, so it won't be updated or closed. Quit it first to
                  update it too.
                </T>
              </AlertDialogDescription>
            ) : null}
            {officialOffer.status === "blocked" &&
            officialOffer.reason === "held" &&
            snapshot?.omnitrixBuiltFor ? (
              <AlertDialogDescription>
                <T>
                  Official T3 Code stays on <Var>{snapshot.omnitrixBuiltFor}</Var> to match
                  Omnitrix, because this install still shares data with it.
                </T>
              </AlertDialogDescription>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="outline"
              onClick={() => {
                setConfirming(false);
                void handleAction("update");
              }}
            >
              <T>Update both apps</T>
            </Button>
            <Button
              onClick={() => {
                setConfirming(false);
                void handleAction("update-omnitrix");
              }}
            >
              <T>Update Omnitrix only</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <AlertDialog open={confirmingRestore} onOpenChange={setConfirmingRestore}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {snapshot?.backupReleaseTag ? (
                <T>
                  Restore Omnitrix <Var>{snapshot.backupReleaseTag}</Var>?
                </T>
              ) : (
                <T>Restore the previous Omnitrix?</T>
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Omnitrix closes, the build the last update replaced comes back, and Omnitrix
                reopens. Running agents will stop. The build you have now is kept, so you can switch
                back.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              onClick={() => {
                setConfirmingRestore(false);
                void handleAction("rollback");
              }}
            >
              <T>Restore</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CircleArrowUpIcon,
  CircleCheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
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
  summarizeOmnitrixReleaseNotes,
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
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Opening the page re-checks GitHub unless a check already ran this recently. */
const RECHECK_AFTER_MS = 10 * 60_000;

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
  const locked = busy !== null || updateRunning || environmentId === null;
  const releaseUrl = safeOmnitrixReleaseUrl(null, snapshot?.releaseRepo, null);
  const officialOffer = officialUpdateOffer(snapshot);
  const canOpenLog = typeof window.desktopBridge?.omnitrix?.openUpdateLog === "function";

  const installed = snapshot?.omnitrixInstalledTag ?? null;
  const latest = snapshot?.omnitrixLatestTag ?? null;
  const localBuild = snapshot?.localBuild === true;
  const hasUpdate = snapshot?.hasUpdate === true && latest !== null;
  const failed = last?.state === "failed" || last?.state === "interrupted";
  // A build that is not a release can still move to the latest one.
  const canInstall = hasUpdate || (localBuild && latest !== null) || failed;
  const notes = summarizeOmnitrixReleaseNotes(snapshot?.omnitrixReleaseNotes);

  const status = updateRunning
    ? {
        icon: <Spinner className="size-5" />,
        title: <T>Updating Omnitrix...</T>,
        detail: <T>Omnitrix restarts by itself when it's ready.</T>,
      }
    : hasUpdate
      ? {
          icon: <CircleArrowUpIcon className="size-5 text-primary" />,
          title: (
            <T>
              <Var>{latest}</Var> is available
            </T>
          ),
          detail: installed ? (
            <T>
              You have <Var>{installed}</Var>.
            </T>
          ) : null,
        }
      : localBuild
        ? {
            icon: <CircleArrowUpIcon className="size-5 text-muted-foreground" />,
            title: <T>You're on a local build</T>,
            detail: latest ? (
              <T>
                The latest release is <Var>{latest}</Var>. Installing it replaces this build.
              </T>
            ) : null,
          }
        : installed && latest
          ? {
              icon: <CircleCheckIcon className="size-5 text-emerald-500" />,
              title: <T>Omnitrix is up to date</T>,
              detail: (
                <T>
                  You have <Var>{installed}</Var>.
                </T>
              ),
            }
          : {
              icon: <RefreshCwIcon className="size-5 text-muted-foreground" />,
              title: <T>Omnitrix updates</T>,
              detail: <T>Check GitHub for a newer release.</T>,
            };

  return (
    <>
      <div className="space-y-3 text-xs">
        <section className="rounded-xl border border-border/80 bg-card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/60">
              {status.icon}
            </div>
            <div className="min-w-40 flex-1" role="status">
              <h3 className="text-sm font-semibold text-foreground">{status.title}</h3>
              {status.detail ? <p className="text-muted-foreground">{status.detail}</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={canInstall ? "ghost-muted" : "outline"}
                disabled={locked}
                onClick={() => void handleAction("check")}
              >
                <RefreshCwIcon className={`size-3.5 ${busy === "check" ? "animate-spin" : ""}`} />
                {busy === "check" ? <T>Checking...</T> : <T>Check for updates</T>}
              </Button>
              {canInstall ? (
                <Button size="sm" disabled={locked} onClick={() => setConfirming(true)}>
                  <DownloadIcon className="size-3.5" />
                  {starting ? (
                    <T>Starting...</T>
                  ) : updateRunning ? (
                    <T>Updating...</T>
                  ) : failed && !hasUpdate && !localBuild ? (
                    <T>Try again</T>
                  ) : (
                    <T>Update Omnitrix</T>
                  )}
                </Button>
              ) : null}
            </div>
          </div>

          {updateRunning && last?.state === "running" && last.steps.length > 0 ? (
            <ol className="mt-3 space-y-1 border-t border-border/60 pt-3">
              {last.steps.map((step, index) => (
                <li
                  key={step}
                  className={`flex items-center gap-2 ${index === last.steps.length - 1 ? "text-foreground" : "text-muted-foreground"}`}
                >
                  {index === last.steps.length - 1 ? (
                    <Spinner className="size-3.5" />
                  ) : (
                    <CircleCheckIcon className="size-3.5" />
                  )}
                  {step}
                </li>
              ))}
            </ol>
          ) : null}

          {!updateRunning && (failed || error) ? (
            <div
              className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
              role="alert"
            >
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="font-medium text-destructive">
                  {failed ? (
                    <T>The last update didn't finish. Omnitrix was left as it was.</T>
                  ) : (
                    <T>Something went wrong.</T>
                  )}
                </p>
                <p className="break-words text-muted-foreground">
                  {error ?? last?.error ?? <T>Unknown error</T>}
                </p>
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
              </div>
            </div>
          ) : null}

          {!updateRunning && (snapshot?.rateLimited || snapshot?.stale) ? (
            <p className="mt-3 text-muted-foreground">
              {snapshot.rateLimited ? (
                <T>GitHub is limiting checks right now, so this is the last result it gave.</T>
              ) : (
                <T>Couldn't reach GitHub, so this is the last result it gave.</T>
              )}
            </p>
          ) : null}

          {(hasUpdate || localBuild) && notes.items.length > 0 ? (
            <div className="mt-3 border-t border-border/60 pt-3">
              <p className="font-medium text-foreground">
                <T>
                  What's in <Var>{latest}</Var>
                </T>
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                {notes.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        <div className="flex flex-wrap items-center gap-2">
          {snapshot?.hasBackup ? (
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
          <Button
            size="xs"
            variant="ghost-muted"
            render={<a href={releaseUrl} target="_blank" rel="noreferrer noopener" />}
          >
            <ExternalLinkIcon className="size-3" />
            <T>GitHub releases</T>
          </Button>
        </div>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Update Omnitrix?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Omnitrix will close and reopen, which stops any agents still running. Your current
                version is kept so you can switch back.
              </T>
            </AlertDialogDescription>
            {officialOffer.status === "available" ? (
              <AlertDialogDescription>
                <T>
                  Official T3 Code <Var>{officialOffer.latest}</Var> is also available.
                </T>
              </AlertDialogDescription>
            ) : null}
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
            {officialOffer.status === "available" ? (
              <Button
                variant="outline"
                onClick={() => {
                  setConfirming(false);
                  void handleAction("update");
                }}
              >
                <T>Update both apps</T>
              </Button>
            ) : null}
            <Button
              onClick={() => {
                setConfirming(false);
                void handleAction("update-omnitrix");
              }}
            >
              {officialOffer.status === "available" ? (
                <T>Update Omnitrix only</T>
              ) : (
                <T>Update and restart</T>
              )}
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

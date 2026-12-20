import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, DownloadIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { SettingsRow } from "./settingsLayout";

interface UpdateSnapshot {
  readonly officialInstalled: string | null;
  readonly officialLatest: string | null;
  readonly omnitrixInstalledTag: string | null;
  readonly omnitrixInstalledBase: string | null;
  readonly omnitrixLatestTag: string | null;
  readonly omnitrixBuiltFor: string | null;
  readonly releaseRepo: string;
  readonly officialRunning: boolean;
  readonly isolatedIdentity?: boolean | undefined;
  readonly updateRunning: boolean;
  readonly started: boolean;
  readonly lastUpdate: {
    readonly state: string;
    readonly finishedAt: string | null;
    readonly summary: string | null;
    readonly error: string | null;
    readonly steps: ReadonlyArray<string>;
  } | null;
  readonly summary: string;
}

type UpdateAction = "check" | "update" | "update-omnitrix";

const versionLine = (installed: string | null, latest: string | null) =>
  `${installed ?? "not installed"} → ${latest ?? "unknown"}`;

export function CustomUpdateSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const runCustomUpdate = useAtomCommand(serverEnvironment.customUpdate, {
    reportFailure: true,
  });

  const [busyAction, setBusyAction] = useState<UpdateAction | null>(
    environmentId === null ? null : "check",
  );
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null);
  const [confirming, setConfirming] = useState(false);
  const runUpdate = useStableCallback(runCustomUpdate);

  const handleAction = async (action: UpdateAction) => {
    if (!environmentId) return;
    setBusyAction(action);
    const result = await runUpdate({ environmentId, input: { action } }).finally(() =>
      setBusyAction(null),
    );
    if (result._tag === "Success") setSnapshot(result.value);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks the remote release feed once when the updater opens
  useEffect(() => {
    if (!environmentId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void runUpdate({ environmentId, input: { action: "check" } }, { signal })
      .then((result) => {
        if (!signal.aborted && result._tag === "Success") setSnapshot(result.value);
      })
      .finally(() => {
        if (!signal.aborted) setBusyAction(null);
      });
    return () => controller.abort();
  }, [environmentId, runUpdate]);

  const last = snapshot?.lastUpdate ?? null;
  const releaseRepo = snapshot?.releaseRepo;
  const releaseUrl =
    releaseRepo && /^[\w.-]+\/[\w.-]+$/.test(releaseRepo)
      ? `https://github.com/${releaseRepo}/releases`
      : "https://github.com/TeddyBearies/t3-omnitrix/releases";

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
              disabled={busyAction !== null || environmentId === null}
              onClick={() => void handleAction("check")}
            >
              <RefreshCwIcon
                className={`size-3.5 ${busyAction === "check" ? "animate-spin" : ""}`}
              />
              {busyAction === "check" ? <T>Checking...</T> : <T>Check for updates</T>}
            </Button>
            <Button
              size="sm"
              disabled={
                busyAction !== null ||
                environmentId === null ||
                snapshot?.started === true ||
                snapshot?.updateRunning === true
              }
              onClick={() => setConfirming(true)}
            >
              <DownloadIcon className="size-3.5" />
              {busyAction === "update" || busyAction === "update-omnitrix" ? (
                <T>Starting...</T>
              ) : snapshot?.updateRunning ? (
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
                {versionLine(snapshot.officialInstalled, snapshot.officialLatest)}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5">
              <div className="text-muted-foreground">
                <T>
                  Omnitrix from <Var>{snapshot.releaseRepo}</Var>
                </T>
              </div>
              <div className="font-mono">
                {versionLine(snapshot.omnitrixInstalledTag, snapshot.omnitrixLatestTag)}
                {snapshot.omnitrixBuiltFor ? ` (T3 ${snapshot.omnitrixBuiltFor})` : ""}
              </div>
            </div>
          </div>
          <div className="mt-2 text-muted-foreground">{snapshot.summary}</div>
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
            {!snapshot?.isolatedIdentity &&
            snapshot?.omnitrixBuiltFor &&
            snapshot.officialLatest &&
            snapshot.officialLatest !== snapshot.omnitrixBuiltFor ? (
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
    </>
  );
}

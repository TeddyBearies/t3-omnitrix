import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckCircle2Icon, CircleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";

/** Settings → Omnitrix → Features → Desktop control: is the driver ready, and if not, one press. */
export function OmnitrixDesktopSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    environmentId ? serverEnvironment.omnitrixDesktopStatus({ environmentId, input: {} }) : null,
  );
  const runSetup = useAtomCommand(serverEnvironment.omnitrixDesktopSetup, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [setupFailed, setSetupFailed] = useState(false);
  const { data: status, refresh } = query;

  // The permission switches are flipped in System Settings, so keep looking while they are missing.
  const waiting = status?.state === "needs_permission";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer that re-asks while waiting
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(refresh, 3_000);
    return () => window.clearInterval(timer);
  }, [waiting, refresh]);

  const setUp = async (action: "install" | "grant") => {
    if (!environmentId) return;
    setBusy(true);
    setSetupFailed(false);
    const result = await runSetup({ environmentId, input: { action } });
    setSetupFailed(result._tag !== "Success");
    refresh();
    setBusy(false);
  };

  const failed = setupFailed
    ? gt("That didn’t work. Check the connection and try again.")
    : query.error
      ? gt("Couldn’t check the desktop driver.")
      : "";
  const mac = status?.platform === "darwin";
  const summary = !status
    ? gt("Checking…")
    : status.state === "ready"
      ? gt("Ready. Cua Driver {version}.", { version: status.version ?? "" })
      : status.state === "missing"
        ? gt(
            "One press downloads Cua Driver (open source, about 75 MB), checks it and keeps it with Omnitrix.",
          )
        : status.state === "needs_permission"
          ? gt("Cua Driver needs {permissions} in System Settings → Privacy & Security.", {
              permissions: status.detail ?? "",
            })
          : status.state === "unsupported"
            ? gt("Desktop control works on macOS and Windows.")
            : (status.detail ?? gt("Cua Driver did not start."));

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs text-muted-foreground">
      <div className="flex items-start gap-2" role="status">
        {status?.state === "ready" ? (
          <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success" />
        ) : (
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
        )}
        <p className="leading-relaxed">{summary}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {status?.state === "missing" ? (
          <Button size="xs" disabled={busy} onClick={() => void setUp("install")}>
            {busy ? gt("Setting up…") : gt("Set up")}
          </Button>
        ) : null}
        {status?.state === "needs_permission" ? (
          <Button size="xs" disabled={busy} onClick={() => void setUp("grant")}>
            {gt("Allow access")}
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" disabled={busy} onClick={refresh}>
          {gt("Check again")}
        </Button>
      </div>
      {failed ? (
        <p className="text-destructive" role="alert">
          {failed}
        </p>
      ) : null}
      <p className="leading-relaxed">
        {mac
          ? gt(
              "In a Full access chat, ask an agent to use an app. Say “show me” to watch it, with a Stop button. Start a new chat after switching this on.",
            )
          : gt(
              "In a Full access chat, ask an agent to use an app. Say “show me” to watch it, with a Stop button. Apps open on your screen without taking your keyboard. Windows support is new and not yet tried on a real PC.",
            )}
      </p>
    </div>
  );
}

import type { EnvironmentId, OmnitrixDesktopStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckCircle2Icon, CircleAlertIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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
  const getStatus = useAtomCommand(serverEnvironment.omnitrixDesktopStatus, {
    reportFailure: false,
  });
  const runSetup = useAtomCommand(serverEnvironment.omnitrixDesktopSetup, {
    reportFailure: false,
  });
  const [status, setStatus] = useState<OmnitrixDesktopStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");

  const check = useCallback(async () => {
    if (!environmentId) return;
    const result = await getStatus({ environmentId, input: {} });
    if (result._tag === "Success") {
      setStatus(result.value);
      setFailed("");
    } else {
      setFailed(gt("Couldn’t check the desktop driver."));
    }
  }, [environmentId, getStatus, gt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what is installed on the server's computer
  useEffect(() => {
    void check();
  }, [check]);

  // The permission switches are flipped in System Settings, so keep looking while they are missing.
  const waiting = status?.state === "needs_permission";
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void check(), 3_000);
    return () => window.clearInterval(timer);
  }, [waiting, check]);

  const setUp = async (action: "install" | "grant") => {
    if (!environmentId) return;
    setBusy(true);
    setFailed("");
    const result = await runSetup({ environmentId, input: { action } });
    if (result._tag === "Success") setStatus(result.value);
    else setFailed(gt("That didn’t work. Check the connection and try again."));
    setBusy(false);
  };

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
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void check()}>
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
              "In a Full access chat, ask an agent to use an app. Say “show me” to watch it, with a Stop button. Windows support is new and not yet tried on a real PC.",
            )}
      </p>
    </div>
  );
}

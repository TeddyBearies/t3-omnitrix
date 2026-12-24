import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { StayAwakeAction, StayAwakeStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { useNowSecond } from "~/hooks/useNowSecond";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/** Live status of the primary server's Stay Awake, or `null` until it answers. */
export function useStayAwake() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const status = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.stayAwake({ environmentId, input: {} }),
  ).data;
  const command = useAtomCommand(serverEnvironment.stayAwakeAct, { reportFailure: false });
  const [busy, setBusy] = useState(false);

  const act = async (action: StayAwakeAction): Promise<boolean> => {
    if (environmentId === null) return false;
    setBusy(true);
    const result = await command({ environmentId, input: { action } });
    setBusy(false);
    if (result._tag === "Success") return true;
    const failure = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt("Stay Awake"),
      description: failure instanceof Error ? failure.message : String(failure),
    });
    return false;
  };

  return { status, act, busy };
}

/** "1 h 5 min", "12 min". Rounds up so a running timer never reads zero. */
function TimeLeft({ endsAt }: { readonly endsAt: number }) {
  const gt = useGT();
  const now = useNowSecond();
  const total = Math.max(1, Math.ceil((endsAt - now) / 60_000));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return gt("{minutes} min left", { minutes });
  return minutes === 0
    ? gt("{hours} h left", { hours })
    : gt("{hours} h {minutes} min left", { hours, minutes });
}

function StatusLine({ status }: { readonly status: StayAwakeStatus }) {
  const gt = useGT();
  const reasonLabels = {
    manual: gt("Until you stop"),
    agents: gt("Agents working"),
    power: gt("On power"),
    display: gt("External display"),
    remote: gt("Remote session"),
    call: gt("Microphone in use"),
  };
  const tone = status.awake ? "awake" : status.paused === null ? "idle" : "paused";
  const title =
    tone === "awake"
      ? gt("Keeping your computer awake")
      : tone === "paused"
        ? gt("Letting your computer sleep")
        : gt("Your computer can sleep");
  const detail = status.awake
    ? status.reasons.map((reason, index) => (
        <span key={reason}>
          {index > 0 ? " · " : null}
          {reason === "timer" ? (
            <TimeLeft endsAt={status.session?.endsAt ?? 0} />
          ) : (
            reasonLabels[reason]
          )}
        </span>
      ))
    : status.paused === "battery"
      ? gt("The battery is low. Plug in to resume.")
      : status.paused === "heat"
        ? gt("It is running hot. This resumes once it cools down.")
        : status.paused === "you"
          ? gt("As you asked.")
          : gt("Nothing needs it awake.");
  return (
    <div className="flex items-start gap-2" role="status">
      <span
        aria-hidden="true"
        className={cn(
          "mt-1 size-2 shrink-0 rounded-full",
          tone === "awake"
            ? "bg-success"
            : tone === "paused"
              ? "bg-warning"
              : "bg-muted-foreground/40",
        )}
      />
      <div className="min-w-0">
        <div className="text-xs font-medium text-foreground">{title}</div>
        <div className="text-xs text-muted-foreground">{detail}</div>
      </div>
    </div>
  );
}

export function StayAwakeControls({
  status,
  act,
  busy,
}: {
  readonly status: StayAwakeStatus;
  readonly act: (action: StayAwakeAction) => Promise<boolean>;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const choices = [
    { minutes: 15, label: gt("15 min") },
    { minutes: 30, label: gt("30 min") },
    { minutes: 60, label: gt("1 hour") },
    { minutes: null, label: gt("Until I stop") },
  ];
  return (
    <div className="space-y-2.5">
      <StatusLine status={status} />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt("Keep awake for")}>
        {choices.map((choice) => (
          <Button
            key={choice.minutes ?? "open"}
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void act({ type: "start", minutes: choice.minutes })}
          >
            {choice.label}
          </Button>
        ))}
        {status.paused === "you" ? (
          <Button size="xs" disabled={busy} onClick={() => void act({ type: "resume" })}>
            {gt("Resume")}
          </Button>
        ) : status.reasons.length > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void act({ type: "sleep" })}
          >
            {gt("Let it sleep")}
          </Button>
        ) : null}
      </div>
      {status.lid.conflict ? (
        <p className="text-xs text-warning">
          {gt("Keepresso is running too. Quit it so only one app decides when your Mac sleeps.")}
        </p>
      ) : null}
      {status.lid.blocked ? (
        <p className="text-xs text-warning">
          {gt(
            "Windows would not let Omnitrix change what closing the lid does. A work or school policy may control it.",
          )}
        </p>
      ) : null}
    </div>
  );
}

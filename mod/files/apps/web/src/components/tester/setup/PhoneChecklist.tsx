import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { deviceEnvironment, useDeviceState } from "~/state/device";
import { useEnvironment } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";

/**
 * What a phone test still needs on this computer. It only shows while no phone is running, and
 * never installs or accepts anything itself.
 */
export function PhoneChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly onOpenDevices: () => void;
  readonly onLookAgain: () => Promise<void>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { state, loaded } = useDeviceState(props.environmentId);
  const listDevices = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const serverOs = useEnvironment(props.environmentId)?.serverConfig?.environment.platform.os;
  const [checking, setChecking] = useState(false);

  const supportOn = loaded && state.onboardingCompleted && state.hostStatus !== "disabled";
  const platforms = state.hosts.flatMap((host) => host.platforms);
  const canRun = platforms.some((platform) => platform.available);
  const reasons = [
    ...new Set(
      platforms.flatMap((platform) =>
        !platform.available && platform.reason ? [platform.reason] : [],
      ),
    ),
  ];
  // An iPhone needs a Mac somewhere, so elsewhere only the two ways to reach one are offered.
  const iphoneElsewhere =
    supportOn &&
    serverOs !== undefined &&
    serverOs !== "darwin" &&
    !platforms.some((platform) => platform.platform === "ios" && platform.available);

  const checkAgain = async () => {
    setChecking(true);
    await listDevices({ environmentId: props.environmentId, input: {} });
    await props.onLookAgain();
    setChecking(false);
  };

  return (
    <ol aria-label={gt("Getting a phone ready")} className="rounded-lg border border-border">
      <Row
        number={1}
        done={supportOn}
        title={gt("Phone support")}
        detail={supportOn ? gt("On") : gt("T3's phone tools need to be turned on once.")}
        action={
          supportOn ? null : (
            <Button size="xs" variant="outline" onClick={props.onOpenDevices}>
              {gt("Turn on")}
            </Button>
          )
        }
      />
      <Row
        number={2}
        done={false}
        title={gt("A running phone")}
        detail={
          !supportOn
            ? gt("An emulator or simulator on this computer.")
            : canRun
              ? gt("No emulator or simulator is running.")
              : reasons.length > 0
                ? reasons.join(" ")
                : gt("No emulator or simulator was found.")
        }
        action={
          !supportOn ? null : (
            <div className="flex flex-wrap gap-2">
              {canRun ? (
                <Button size="xs" variant="outline" onClick={props.onOpenDevices}>
                  {gt("Start one")}
                </Button>
              ) : null}
              <Button
                size="xs"
                variant="ghost"
                disabled={checking}
                onClick={() => void checkAgain()}
              >
                {checking ? <Spinner /> : null}
                {gt("Check again")}
              </Button>
            </div>
          )
        }
      >
        {iphoneElsewhere ? (
          <div className="mt-2 space-y-1.5">
            <p className="text-muted-foreground text-xs">
              {gt("For an iPhone, add one of these:")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="xs"
                variant="outline"
                onClick={() => void navigate({ to: "/settings/devices" })}
              >
                {gt("Your own Mac (free)")}
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void navigate({ to: "/settings/devices" })}
              >
                {gt("Expo cloud (paid, Expo apps)")}
              </Button>
            </div>
          </div>
        ) : null}
      </Row>
    </ol>
  );
}

function Row(props: {
  readonly number: number;
  readonly done: boolean;
  readonly title: string;
  readonly detail: string;
  readonly action: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5 not-first:border-t not-first:border-border">
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border font-medium text-xs",
          props.done
            ? "border-success bg-success/10 text-success-foreground"
            : "border-border text-muted-foreground",
        )}
      >
        {props.done ? <CheckIcon className="size-3" /> : props.number}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground text-sm">{props.title}</p>
            <p className="text-muted-foreground text-xs leading-relaxed">{props.detail}</p>
          </div>
          {props.action}
        </div>
        {props.children}
      </div>
    </li>
  );
}

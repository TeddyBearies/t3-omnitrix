import { STAY_AWAKE_BATTERY_FLOORS, type StayAwakePrefs } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { isElectron } from "~/env";
import { usePrimarySettings, useUpdatePrimarySettings } from "~/hooks/useSettings";
import { StayAwakeControls, useStayAwake } from "../../stayAwake/StayAwakeControls";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Switch } from "../../ui/switch";

function Row({
  label,
  description,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-1">
      <span className="min-w-0">
        <span className="block text-xs text-foreground">{label}</span>
        {description ? (
          <span className="block text-xs text-muted-foreground">{description}</span>
        ) : null}
      </span>
      <Switch
        checked={checked}
        onCheckedChange={(next) => onChange(Boolean(next))}
        aria-label={label}
      />
    </label>
  );
}

function Heading({ children }: { readonly children: string }) {
  return (
    <h4 className="pt-2 pb-0.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
      {children}
    </h4>
  );
}

/** Settings → Omnitrix → Features → Stay Awake: live status, triggers, safety and lid mode. */
export function OmnitrixStayAwakeSection({
  prefs,
  onChange,
}: {
  readonly prefs: StayAwakePrefs;
  readonly onChange: (patch: Partial<StayAwakePrefs>) => void;
}) {
  const gt = useGT();
  const { status, act, busy } = useStayAwake();
  const agents = usePrimarySettings((settings) => settings.keepAwakeWhileAgentsWork);
  const updateSettings = useUpdatePrimarySettings();
  const floorLabel = (floor: number) => (floor === 0 ? gt("Never") : `${floor}%`);

  if (status === null) {
    return <p className="mt-2 text-xs text-muted-foreground">{gt("Connecting…")}</p>;
  }
  if (status.platform === null) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {gt("Stay Awake is not available when the server runs on Linux or in WSL.")}
      </p>
    );
  }
  const mac = status.platform === "mac";
  // A Windows PC without a battery has no lid to close.
  const hasLid = mac || status.batteryPercent !== null;

  return (
    <div className="mt-2 rounded-lg border border-border/70 bg-background/70 p-2.5">
      <StayAwakeControls status={status} act={act} busy={busy} />

      <div className="@2xl:grid @2xl:grid-cols-2 @2xl:gap-x-8">
        <div>
          <Heading>{gt("Stay awake when")}</Heading>
          <Row
            label={gt("Agents are working")}
            description={gt(
              "Here, and Claude Code, Codex or Antigravity anywhere on this computer.",
            )}
            checked={agents}
            onChange={(checked) => updateSettings({ keepAwakeWhileAgentsWork: checked })}
          />
          <Row
            label={gt("Plugged into power")}
            checked={prefs.onPower}
            onChange={(onPower) => onChange({ onPower })}
          />
          <Row
            label={gt("An external display is connected")}
            checked={prefs.externalDisplay}
            onChange={(externalDisplay) => onChange({ externalDisplay })}
          />
          <Row
            label={
              mac
                ? gt("Someone is signed in over SSH")
                : gt("Someone is connected over SSH or Remote Desktop")
            }
            checked={prefs.remoteSession}
            onChange={(remoteSession) => onChange({ remoteSession })}
          />
          <Row
            label={gt("The microphone is in use")}
            description={gt("Calls and recordings.")}
            checked={prefs.calls}
            onChange={(calls) => onChange({ calls })}
          />
        </div>
        <div>
          <Heading>{gt("Safety")}</Heading>
          <div className="flex items-center justify-between gap-3 py-1">
            <span className="text-xs text-foreground">{gt("Let it sleep on low battery")}</span>
            <Select
              value={String(prefs.batteryFloor)}
              onValueChange={(value) => onChange({ batteryFloor: Number(value) })}
            >
              <SelectTrigger
                size="sm"
                className="w-24"
                aria-label={gt("Let it sleep on low battery")}
              >
                <SelectValue>{floorLabel(prefs.batteryFloor)}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {STAY_AWAKE_BATTERY_FLOORS.map((floor) => (
                  <SelectItem hideIndicator key={floor} value={String(floor)}>
                    {floorLabel(floor)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {mac ? (
            <Row
              label={gt("Let it sleep when it runs hot")}
              checked={prefs.pauseWhenHot}
              onChange={(pauseWhenHot) => onChange({ pauseWhenHot })}
            />
          ) : null}

          {hasLid ? (
            <>
              <Heading>{gt("Lid closed")}</Heading>
              {status.lid.ready ? (
                <>
                  <Row
                    label={gt("Keep working with the lid closed")}
                    description={
                      mac
                        ? gt("The screen turns off. Your computer keeps running.")
                        : gt(
                            "Changes what closing the lid does while needed, then puts your setting back.",
                          )
                    }
                    checked={prefs.lidClosed}
                    onChange={(lidClosed) => onChange({ lidClosed })}
                  />
                  {mac && isElectron ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        onChange({ lidClosed: false });
                        void act({ type: "remove-lid" });
                      }}
                    >
                      {gt("Remove the permission")}
                    </Button>
                  ) : null}
                </>
              ) : (
                <div className="space-y-1.5 py-1">
                  <p className="text-xs text-muted-foreground">
                    {gt(
                      "macOS needs your password once, so Omnitrix can switch lid sleep on and off. It can do nothing else with it.",
                    )}
                  </p>
                  {isElectron ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act({ type: "set-up-lid" }).then((done) => {
                          if (done) onChange({ lidClosed: true });
                        })
                      }
                    >
                      {gt("Set up")}
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {gt("Set this up from the desktop app on that Mac.")}
                    </p>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

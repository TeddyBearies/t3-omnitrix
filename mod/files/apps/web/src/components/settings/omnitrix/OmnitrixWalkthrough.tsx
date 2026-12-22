import { Link } from "@tanstack/react-router";
import {
  CheckIcon,
  Disc3Icon,
  KeyboardIcon,
  LayoutGridIcon,
  LockIcon,
  PanelTopIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Switch } from "../../ui/switch";
import {
  DIAL_HOTKEY_CHOICES,
  DRAWER_HOTKEY_CHOICES,
  initialWalkthroughPicks,
  QUICK_CHAT_HOTKEY_CHOICES,
  walkthroughPatch,
  type OmnitrixChoice,
  type OmnitrixWalkthroughPicks,
} from "./omnitrixFeatures";
import {
  closeOmnitrixWalkthrough,
  markOmnitrixWalkthroughSeen,
  openOmnitrixWalkthrough,
  readOmnitrixWalkthrough,
  shouldAutoOpenWalkthrough,
  useOmnitrixWalkthroughOpen,
} from "./omnitrixWalkthroughStore";
import { useOmnitrixSettings, type OmnitrixSettingsController } from "./useOmnitrixSettings";

export const WALKTHROUGH_STEPS = ["Welcome", "Surfaces", "Features", "Hotkeys", "Try it"] as const;

/**
 * Mounted once in the app shell. Opens itself the first time the desktop app runs, and whenever
 * Settings → Omnitrix → "Take the tour again" asks for it.
 */
export function OmnitrixWalkthroughHost() {
  const open = useOmnitrixWalkthroughOpen();
  useEffect(() => {
    const hasBridge = typeof window !== "undefined" && Boolean(window.desktopBridge?.omnitrix);
    if (shouldAutoOpenWalkthrough(readOmnitrixWalkthrough(), hasBridge)) {
      openOmnitrixWalkthrough();
    }
  }, []);
  if (!open) return null;
  return <OmnitrixWalkthroughDialog />;
}

function OmnitrixWalkthroughDialog() {
  const controller = useOmnitrixSettings();
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          markOmnitrixWalkthroughSeen("skipped");
          closeOmnitrixWalkthrough();
        }
      }}
    >
      <DialogPopup className="max-w-xl" showCloseButton={false}>
        <OmnitrixWalkthrough controller={controller} />
      </DialogPopup>
    </Dialog>
  );
}

export function OmnitrixWalkthrough({
  controller,
  onDone,
}: {
  readonly controller: OmnitrixSettingsController;
  readonly onDone?: () => void;
}) {
  const { state, context } = controller;
  const [step, setStep] = useState(0);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [picks, setPicks] = useState<OmnitrixWalkthroughPicks>(() =>
    initialWalkthroughPicks(state, context),
  );
  const [touchedNotch, setTouchedNotch] = useState(false);
  useEffect(() => {
    if (context.notchDetected === false && !state.notch.pillOnNonNotch && !touchedNotch) {
      setPicks((current) => ({ ...current, notch: false, quickChat: false }));
    }
  }, [context.notchDetected, state.notch.pillOnNonNotch, touchedNotch]);

  const set = <K extends keyof OmnitrixWalkthroughPicks>(
    key: K,
    value: OmnitrixWalkthroughPicks[K],
  ) => {
    if (key === "notch") setTouchedNotch(true);
    setPicks((current) => ({ ...current, [key]: value }));
  };

  const finish = async (outcome: "finished" | "skipped") => {
    markOmnitrixWalkthroughSeen(outcome);
    closeOmnitrixWalkthrough();
    onDone?.();
  };

  const saveSetup = async () => {
    setSaveError("");
    try {
      const patch = walkthroughPatch(picks);
      const showPill = picks.notch && context.notchDetected === false;
      const confirmed = await controller.apply(
        { ...patch, notch: { ...patch.notch, ...(showPill ? { pillOnNonNotch: true } : {}) } },
        { requireConnection: true },
      );
      if (!confirmed) {
        setSaveError(
          "Couldn’t save your setup. Reconnect to T3 and try again. Your choices are still here.",
        );
        return;
      }
      setSaved(true);
      setStep(WALKTHROUGH_STEPS.length - 1);
    } catch {
      setSaveError("Couldn’t save your setup. Try again.");
    }
  };

  const last = step === WALKTHROUGH_STEPS.length - 1;

  return (
    <>
      <DialogHeader>
        <StepDots step={step} />
        <DialogTitle>{TITLES[step]}</DialogTitle>
        <DialogDescription>{DESCRIPTIONS[step]}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-2.5 pb-1">
          {step === 0 ? <WelcomeStep controller={controller} /> : null}
          {step === 1 ? (
            <SurfacesStep
              picks={picks}
              set={set}
              notchDetected={context.notchDetected}
              desktop={context.desktop}
            />
          ) : null}
          {step === 2 ? <FeaturesStep picks={picks} set={set} desktop={context.desktop} /> : null}
          {step === 3 ? <HotkeysStep picks={picks} set={set} desktop={context.desktop} /> : null}
          {step === 4 ? (
            <TrySetupStep picks={picks} saved={saved} onDone={() => void finish("finished")} />
          ) : null}
          {saveError ? (
            <p role="alert" className="text-xs text-destructive">
              {saveError}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter className="flex-row items-center justify-between sm:justify-between">
        {!saved ? (
          <Button variant="ghost" size="sm" onClick={() => void finish("skipped")}>
            Skip tour
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          {step > 0 && !saved ? (
            <Button variant="outline" size="sm" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          ) : null}
          {step === 0 ? (
            <Button
              variant="outline"
              size="sm"
              disabled={controller.saving}
              onClick={() => void saveSetup()}
            >
              {saveError ? "Retry recommended setup" : "Use recommended setup"}
            </Button>
          ) : null}
          {last ? (
            <Button
              size="sm"
              disabled={controller.saving}
              onClick={() => void (saved ? finish("finished") : saveSetup())}
            >
              <CheckIcon className="size-3.5" />
              {saved
                ? "Done"
                : controller.saving
                  ? "Saving…"
                  : saveError
                    ? "Retry save"
                    : "Save and try"}
            </Button>
          ) : (
            <Button size="sm" onClick={() => setStep(step + 1)}>
              Next
            </Button>
          )}
        </div>
      </DialogFooter>
    </>
  );
}

const TITLES = [
  "Welcome to T3 Omnitrix",
  "Pick your surfaces",
  "Pick features",
  "Hotkeys",
  "Try your setup",
] as const;

const DESCRIPTIONS = [
  "Omnitrix adds a watch and a notch that show what your agents are doing. This takes under a minute, and you can change everything later in Settings → Omnitrix.",
  "Where Omnitrix shows up. Both can be turned off at any time.",
  "Turn on what you want. Everything here can be switched off later.",
  "System-wide shortcuts are off unless you turn them on, so they never take keys other apps use.",
  "Try a surface or connect an optional tool.",
] as const;

function StepDots({ step }: { readonly step: number }) {
  return (
    <ol aria-label="Tour progress" className="mb-1 flex items-center gap-1.5">
      {WALKTHROUGH_STEPS.map((label, index) => (
        <li
          key={label}
          aria-current={index === step ? "step" : undefined}
          title={label}
          className={cn(
            "h-1 rounded-full transition-all",
            index === step
              ? "w-6 bg-emerald-500"
              : index < step
                ? "w-3 bg-emerald-500/50"
                : "w-3 bg-muted",
          )}
        >
          <span className="sr-only">
            Step {index + 1} of {WALKTHROUGH_STEPS.length}: {label}
          </span>
        </li>
      ))}
    </ol>
  );
}

function CheckRow({
  ok,
  label,
  detail,
}: {
  readonly ok: boolean | null;
  readonly label: string;
  readonly detail: string;
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-border/70 px-3 py-2">
      <span
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full",
          ok ? "bg-emerald-500/15 text-emerald-500" : "bg-muted text-muted-foreground",
        )}
      >
        {ok ? (
          <CheckIcon className="size-3" />
        ) : (
          <span className="size-1.5 rounded-full bg-current" />
        )}
      </span>
      <div className="min-w-0">
        <div className="text-xs font-medium text-foreground">{label}</div>
        <div className="text-[11px] text-muted-foreground">{detail}</div>
      </div>
    </div>
  );
}

function WelcomeStep({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const { context, environmentId } = controller;
  return (
    <>
      <CheckRow
        ok={context.desktop}
        label={context.desktop ? "Desktop app" : "Running in a browser"}
        detail={
          context.desktop
            ? "The watch, notch and shortcuts are available."
            : "The notch and shortcuts need the desktop app."
        }
      />
      <CheckRow
        ok={environmentId !== null}
        label={environmentId ? "Connected to T3" : "Not connected yet"}
        detail={
          environmentId
            ? "Your threads will show on the watch and the notch."
            : "Connect to a T3 server to see threads."
        }
      />
      <CheckRow
        ok={context.notchDetected}
        label={
          context.notchDetected === null
            ? "Checking for a notch..."
            : context.notchDetected
              ? "Notch detected"
              : "No notch on this Mac"
        }
        detail={
          context.notchDetected === false
            ? "The notch starts off. You can still use it as a slim pill at the top of the screen."
            : "The notch drawer drops out of the camera housing."
        }
      />
    </>
  );
}

type SetPick = <K extends keyof OmnitrixWalkthroughPicks>(
  key: K,
  value: OmnitrixWalkthroughPicks[K],
) => void;

function PickRow({
  icon,
  title,
  description,
  checked,
  onChange,
  disabled,
  note,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
  readonly disabled?: boolean;
  readonly note?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border px-3 py-2.5",
        checked ? "border-emerald-500/35 bg-emerald-500/5" : "border-border/80",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-muted-foreground">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground">{title}</div>
          <div className="text-xs text-muted-foreground">{description}</div>
        </div>
        <Switch
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onChange(Boolean(value))}
          aria-label={title}
        />
      </div>
      {note ? <div className="mt-1.5 ps-7 text-[11px] text-muted-foreground">{note}</div> : null}
    </div>
  );
}

function SurfacesStep({
  picks,
  set,
  notchDetected,
  desktop,
}: {
  readonly picks: OmnitrixWalkthroughPicks;
  readonly set: SetPick;
  readonly notchDetected: boolean | null;
  readonly desktop: boolean;
}) {
  return (
    <>
      <PickRow
        icon={<Disc3Icon className="size-4" />}
        title="Watch"
        description="A floating watch. Its ring turns green while agents run, amber for approvals and violet for questions. Click it for a wheel of quick actions."
        checked={picks.watch}
        onChange={(value) => set("watch", value)}
      />
      <PickRow
        icon={<PanelTopIcon className="size-4" />}
        title="Notch"
        description="A drawer at the top of the screen with your threads, approvals and usage. It peeks when an agent needs you or finishes."
        checked={picks.notch}
        disabled={!desktop}
        onChange={(value) => set("notch", value)}
        note={
          !desktop
            ? "Needs the desktop app."
            : notchDetected === false
              ? "Turn this on to use a pill at the top of your screen."
              : null
        }
      />
    </>
  );
}

function FeaturesStep({
  picks,
  set,
  desktop,
}: {
  readonly picks: OmnitrixWalkthroughPicks;
  readonly set: SetPick;
  readonly desktop: boolean;
}) {
  return (
    <>
      <PickRow
        icon={<LayoutGridIcon className="size-4" />}
        title="Quick Chat in the notch"
        description="Read and reply to a thread without leaving the app you're in."
        checked={picks.notch && picks.quickChat}
        disabled={!picks.notch}
        onChange={(value) => set("quickChat", value)}
        note={picks.notch ? null : "Needs the notch."}
      />
      <PickRow
        icon={<LockIcon className="size-4" />}
        title="Clipboard history"
        description="Also collect items you copy. Drop a file, image, or text onto a surface to save it to Clips without enabling clipboard monitoring."
        checked={picks.clipboard}
        disabled={!desktop || (!picks.notch && !picks.watch)}
        onChange={(value) => set("clipboard", value)}
        note="Off by default. Kept in memory only, never saved to disk, gone when the app quits."
      />
      <PickRow
        icon={<LayoutGridIcon className="size-4" />}
        title="Pooled usage"
        description="One view of quotas across several accounts of the same provider."
        checked={picks.pooledUsage}
        onChange={(value) => set("pooledUsage", value)}
      />
    </>
  );
}

function HotkeyChoices({
  label,
  choices,
  value,
  onChange,
  disabled,
}: {
  readonly label: string;
  readonly choices: ReadonlyArray<OmnitrixChoice>;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-foreground">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {choices.map((choice) => (
          <button
            key={choice.value || "off"}
            type="button"
            role="radio"
            aria-checked={choice.value === value}
            disabled={disabled}
            title={choice.hint}
            onClick={() => onChange(choice.value)}
            className={cn(
              "rounded-lg border px-2.5 py-1 text-xs disabled:opacity-50",
              choice.value ? "font-mono" : "",
              choice.value === value
                ? "border-emerald-500/50 bg-emerald-500/12 font-semibold text-emerald-600 dark:text-emerald-400"
                : "border-border/80 text-muted-foreground hover:bg-accent/50",
            )}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function HotkeysStep({
  picks,
  set,
  desktop,
}: {
  readonly picks: OmnitrixWalkthroughPicks;
  readonly set: SetPick;
  readonly desktop: boolean;
}) {
  return (
    <>
      <PickRow
        icon={<KeyboardIcon className="size-4" />}
        title="Use system-wide shortcuts"
        description="If a shortcut is already taken by another app, Settings → Omnitrix → Hotkeys says so and you can pick another."
        checked={picks.hotkeys}
        disabled={!desktop}
        onChange={(value) => set("hotkeys", value)}
        note={desktop ? null : "Needs the desktop app."}
      />
      {picks.hotkeys ? (
        <div className="space-y-3 rounded-xl border border-border/80 p-3">
          {picks.notch && picks.quickChat ? (
            <HotkeyChoices
              label="Open Quick Chat"
              choices={QUICK_CHAT_HOTKEY_CHOICES}
              value={picks.quickChatHotkey}
              onChange={(value) => set("quickChatHotkey", value)}
              disabled={false}
            />
          ) : null}
          {picks.watch ? (
            <HotkeyChoices
              label="Summon the watch"
              choices={DIAL_HOTKEY_CHOICES}
              value={picks.dialHotkey}
              onChange={(value) => set("dialHotkey", value)}
              disabled={false}
            />
          ) : null}
          {picks.notch ? (
            <HotkeyChoices
              label="Open the notch drawer"
              choices={DRAWER_HOTKEY_CHOICES}
              value={picks.drawerHotkey}
              onChange={(value) => set("drawerHotkey", value)}
              disabled={false}
            />
          ) : null}
          {!picks.watch && !picks.notch ? (
            <p className="text-[11px] text-muted-foreground">
              Turn on the watch or the notch to pick shortcuts.
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">
            ⌥ Space is also Raycast's and Alfred's default.
          </p>
        </div>
      ) : null}
    </>
  );
}

function TrySetupStep({
  picks,
  saved,
  onDone,
}: {
  readonly picks: OmnitrixWalkthroughPicks;
  readonly saved: boolean;
  readonly onDone: () => void;
}) {
  const [feedback, setFeedback] = useState("");
  const bridge = window.desktopBridge?.omnitrix;
  const showSurface = async (surface: "watch" | "notch") => {
    try {
      if (surface === "watch") {
        if (!(await bridge?.summonDial?.(true))) {
          setFeedback(
            "The watch is still starting. Try again, or use Show the watch in Settings → Omnitrix.",
          );
          return;
        }
        setFeedback(
          "Look for the watch near your pointer. Click it to see what your agents are doing.",
        );
      } else {
        await bridge?.previewNotchPeek();
        setFeedback(
          "Look at the top of your screen. Click the notch or pill to open your threads and Clips.",
        );
      }
    } catch {
      setFeedback("Couldn’t show the surface. You can try it again from Settings → Omnitrix.");
    }
  };
  return (
    <div className="space-y-3">
      {saved ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <p className="text-sm font-medium">Setup saved</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {picks.watch && bridge?.summonDial ? (
              <Button size="sm" onClick={() => void showSurface("watch")}>
                Show the watch
              </Button>
            ) : null}
            {picks.notch && bridge ? (
              <Button size="sm" variant="outline" onClick={() => void showSurface("notch")}>
                Preview the notch
              </Button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-muted-foreground" role="status">
            {feedback ||
              "To try Clips, drag a file onto the watch or notch. It stays available until you quit Omnitrix."}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Save your choices to try the watch and notch. You can change them later in Settings.
        </p>
      )}
      <div className="space-y-2">
        <CheckRow
          ok={null}
          label="Brainstorm (MagicPath)"
          detail="Live visual ideation canvas side-by-side with chat, plus one-click MagicPath MCP for all coding agents."
        />
        <CheckRow
          ok={null}
          label="Open Design"
          detail="Make visual prototypes and preview them in T3. Setup checks whether the engine is already available."
        />
        <CheckRow
          ok={null}
          label="Raycast and Jetray"
          detail="Raycast is a keyboard launcher. Jetray is the optional extension for checking or replying to T3 threads from it."
        />
        {saved ? (
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/settings/omnitrix" hash="omnitrix-connections" onClick={onDone} />}
          >
            Open connection setup
          </Button>
        ) : null}
      </div>
    </div>
  );
}

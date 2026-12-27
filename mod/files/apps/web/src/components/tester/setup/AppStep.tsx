import type {
  EnvironmentId,
  TesterAuthProfile,
  TesterSetup,
  TesterTargetDescriptor,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  ChevronDownIcon,
  GlobeIcon,
  LinkIcon,
  type LucideIcon,
  RefreshCwIcon,
  SmartphoneIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import type { TesterAnswer, TesterSetupPatch } from "~/testerPreferencesStore";
import { CardChoices, ChoiceCard, Field, Group, NextUp, Segments } from "../parts";
import { PhoneChecklist } from "./PhoneChecklist";
import {
  type NextField,
  hasAddress,
  isDevice,
  outsideSite,
  parseAddress,
  targetPatch,
} from "./setupFlow.logic";

const OWN_ADDRESS = "own-address";
const PHONE_APP = "phone-app";
const MAX_UNRELATED = 2;
const SIGNED_OUT = "signed-out";

function targetIcon(target: TesterTargetDescriptor): LucideIcon {
  if (isDevice(target.kind)) return SmartphoneIcon;
  return target.kind === "web" || target.kind === "mobile-web" ? GlobeIcon : AppWindowIcon;
}

export function AppStep(props: {
  readonly environmentId: EnvironmentId;
  readonly setup: TesterSetup;
  readonly targets: ReadonlyArray<TesterTargetDescriptor>;
  readonly signIns: ReadonlyArray<TesterAuthProfile>;
  readonly busy: boolean;
  /** The first look for running apps hasn't come back yet. */
  readonly searching: boolean;
  /** Which control needs the person now. */
  readonly next: NextField | null;
  /** What this question still needs, or null. */
  readonly problem: string | null;
  readonly onAnswer: (patch: TesterSetupPatch, chosen: ReadonlyArray<TesterAnswer>) => void;
  readonly onLookAgain: () => Promise<void>;
  readonly onAskAgentToStartApp: (() => void) | null;
  readonly onOpenDevices: () => void;
  readonly onSignIn: () => void;
}) {
  const gt = useGT();
  const { setup, problem, onAnswer } = props;
  // A desktop app's window card replaces a Tauri card that has nothing to open.
  const hasWindow = props.targets.some((target) => target.kind === "desktop");
  const targets = hasWindow
    ? props.targets.filter((target) => target.kind !== "tauri" || target.available)
    : props.targets;
  const listed = targets.find((target) => target.id === setup.targetId && target.available);
  // A running phone has its own card. Without one, "Phone app" leads to what is still missing.
  const runningPhone = targets.some((target) => isDevice(target.kind) && target.available);
  const selected =
    listed?.id ??
    (hasAddress(setup.surfaceKind)
      ? OWN_ADDRESS
      : isDevice(setup.surfaceKind) && !runningPhone
        ? PHONE_APP
        : null);
  const gettingPhone = selected === PHONE_APP;
  const site = outsideSite(setup);
  // Apps with no tie to this project are mostly other people's servers, so they start folded.
  const isUnrelated = (target: TesterTargetDescriptor) =>
    target.source === "configured" && target.id !== selected;
  const unrelated = targets.filter(isUnrelated);
  const [showAll, setShowAll] = useState(false);
  const canFold = unrelated.length > MAX_UNRELATED;
  const folded = canFold && !showAll;
  const shown = folded ? targets.filter((target) => !isUnrelated(target)) : targets;

  const [looking, setLooking] = useState(false);
  const lookAgain = async () => {
    setLooking(true);
    await props.onLookAgain();
    setLooking(false);
  };

  const addressInput = useRef<HTMLInputElement | null>(null);
  const focusAddress = useRef(false);
  const hasUrl = setup.url.trim() !== "";
  const invalidAddress = hasUrl && parseAddress(setup.url) === null;
  const needsAddress = selected === OWN_ADDRESS && (!hasUrl || invalidAddress);

  const nothingRunning =
    !hasUrl && !targets.some((target) => target.available && !isUnrelated(target));

  // This project builds a desktop app. Its window needs Desktop control, which starts off.
  const desktopApp = targets.find((target) => target.kind === "desktop");
  const desktopLocked = desktopApp !== undefined && !desktopApp.available;
  const navigate = useNavigate();
  const openDesktopControl = () =>
    void navigate({ to: "/settings/omnitrix", hash: "omnitrix-feature-desktopControl" });

  const choose = (id: string) => {
    if (id === PHONE_APP) {
      // Which platform it is follows whichever phone starts.
      onAnswer(
        {
          surfaceKind: "android",
          url: "",
          targetId: undefined,
          deviceId: undefined,
          deviceHostId: undefined,
        },
        ["app"],
      );
      return;
    }
    const target = targets.find((candidate) => candidate.id === id);
    if (target) {
      onAnswer(targetPatch(target), ["app"]);
      return;
    }
    onAnswer(
      {
        surfaceKind: "web",
        targetId: undefined,
        deviceId: undefined,
        deviceHostId: undefined,
        ...(hasAddress(setup.surfaceKind) ? {} : { url: "" }),
      },
      ["app"],
    );
  };

  return (
    <div className="space-y-5">
      {props.searching ? (
        <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
          <Spinner size="md" />
          {gt("Looking for your app. You can already answer the rest.")}
        </p>
      ) : nothingRunning && desktopLocked ? (
        <Alert>
          <AppWindowIcon />
          <AlertDescription>
            {gt("To test the app's own window, turn on Desktop control, then choose Look again.")}
          </AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" onClick={openDesktopControl}>
              {gt("Turn on")}
            </Button>
          </AlertAction>
        </Alert>
      ) : nothingRunning && !isDevice(setup.surfaceKind) ? (
        // In a narrow panel the button gets its own line, so the text keeps its width.
        <Alert
          className={
            props.onAskAgentToStartApp
              ? "@max-md/tester:*:flex-wrap @max-md/tester:*:*:last:w-full"
              : undefined
          }
        >
          <AppWindowIcon />
          <AlertDescription>
            {props.onAskAgentToStartApp
              ? gt(
                  "This project's app isn't running yet. Your coding agent can start it: send the message, then choose Look again.",
                )
              : gt("This project's app isn't running yet. Start it, then choose Look again.")}
          </AlertDescription>
          {props.onAskAgentToStartApp ? (
            <AlertAction className="@max-md/tester:ms-6">
              <Button size="xs" variant="outline" onClick={props.onAskAgentToStartApp}>
                {gt("Write the message")}
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      ) : null}
      <NextUp active={props.next === "app" && !gettingPhone}>
        <CardChoices label={gt("App")} value={selected} onChange={choose}>
          {shown.map((target) => (
            <ChoiceCard
              key={target.id}
              value={target.id}
              title={target.label}
              detail={target.available ? target.detail : (target.setupHint ?? target.detail)}
              icon={targetIcon(target)}
              disabled={!target.available}
              {...(target.available
                ? {}
                : {
                    status: {
                      tone: "attention" as const,
                      text: target.kind === "desktop" ? gt("Off") : gt("Not running"),
                    },
                  })}
            />
          ))}
          <ChoiceCard
            value={OWN_ADDRESS}
            title={gt("Another address")}
            detail={gt("Any website, or an app on this computer")}
            icon={LinkIcon}
            onPress={() => {
              // The field only exists once this card is chosen.
              focusAddress.current = addressInput.current === null;
              addressInput.current?.focus();
            }}
          />
          {runningPhone ? null : (
            <ChoiceCard
              value={PHONE_APP}
              title={gt("Phone app")}
              detail={gt("An iPhone or Android app, on a simulator or emulator")}
              icon={SmartphoneIcon}
              badge={gt("Early")}
            />
          )}
        </CardChoices>
      </NextUp>

      {gettingPhone ? (
        <NextUp active={props.next === "app"}>
          <PhoneChecklist
            environmentId={props.environmentId}
            onOpenDevices={props.onOpenDevices}
            onLookAgain={props.onLookAgain}
          />
        </NextUp>
      ) : null}

      {selected === OWN_ADDRESS ? (
        <NextUp active={props.next === "address" && !props.searching}>
          <Field
            label={gt("Address")}
            help={
              needsAddress && problem
                ? problem
                : gt("Any page works, like localhost:3000/checkout.")
            }
            invalid={invalidAddress}
          >
            {({ id, describedBy }) => (
              <Input
                ref={(element: HTMLInputElement | null) => {
                  addressInput.current = element;
                  if (!element || !focusAddress.current) return;
                  focusAddress.current = false;
                  element.focus();
                }}
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalidAddress || undefined}
                value={setup.url}
                inputMode="url"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                placeholder="localhost:3000"
                onChange={(event) =>
                  onAnswer({ surfaceKind: "web", targetId: undefined, url: event.target.value }, [
                    "app",
                  ])
                }
              />
            )}
          </Field>
        </NextUp>
      ) : null}

      {isDevice(setup.surfaceKind) ? (
        <>
          <NextUp active={props.next === "phoneApp"}>
            <Field
              label={gt("App on this phone")}
              help={gt("Its bundle or package name, like com.example.shop.")}
            >
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  value={setup.appId ?? ""}
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="com.example.shop"
                  onChange={(event) => onAnswer({ appId: event.target.value }, ["app"])}
                />
              )}
            </Field>
          </NextUp>
          <Field
            label={gt("Build and install command (optional)")}
            help={gt("Runs before every test, so a re-test checks your fix and not the old app.")}
          >
            {({ id, describedBy }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  value={setup.buildCommand ?? ""}
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => onAnswer({ buildCommand: event.target.value }, [])}
                />
                {listed?.suggestedBuildCommand && !setup.buildCommand ? (
                  <Button
                    size="xs"
                    variant="outline"
                    className="self-start"
                    onClick={() => onAnswer({ buildCommand: listed.suggestedBuildCommand }, [])}
                  >
                    {gt("Use {command}", { command: listed.suggestedBuildCommand })}
                  </Button>
                ) : null}
              </>
            )}
          </Field>
        </>
      ) : null}

      {site ? (
        <NextUp active={props.next === "site"}>
          <Group
            title={gt("{site} isn't on this computer", { site: new URL(site).host })}
            help={gt("Only test sites you're allowed to. Buttons there may do real things.")}
          >
            <CardChoices
              label={gt("What Juryrigg may do on this site")}
              value={
                setup.observationOnly ? "look" : setup.allowedOrigins.includes(site) ? "use" : null
              }
              onChange={(value) =>
                onAnswer(
                  value === "look"
                    ? { observationOnly: true }
                    : {
                        observationOnly: false,
                        allowedOrigins: [...new Set([...setup.allowedOrigins, site])],
                      },
                  [],
                )
              }
            >
              <ChoiceCard
                value="look"
                title={gt("Look only")}
                detail={gt("No clicks or typing. It checks what's already on screen")}
              />
              <ChoiceCard
                value="use"
                title={gt("Use the site normally")}
                detail={gt("It can click, type and submit")}
              />
            </CardChoices>
            {problem ? (
              <p role="status" className="text-muted-foreground text-xs">
                {problem}
              </p>
            ) : null}
          </Group>
        </NextUp>
      ) : null}

      {problem && !needsAddress && !site && !gettingPhone ? (
        <p role="status" className="text-muted-foreground text-sm">
          {problem}
        </p>
      ) : null}

      <div className="-ms-2.5 flex flex-wrap">
        {canFold ? (
          <Button
            size="sm"
            variant="ghost-muted"
            aria-expanded={showAll}
            onClick={() => setShowAll(!showAll)}
          >
            <ChevronDownIcon
              className={cn(
                "transition-transform duration-150 motion-reduce:transition-none",
                showAll && "rotate-180",
              )}
            />
            {gt("{count} other apps", { count: unrelated.length })}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost-muted" disabled={looking} onClick={() => void lookAgain()}>
          {looking ? <Spinner /> : <RefreshCwIcon />}
          {gt("Look again")}
        </Button>
        {desktopLocked && !nothingRunning ? (
          <Button size="sm" variant="ghost-muted" onClick={openDesktopControl}>
            <AppWindowIcon />
            {gt("Turn on Desktop control")}
          </Button>
        ) : null}
        {/* A desktop app's project has no use for a phone simulator. */}
        {gettingPhone || desktopApp ? null : (
          <Button size="sm" variant="ghost-muted" onClick={props.onOpenDevices}>
            <SmartphoneIcon />
            {gt("Start a phone simulator")}
          </Button>
        )}
      </div>

      {hasAddress(setup.surfaceKind) ? (
        <>
          <Group inline title={gt("Screen size")}>
            <Segments
              label={gt("Screen size")}
              value={setup.viewport}
              onChange={(viewport) => onAnswer({ viewport }, ["screen"])}
              options={[
                { value: "desktop", label: gt("Desktop") },
                { value: "mobile-web", label: gt("Phone") },
                { value: "both", label: gt("Both") },
              ]}
            />
          </Group>
          <Group
            inline
            title={gt("Sign-in")}
            help={
              hasUrl
                ? gt("For pages behind a login. You sign in once, and no AI sees your password.")
                : gt("For pages behind a login. Choose an app first, then sign in to it here.")
            }
          >
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {props.signIns.length > 0 ? (
                <Select
                  value={setup.authProfileId ?? SIGNED_OUT}
                  onValueChange={(value) =>
                    onAnswer(
                      {
                        authProfileId:
                          value === SIGNED_OUT || value === null ? null : String(value),
                      },
                      [],
                    )
                  }
                >
                  <SelectTrigger size="sm" className="w-auto" aria-label={gt("Sign-in")}>
                    <SelectValue>
                      {(value: string) =>
                        props.signIns.find((profile) => profile.id === value)?.name ??
                        gt("Start signed out")
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={SIGNED_OUT}>{gt("Start signed out")}</SelectItem>
                    {props.signIns.map((profile) => (
                      <SelectItem key={profile.id} value={profile.id}>
                        {profile.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={props.busy || !hasUrl || invalidAddress}
                onClick={props.onSignIn}
              >
                {props.signIns.length > 0 ? gt("Add a sign-in") : gt("Sign in now")}
              </Button>
            </div>
          </Group>
        </>
      ) : null}
    </div>
  );
}

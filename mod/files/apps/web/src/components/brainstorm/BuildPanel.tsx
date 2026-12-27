import type {
  BrainstormBuildColours,
  BrainstormScreens,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { HammerIcon, PackageIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Spinner } from "~/components/ui/spinner";
import { useStableCallback } from "~/hooks/useStableCallback";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import type { SavedScreens } from "./handoff";

export type BuildKind = "build" | "handoff";

type Step =
  | { readonly at: "listing" }
  | { readonly at: "picking" }
  | { readonly at: "saving" }
  /** Saved; the app lacks the designs' colours, so the user says what to do. */
  | { readonly at: "colours"; readonly saved: SavedScreens }
  | { readonly at: "sending"; readonly saved: SavedScreens | null };

/**
 * Build it and Hand off: the user picks the screens, Omnitrix saves their exact files itself,
 * and only then is the chat asked. Nothing is started until every picked screen is saved.
 */
export function BuildPanel({
  environmentId,
  projectId,
  projectTitle,
  projectRoot,
  threadId,
  buildThreadId,
  folder,
  kind,
  connected,
  callsLeft,
  mapCalls,
  onConnect,
  onSend,
  onAsk,
  onSent,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly projectRoot: string;
  /** The board's chat, if it has one, whose own screens start ticked. */
  readonly threadId: ThreadId | null;
  /** The chat that will build. */
  readonly buildThreadId: ThreadId;
  readonly folder: string;
  readonly kind: BuildKind;
  readonly connected: boolean;
  /** MagicPath calls left, when the account's plan counts them and that is known. */
  readonly callsLeft: number | null;
  /** What updating the map on the way will cost on a free plan. */
  readonly mapCalls: number | null;
  readonly onConnect: () => void;
  /** Sends the request to the chat. `null` means no screens were saved for it. */
  readonly onSend: (saved: SavedScreens | null) => Promise<boolean>;
  /** Brings the panel forward, for a question that arrived while another was in front. */
  readonly onAsk: () => void;
  readonly onSent: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const listScreens = useAtomCommand(serverEnvironment.brainstormListScreens, {
    reportFailure: false,
  });
  const saveBuild = useAtomCommand(serverEnvironment.brainstormSaveBuild, {
    reportFailure: false,
  });
  const setBuildColours = useAtomCommand(serverEnvironment.brainstormSetBuildColours, {
    reportFailure: false,
  });
  const [step, setStep] = useState<Step>({ at: "listing" });
  const [screens, setScreens] = useState<BrainstormScreens["screens"]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [colours, setColours] = useState<BrainstormBuildColours | null>(null);
  const [error, setError] = useState<string | null>(null);

  const failed = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? cause.message : gt("Something went wrong."));
  };

  const list = useStableCallback(async () => {
    setError(null);
    setStep({ at: "listing" });
    const result = await listScreens({ environmentId, input: { projectId, threadId } });
    setStep({ at: "picking" });
    if (result._tag !== "Success") {
      if (!isAtomCommandInterrupted(result)) failed(result);
      return;
    }
    const found = result.value.screens;
    setScreens(found);
    const mine = found.filter((screen) => screen.mine);
    setTicked(new Set((mine.length > 0 ? mine : found).map((screen) => screen.componentId)));
  });

  // Listing spends a call, so it happens once however often this is drawn.
  const listed = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks MagicPath once, when the panel opens
  useEffect(() => {
    if (!connected || listed.current) return;
    listed.current = true;
    void list();
  }, [connected, list]);

  const chosen = screens.filter((screen) => ticked.has(screen.componentId));
  const root = `${projectRoot.replace(/\/+$/, "")}/.omnitrix/brainstorm/builds/${folder.slice(folder.indexOf("/") + 1)}`;

  const send = async (saved: SavedScreens | null) => {
    setStep({ at: "sending", saved });
    const sent = await onSend(saved);
    if (sent) onSent();
    else setStep(saved === null ? { at: "picking" } : { at: "colours", saved });
  };

  const save = async () => {
    setError(null);
    setStep({ at: "saving" });
    const picked = chosen.map(({ componentId, name }) => ({ componentId, name }));
    const result = await saveBuild({
      environmentId,
      input: { projectId, threadId: buildThreadId, folder, screens: picked },
    });
    if (result._tag !== "Success") {
      setStep({ at: "picking" });
      if (!isAtomCommandInterrupted(result)) failed(result);
      return;
    }
    const saved: SavedScreens = { root, screens: picked, colours: null };
    if (result.value.newColours) {
      setStep({ at: "colours", saved });
      onAsk();
    } else await send(saved);
  };

  const sendWithColours = async (saved: SavedScreens) => {
    if (colours === null) return;
    setError(null);
    const result = await setBuildColours({
      environmentId,
      input: { projectId, folder, colours },
    });
    if (result._tag !== "Success") {
      if (!isAtomCommandInterrupted(result)) failed(result);
      return;
    }
    await send({ ...saved, colours });
  };

  /** Goes on without a saved list, and drops any older one so it is not checked against. */
  const sendWithout = async () => {
    setError(null);
    await saveBuild({
      environmentId,
      input: { projectId, threadId: buildThreadId, folder, screens: [] },
    });
    await send(null);
  };

  const Icon = kind === "build" ? HammerIcon : PackageIcon;
  const goLabel = kind === "build" ? gt("Build") : gt("Hand off");
  const without = (
    <Button size="xs" variant="ghost" onClick={() => void sendWithout()}>
      {kind === "build" ? <T>Build without saving</T> : <T>Hand off without saving</T>}
    </Button>
  );
  const toggle = (componentId: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(componentId);
    else next.delete(componentId);
    setTicked(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {kind === "build" ? <T>Build it</T> : <T>Hand off</T>}
        </h2>
        <Button size="icon-xs" variant="ghost" aria-label={gt("Close")} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      <div
        ref={keepClearOfWatch}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto scrollbar-gutter-both p-3 pb-16 text-xs"
      >
        {kind === "build" ? (
          <p className="text-muted-foreground">
            {gt("The AI will change files in {project}.", { project: projectTitle })}
          </p>
        ) : null}

        {error !== null ? (
          <p role="alert" className="rounded-md border border-warning/50 p-2">
            {error}
          </p>
        ) : null}

        {!connected ? (
          <>
            <p>
              <T>
                Connect this project to MagicPath so Omnitrix can save your screens and check the
                build against them.
              </T>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="xs" onClick={onConnect}>
                <T>Connect</T>
              </Button>
              {without}
            </div>
          </>
        ) : step.at === "listing" || step.at === "saving" || step.at === "sending" ? (
          <p role="status" className="flex items-center gap-2">
            <Spinner className="size-3" />
            {step.at === "listing" ? (
              <T>Reading your screens from MagicPath…</T>
            ) : step.at === "saving" ? (
              <T>Saving your designs, exactly as made…</T>
            ) : (
              <T>Asking your AI…</T>
            )}
          </p>
        ) : step.at === "colours" ? (
          <>
            <p id="brainstorm-colours">
              <T>Your screens use colours or fonts the app does not have. What should happen?</T>
            </p>
            <RadioGroup
              aria-labelledby="brainstorm-colours"
              value={colours ?? ""}
              onValueChange={(value) => setColours(value as BrainstormBuildColours)}
            >
              {(
                [
                  ["design", gt("Keep the design's, on these screens only")],
                  ["app-wide", gt("Change the whole app to them")],
                  ["app", gt("Use the app's instead")],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <Radio value={value} />
                  {label}
                </label>
              ))}
            </RadioGroup>
            <Button
              size="xs"
              disabled={colours === null}
              onClick={() => void sendWithColours(step.saved)}
            >
              <Icon />
              {goLabel}
            </Button>
          </>
        ) : screens.length === 0 ? (
          <>
            {error === null ? (
              <p>
                <T>There are no screens on MagicPath yet.</T>
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button size="xs" variant="outline" onClick={() => void list()}>
                <T>Try again</T>
              </Button>
              {without}
            </div>
          </>
        ) : (
          <>
            <p className="font-medium">
              <T>Which screens?</T>
            </p>
            <ul className="space-y-1.5">
              {screens.map((screen) => (
                <li key={screen.componentId}>
                  <label className="flex min-w-0 items-center gap-2">
                    <Checkbox
                      checked={ticked.has(screen.componentId)}
                      onCheckedChange={(on) => toggle(screen.componentId, on === true)}
                    />
                    <span className="min-w-0 flex-1 truncate">{screen.name}</span>
                    {screen.mine ? (
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        <T>this chat's</T>
                      </span>
                    ) : null}
                  </label>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground">
              {gt(
                "{count, plural, one {This uses {count} MagicPath call.} other {This uses {count} MagicPath calls.}}",
                { count: chosen.length + (mapCalls ?? 0) },
              )}
              {callsLeft === null ? "" : ` ${gt("{count} left.", { count: callsLeft })}`}
            </p>
            {chosen.length > 50 ? (
              <p role="alert">
                <T>Pick 50 screens at most.</T>
              </p>
            ) : null}
            <Button
              size="xs"
              disabled={chosen.length === 0 || chosen.length > 50}
              onClick={() => void save()}
            >
              <Icon />
              {goLabel}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

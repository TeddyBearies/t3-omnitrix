import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  BrainstormConnectInput,
  BrainstormDesign,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { magicPathProjectId, magicPathProjectUrl } from "@t3tools/shared/brainstormBoard";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, PaletteIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { ensureLocalApi, readLocalApi } from "~/localApi";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import type { MagicPathState } from "./useMagicPath";

/**
 * Which MagicPath project this app is, and what the account's plan allows. Every button that
 * spends a call says so.
 */
export function BrainstormConnectPanel({
  environmentId,
  projectId,
  projectTitle,
  design,
  pageUrl,
  magic,
  busy,
  onShowOnPage,
  onAppLook,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly design: BrainstormDesign;
  /** The address of the MagicPath page on screen. */
  readonly pageUrl: string;
  readonly magic: {
    readonly state: MagicPathState;
    readonly busy: boolean;
    readonly signIn: () => Promise<void>;
  };
  /** The chat is busy, so nothing new can be asked of it yet. */
  readonly busy: boolean;
  readonly onShowOnPage: (url: string) => void;
  readonly onAppLook: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const connect = useAtomCommand(serverEnvironment.brainstormConnect, { reportFailure: false });
  const disconnect = useAtomCommand(serverEnvironment.brainstormDisconnect, {
    reportFailure: true,
  });
  const checkPlan = useAtomCommand(serverEnvironment.brainstormCheckPlan, {
    reportFailure: false,
  });
  const setMapAuto = useAtomCommand(serverEnvironment.brainstormSetMapAuto, {
    reportFailure: true,
  });
  const [working, setWorking] = useState<"open" | "create" | "link" | "plan" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState(projectTitle);
  const [link, setLink] = useState("");

  const connected = design.magicpath;
  const openId = magicPathProjectId(pageUrl);
  const signedIn = magic.state === "connected";
  const free = design.quota?.unlimited !== true;
  const locked = !signedIn || working !== null;

  // Connecting here takes the board to that project, unless it is already on it.
  const connectedId = connected?.projectId ?? null;
  const lastId = useRef(connectedId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the embedded page to the project just connected
  useEffect(() => {
    const before = lastId.current;
    lastId.current = connectedId;
    if (before === null && connectedId !== null && connectedId !== openId) {
      onShowOnPage(magicPathProjectUrl(connectedId));
    }
  }, [connectedId, openId, onShowOnPage]);

  const report = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const failure = squashAtomCommandFailure(result);
    setProblem(failure instanceof Error ? failure.message : gt("That did not work."));
  };

  const connectTo = async (
    from: "open" | "create" | "link",
    target: BrainstormConnectInput["target"],
  ) => {
    setWorking(from);
    setProblem(null);
    const result = await connect({ environmentId, input: { projectId, target } });
    setWorking(null);
    if (result._tag !== "Success") report(result);
  };

  const check = async () => {
    setWorking("plan");
    setProblem(null);
    const result = await checkPlan({ environmentId, input: { projectId } });
    setWorking(null);
    if (result._tag !== "Success") report(result);
  };

  const remove = async () => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt("Disconnect this project from MagicPath? Nothing is removed on MagicPath."),
    );
    if (confirmed) await disconnect({ environmentId, input: { projectId } });
  };

  const resets = design.quota?.resetsAt
    ? new Date(design.quota.resetsAt).toLocaleDateString(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
      })
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          <T>MagicPath</T>
        </h2>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Close the MagicPath panel")}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>

      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto scrollbar-gutter-both p-3 pb-16 text-xs"
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
      >
        {!signedIn ? (
          <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 p-2.5">
            <p>
              <T>Your AI needs its own sign-in before it can see your MagicPath projects.</T>
            </p>
            <Button size="xs" disabled={magic.busy} onClick={() => void magic.signIn()}>
              {magic.state === "pending" ? <T>Re-open sign-in</T> : <T>Let your AI draw</T>}
            </Button>
          </div>
        ) : null}

        {connected === null ? (
          <>
            <p className="text-muted-foreground">
              <T>
                One MagicPath project holds this app's designs, so every chat finds them in the same
                place.
              </T>
            </p>

            {openId !== null ? (
              <div className="space-y-1.5">
                <h3 className="font-medium">
                  <T>Use the project you have open</T>
                </h3>
                <Button
                  size="xs"
                  disabled={locked}
                  onClick={() => void connectTo("open", { type: "existing", link: openId })}
                >
                  {working === "open" ? <Spinner className="size-3" /> : null}
                  <T>Connect it</T>
                </Button>
              </div>
            ) : null}

            <form
              className="space-y-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!locked) void connectTo("create", { type: "create", name });
              }}
            >
              <h3 className="font-medium">
                <T>Make a new one</T>
              </h3>
              <div className="flex gap-1.5">
                <Input
                  size="sm"
                  aria-label={gt("Name of the new MagicPath project")}
                  value={name}
                  maxLength={50}
                  onChange={(event) => setName(event.target.value)}
                />
                <Button size="xs" type="submit" variant="outline" disabled={locked}>
                  {working === "create" ? <Spinner className="size-3" /> : null}
                  <T>Create</T>
                </Button>
              </div>
            </form>

            <form
              className="space-y-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!locked && link.trim() !== "") {
                  void connectTo("link", { type: "existing", link });
                }
              }}
            >
              <h3 className="font-medium">
                <T>Paste a project link</T>
              </h3>
              <div className="flex gap-1.5">
                <Input
                  size="sm"
                  aria-label={gt("MagicPath project link")}
                  value={link}
                  placeholder="magicpath.ai/projects/…"
                  onChange={(event) => setLink(event.target.value)}
                />
                <Button size="xs" type="submit" variant="outline" disabled={locked}>
                  {working === "link" ? <Spinner className="size-3" /> : null}
                  <T>Connect</T>
                </Button>
              </div>
            </form>

            <p className="text-2xs text-muted-foreground">
              <T>
                Connecting uses 2 MagicPath calls on a free plan: one for the project, one to read
                your plan.
              </T>
            </p>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <h3 className="font-medium">
                <T>Connected to</T>
              </h3>
              <p className="rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 font-medium">
                {connected.name || connected.projectId}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {openId !== connected.projectId ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onShowOnPage(magicPathProjectUrl(connected.projectId))}
                  >
                    <T>Show it on the page</T>
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void ensureLocalApi().shell.openExternal(
                      magicPathProjectUrl(connected.projectId),
                    )
                  }
                >
                  <ExternalLinkIcon />
                  <T>Open in browser</T>
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-medium">
                <T>Make designs look like your app</T>
              </h3>
              <p className="text-muted-foreground">
                <T>
                  Your AI reads the app's colours and fonts and draws one style screen on the
                  project. It uses a few MagicPath calls.
                </T>
              </p>
              <Button size="xs" variant="outline" disabled={!signedIn || busy} onClick={onAppLook}>
                <PaletteIcon />
                <T>Put my app's look on the canvas</T>
              </Button>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-medium">
                <T>Your plan</T>
              </h3>
              <p className="text-muted-foreground">
                {design.quota === null ? (
                  <T>Not checked yet.</T>
                ) : design.quota.unlimited ? (
                  <T>Paid: no limit on what your AI can do.</T>
                ) : design.quota.limit === null ? (
                  gt("Free: {remaining} calls left.", { remaining: design.quota.remaining })
                ) : (
                  gt("Free: {remaining} of {limit} calls left.", {
                    remaining: design.quota.remaining,
                    limit: design.quota.limit,
                  })
                )}
                {free && resets ? ` ${gt("Back to full on {day}.", { day: resets })}` : null}
              </p>
              {free ? (
                <p className="text-muted-foreground">
                  <T>The map goes to MagicPath when you press Build, or from the Map.</T>
                </p>
              ) : (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={design.map?.auto ?? true}
                    onChange={(event) =>
                      void setMapAuto({
                        environmentId,
                        input: { projectId, auto: event.target.checked },
                      })
                    }
                  />
                  <T>Update the map on MagicPath after every change</T>
                </label>
              )}
              <Button size="xs" variant="ghost" disabled={locked} onClick={() => void check()}>
                {working === "plan" ? <Spinner className="size-3" /> : <RotateCwIcon />}
                {free ? <T>Check again · 1 call</T> : <T>Check again</T>}
              </Button>
            </div>

            <Button size="xs" variant="ghost" onClick={() => void remove()}>
              <T>Disconnect this project</T>
            </Button>
          </>
        )}

        {problem !== null ? (
          <p role="alert" className="rounded-lg border border-destructive/50 p-2.5">
            {problem}
          </p>
        ) : null}
      </div>
    </div>
  );
}

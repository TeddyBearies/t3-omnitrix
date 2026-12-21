import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { ExternalLinkIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { APP_VERSION } from "~/branding";
import { m } from "~/i18n/messages";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import {
  readOmnitrixUpdateState,
  runOmnitrixUpdateAction,
  useOmnitrixUpdateState,
} from "~/state/omnitrixUpdate";
import {
  availableOmnitrixRelease,
  currentOmnitrixUpdateStep,
  isOfficialHeldBack,
  officialUpdateOffer,
  omnitrixServerTargetVersion,
  safeOmnitrixReleaseUrl,
  summarizeOmnitrixReleaseNotes,
} from "~/state/omnitrixUpdate.logic";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
import { useCheckProviderUpdates } from "../ProviderUpdatesAction";
import { Checkbox } from "../ui/checkbox";
import { SidebarMenuItem } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DesktopUpdateStatusIcon,
  type DesktopUpdateStatusIconState,
} from "./DesktopUpdateStatusIcon";
import { SidebarUpdateCapsule } from "./SidebarUpdateCapsule";
import { UpdateEverythingDialog } from "./UpdateEverythingDialog";
import type { UpdateEverythingRun, UpdateRunLocalState } from "./updateEverything.logic";
import { watchOmnitrixUpdate } from "./omnitrixUpdateLifecycle";
import { useUpdateEverythingRun } from "./updateEverythingRun";
import { type ReportLocalUpdateError, useUpdateEverything } from "./useUpdateEverything";

function OmnitrixReleaseNotes({
  body,
  releaseUrl,
}: {
  readonly body: string | null | undefined;
  readonly releaseUrl: string;
}) {
  const gt = useGT();
  const notes = summarizeOmnitrixReleaseNotes(body);
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-background/50 p-3 text-sm">
      {notes.intro !== null ? <p className="text-muted-foreground">{notes.intro}</p> : null}
      {notes.items.length > 0 ? (
        <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
          {notes.items.map((item) => (
            <li key={item} className="break-words">
              {item}
            </li>
          ))}
        </ul>
      ) : null}
      <a
        className="inline-flex w-fit items-center gap-1 text-muted-foreground text-xs underline-offset-2 hover:text-foreground hover:underline"
        href={releaseUrl}
        onClick={(event) => {
          event.preventDefault();
          void openDesktopUpdateReleaseNotes(window.desktopBridge, releaseUrl);
        }}
      >
        {notes.omitted > 0
          ? gt(
              "{count, plural, one {{count} more change on GitHub} other {{count} more changes on GitHub}}",
              {
                count: notes.omitted,
              },
            )
          : gt("View release on GitHub")}
        <ExternalLinkIcon aria-hidden className="size-3 shrink-0" strokeWidth={2} />
      </a>
    </div>
  );
}

/**
 * The update button when this app is T3 Omnitrix. Omnitrix has its own releases, installed by its
 * repacker, so the stock T3 Code updater (which is switched off here) never decides anything:
 * this reads the repacker's state and puts Omnitrix last in the usual "update everything" run.
 */
export function SidebarOmnitrixUpdateControl() {
  const gt = useGT();
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const { snapshot, busy, watching } = useOmnitrixUpdateState();
  const checkProviderUpdates = useCheckProviderUpdates();
  const run = useUpdateEverythingRun();
  const [confirming, setConfirming] = useState(false);
  const [includeOfficial, setIncludeOfficial] = useState(false);
  const [providerCheck, setProviderCheck] = useState<"button" | "dialog" | null>(null);
  const [isActionPending, setIsActionPending] = useState(false);

  const release = availableOmnitrixRelease(snapshot);
  // Remote servers follow the T3 Code version Omnitrix is built on, never the Omnitrix tag.
  const localUpdateVersion = release
    ? (omnitrixServerTargetVersion(snapshot) ?? APP_VERSION)
    : null;
  const everything = useUpdateEverything(localUpdateVersion);
  const offer = officialUpdateOffer(snapshot);
  const officialHeld = isOfficialHeldBack(snapshot);
  const step = currentOmnitrixUpdateStep(snapshot);
  const updating =
    snapshot?.updateRunning === true ||
    watching ||
    busy === "update" ||
    busy === "update-omnitrix" ||
    busy === "rollback";
  const isChecking = busy === "check" || providerCheck === "button";
  const offersSomething = release !== null || everything.hasUpdates;

  const iconStatus: DesktopUpdateStatusIconState = isChecking
    ? "checking"
    : release !== null
      ? "omnitrix-available"
      : everything.hasUpdates
        ? "everything"
        : officialHeld
          ? "compat-hold"
          : "idle";
  const installed = snapshot?.omnitrixInstalledTag ?? null;
  const idleTooltip = (() => {
    const title = installed
      ? gt("Omnitrix {tag}", { tag: installed })
      : gt("Check for Omnitrix updates");
    if (snapshot?.rateLimited) {
      return { title, detail: gt("GitHub is limiting checks. Showing the last result.") };
    }
    if (snapshot?.stale) {
      return { title, detail: gt("Offline. Showing the last known release.") };
    }
    if (officialHeld && snapshot) {
      return {
        title,
        detail: gt(
          "T3 Code {latest} is out, but Omnitrix is built on {base}. Official T3 Code stays put until Omnitrix catches up.",
          {
            latest: snapshot.officialLatest ?? "",
            base: snapshot.omnitrixInstalledBase ?? snapshot.omnitrixBuiltFor ?? "",
          },
        ),
      };
    }
    if (snapshot?.localBuild && snapshot.omnitrixLatestTag) {
      return {
        title: gt("Omnitrix (local build)"),
        detail: gt("Latest release: {tag}", { tag: snapshot.omnitrixLatestTag }),
      };
    }
    return installed ? { title, detail: gt("Up to date") } : { title, detail: null };
  })();
  const tooltip = isChecking
    ? gt("Checking for updates…")
    : release !== null
      ? gt("Omnitrix {tag} is ready", { tag: release.tag })
      : everything.hasUpdates
        ? everything.summary
        : null;

  const reportLocalError: ReportLocalUpdateError = (title, description) => {
    toastManager.add(stackedThreadToast({ type: "error", title, description }));
  };

  /** Starts the repacker. It restarts the app itself, so this only has to get it going. */
  const startOmnitrix = async (reportError: ReportLocalUpdateError): Promise<boolean> => {
    const since = Date.now();
    const result = await runOmnitrixUpdateAction(
      includeOfficial && offer.status === "available" ? "update" : "update-omnitrix",
    );
    if (result?.started) {
      void watchOmnitrixUpdate(since);
      return true;
    }
    reportError(
      gt("Omnitrix did not update"),
      result?.summary || readOmnitrixUpdateState().error || gt("An unexpected error occurred."),
    );
    return false;
  };

  const handleClick = () => {
    if (isChecking || isActionPending) return;
    if (offersSomething) {
      setConfirming(true);
      // Machines that still cache an older latest version add their rows while the dialog is open.
      setProviderCheck("dialog");
      void checkProviderUpdates({ quiet: true }).finally(() => setProviderCheck(null));
      return;
    }
    setProviderCheck("button");
    const providers = checkProviderUpdates().finally(() => setProviderCheck(null));
    const omnitrix = runOmnitrixUpdateAction("check").then((result) => {
      if (result === null) {
        reportLocalError(
          gt("Could not check for Omnitrix updates"),
          // The store keeps the reason; read it fresh because the request has just ended.
          readOmnitrixUpdateState().error ?? gt("Update check failed."),
        );
      }
    });
    setIsActionPending(true);
    void Promise.allSettled([providers, omnitrix]).then(() => setIsActionPending(false));
  };

  const confirm = async () => {
    setConfirming(false);
    setIsActionPending(true);
    const hasRemoteWork = everything.hasUpdates;
    if (!hasRemoteWork) {
      // Nothing else to wait for, so there is no countdown: confirming is the decision.
      await startOmnitrix(reportLocalError);
      setIsActionPending(false);
      return;
    }
    const result = await settlePromise(() =>
      everything.run({
        ...(release !== null ? { installLocal: startOmnitrix } : {}),
        announceLocal: false,
      }),
    );
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      reportLocalError(
        gt("Could not update everything"),
        thrownErrorMessage(error, m) ?? gt("An unexpected error occurred."),
      );
    }
    setIsActionPending(false);
  };

  const icon = (
    <DesktopUpdateStatusIcon
      key={iconStatus}
      isCheckAnimating={isChecking && !prefersReducedMotion}
      status={iconStatus}
    />
  );

  // While Omnitrix updates on its own there is no run to show, so one stands in for it.
  const showRun: UpdateEverythingRun | null =
    run ??
    (updating
      ? {
          localVersion: snapshot?.lastUpdate?.targetTag ?? release?.tag ?? APP_VERSION,
          phase: "installing",
          restartAt: null,
          machines: [],
        }
      : null);
  if (showRun !== null) {
    const local: UpdateRunLocalState =
      showRun.localVersion === null
        ? null
        : updating && (showRun.phase === "installing" || run === null)
          ? { status: "step", label: step ?? gt("Starting the update…") }
          : { status: "waiting" };
    return (
      <SidebarMenuItem className="@container/sidebar-update ml-auto flex min-w-8 flex-1">
        <SidebarUpdateCapsule run={showRun} local={local} icon={icon} />
      </SidebarMenuItem>
    );
  }

  const disabled = isChecking || isActionPending;
  const label = tooltip ?? idleTooltip.title;
  const releaseUrl = safeOmnitrixReleaseUrl(
    snapshot?.omnitrixReleaseUrl,
    snapshot?.releaseRepo,
    release?.tag ?? snapshot?.omnitrixLatestTag,
  );

  return (
    <SidebarMenuItem className="ml-auto shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={
                tooltip === null && idleTooltip.detail ? `${label}: ${idleTooltip.detail}` : label
              }
              aria-disabled={disabled || undefined}
              className={cn(
                "inline-flex size-8 items-center justify-center rounded-full outline-hidden ring-ring transition-colors focus-visible:ring-2 focus-visible:ring-inset",
                disabled ? "cursor-not-allowed" : "cursor-pointer",
                offersSomething
                  ? cn(
                      "bg-sidebar-control-surface text-sidebar-foreground",
                      !disabled && "hover:bg-sidebar-row-hover",
                    )
                  : cn(
                      "text-(--sidebar-icon-color)",
                      !disabled && "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                    ),
              )}
              onClick={handleClick}
            >
              {icon}
            </button>
          }
        />
        <TooltipPopup align="center" side="top" variant={offersSomething ? "glass" : "default"}>
          {tooltip === null && idleTooltip.detail ? (
            <div className="max-w-64 text-left">
              <div className="font-medium">{idleTooltip.title}</div>
              <div className="text-muted-foreground">{idleTooltip.detail}</div>
            </div>
          ) : (
            <span className="whitespace-pre-line">{label}</span>
          )}
        </TooltipPopup>
      </Tooltip>
      <UpdateEverythingDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setIncludeOfficial(false);
        }}
        version={everything.version}
        providerCount={everything.providerCount}
        rows={everything.rows}
        restarts={everything.restarts}
        checking={providerCheck === "dialog"}
        onConfirm={() => void confirm()}
        {...(release !== null
          ? {
              title: gt("Update Omnitrix to {tag}?", { tag: release.tag }),
              confirmLabel: gt("Update and restart"),
              description: (
                <>
                  <span className="font-mono text-xs">{release.tag}</span>
                  {release.builtFor !== null ? (
                    <>
                      {" · "}
                      <T>
                        built on T3 Code <Var>{release.builtFor}</Var>
                      </T>
                    </>
                  ) : null}
                  {everything.providerCount > 0
                    ? ` · ${gt(
                        "{count, plural, one {{count} provider update} other {{count} provider updates}}",
                        { count: everything.providerCount },
                      )}`
                    : null}
                </>
              ),
              notes: [
                gt(
                  "Omnitrix closes, swaps in the new build and reopens. Running agents stop. Your current app is kept, so you can restore it from Settings.",
                ),
              ],
              extra: (
                <>
                  <OmnitrixReleaseNotes
                    body={snapshot?.omnitrixReleaseNotes}
                    releaseUrl={releaseUrl}
                  />
                  {offer.status !== "none" ? (
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        className="mt-0.5"
                        checked={includeOfficial && offer.status === "available"}
                        disabled={offer.status !== "available"}
                        onCheckedChange={(checked) => setIncludeOfficial(checked === true)}
                      />
                      <span>
                        <T>
                          Also update official T3 Code to <Var>{offer.latest}</Var>
                        </T>
                        {offer.status === "blocked" ? (
                          <span className="block text-muted-foreground text-xs">
                            {offer.reason === "running"
                              ? gt("Official T3 Code is open, so it will be left alone.")
                              : gt(
                                  "Held back: this install shares data with it, and Omnitrix isn't built on {version} yet.",
                                  { version: offer.latest },
                                )}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ) : null}
                </>
              ),
            }
          : {})}
      />
    </SidebarMenuItem>
  );
}

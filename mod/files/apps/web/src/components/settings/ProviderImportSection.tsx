import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  findLatestImportJob,
  hasImportableHistory,
  hasUnifiedProviderImportCapability,
  isImportJobTerminal,
  partitionImportSources,
} from "@t3tools/client-runtime/provider-import";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderImportJobSnapshot,
  type ProviderImportSourceSummary,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { DownloadIcon, RefreshCwIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import {
  providerImportDialogAtom,
  providerImportEnvironment,
  useEnvironmentProviderImportJobs,
} from "../../state/providerImport";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { useEnableImportSource } from "../import/useEnableImportSource";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** The window the cards count over. It matches the dialog's default, so both share one scan. */
const CARD_WINDOW_DAYS = 30;

type ImportCardKind = "ready" | "turnedOff" | "liveCheck" | "needsAttention";

interface ImportCard {
  readonly source: ProviderImportSourceSummary;
  readonly kind: ImportCardKind;
}

/**
 * Settings → Providers → Import from coding agents. One card per agent that has history T3 could
 * bring in, so what the import dialog finds is visible here without opening it. The cards only read
 * the same scan the dialog uses and hand off to the dialog and the same start, sync and turn-on
 * actions; nothing here imports on its own.
 */
export function ProviderImportSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!hasUnifiedProviderImportCapability(serverConfig) || !canOperate) {
    return null;
  }
  return <ProviderImportCards environmentId={environmentId} />;
}

function ProviderImportCards({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const openImportDialog = useAtomSet(providerImportDialogAtom);
  const jobs = useEnvironmentProviderImportJobs(environmentId);
  const scanAtom = providerImportEnvironment.scan({
    environmentId,
    input: { includeDetectedDisabled: true, includeLiveProbe: false, windowDays: CARD_WINDOW_DAYS },
  });
  const scanQuery = useAtomValue(scanAtom);
  const refreshScan = useAtomRefresh(scanAtom);
  const providerInstances = useEnvironmentSettings(
    environmentId,
    (settings) => settings.providerInstances,
  );
  const { enablingInstanceIds, enableSource } = useEnableImportSource(environmentId);

  // An import finishing, being undone or failing changes each agent's imported and new counts. The
  // dialog scans with its own input, so these cards re-read theirs when a job settles.
  const settledJobsKey = jobs
    .filter(isImportJobTerminal)
    .map((job) => `${job.jobId}:${job.phase}`)
    .join(",");
  const scannedState = useRef({ settledJobsKey, providerInstances });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads the scan when provider settings or settled import jobs change
  useEffect(() => {
    if (
      scannedState.current.settledJobsKey === settledJobsKey &&
      scannedState.current.providerInstances === providerInstances
    )
      return;
    scannedState.current = { settledJobsKey, providerInstances };
    refreshScan();
  }, [refreshScan, settledJobsKey, providerInstances]);

  const sources = AsyncResult.isSuccess(scanQuery) ? scanQuery.value.sources : null;
  const partitioned = partitionImportSources(sources ?? []);
  const cards: ReadonlyArray<ImportCard> = [
    ...partitioned.enabledReady
      .filter(hasImportableHistory)
      .map((source): ImportCard => ({ source, kind: "ready" })),
    ...partitioned.requiresLiveProbe.map((source): ImportCard => ({ source, kind: "liveCheck" })),
    ...partitioned.blocked.map((source): ImportCard => ({ source, kind: "needsAttention" })),
    ...partitioned.disabledDetected
      .filter(hasImportableHistory)
      .map((source): ImportCard => ({ source, kind: "turnedOff" })),
  ];
  const idleNames = partitioned.disabledDetected
    .filter((source) => !hasImportableHistory(source))
    .map((source) => source.displayName);

  return (
    <SettingsSection
      {...searchableSetting("provider-import")}
      variant="plain"
      headerAction={
        <Button size="xs" variant="outline" onClick={() => openImportDialog({ environmentId })}>
          <DownloadIcon className="size-3.5" aria-hidden />
          {gt("Import…")}
        </Button>
      }
    >
      <div className="space-y-3 px-3 sm:px-4">
        <p className="text-xs text-muted-foreground">
          {gt(
            "Bring chats and projects from the coding agents you already use into T3. Counts cover the last {days} days, and the original history is never changed.",
            { days: CARD_WINDOW_DAYS },
          )}
        </p>
        {sources === null ? (
          AsyncResult.isFailure(scanQuery) ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{gt("Could not scan coding agent history.")}</span>
              <Button size="xs" variant="outline" onClick={() => refreshScan()}>
                {gt("Try again")}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{gt("Looking for coding agents…")}</p>
          )
        ) : cards.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {gt("No coding agents with chats to import were found.")}
          </p>
        ) : (
          <ul className="grid gap-3 @min-[32rem]/providers:grid-cols-2">
            {cards.map(({ source, kind }) => (
              <li key={source.instanceId} className="flex">
                <ProviderImportCard
                  environmentId={environmentId}
                  source={source}
                  kind={kind}
                  jobs={jobs}
                  enabling={enablingInstanceIds.has(source.instanceId)}
                  canManageProviders={canManageProviders}
                  onTurnOn={() => void enableSource(source)}
                />
              </li>
            ))}
          </ul>
        )}
        {idleNames.length > 0 ? (
          <p className="text-2xs text-muted-foreground">
            {gt("Also detected, with nothing to import yet: {names}", {
              names: idleNames.join(", "),
            })}
          </p>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function ProviderImportCard({
  environmentId,
  source,
  kind,
  jobs,
  enabling,
  canManageProviders,
  onTurnOn,
}: {
  readonly environmentId: EnvironmentId;
  readonly source: ProviderImportSourceSummary;
  readonly kind: ImportCardKind;
  readonly jobs: ReadonlyArray<ProviderImportJobSnapshot>;
  readonly enabling: boolean;
  readonly canManageProviders: boolean;
  readonly onTurnOn: () => void;
}) {
  const gt = useGT();
  const openImportDialog = useAtomSet(providerImportDialogAtom);
  const scanOnce = useAtomCommand(providerImportEnvironment.scanOnce, { reportFailure: false });
  const startImport = useAtomCommand(providerImportEnvironment.start, { reportFailure: false });
  const [syncing, setSyncing] = useState(false);

  const { instanceId, displayName, capabilities } = source;
  const latestJob = findLatestImportJob(jobs, instanceId);
  const isRunning = latestJob?.phase === "running" || syncing;

  const openModal = () => {
    openImportDialog({
      environmentId,
      instanceIds: [instanceId],
      title: gt("Import from {provider}", { provider: displayName }),
    });
  };

  const syncNewChats = async () => {
    if (isRunning) return;
    setSyncing(true);
    const scanned = await scanOnce({
      environmentId,
      input: {
        instanceIds: [instanceId],
        includeDetectedDisabled: false,
        includeLiveProbe: capabilities.liveSessionListing && !capabilities.passiveDiscovery,
        windowDays: CARD_WINDOW_DAYS,
      },
    });
    if (scanned._tag !== "Success") {
      setSyncing(false);
      openModal();
      return;
    }
    const projectsWithNew = scanned.value.projects.filter(
      (project) => project.alreadyImported && project.newThreadCount > 0,
    );
    if (projectsWithNew.length === 0) {
      setSyncing(false);
      if (scanned.value.projects.length > 0) {
        openModal();
      } else {
        toastManager.add({
          type: "info",
          title: gt("Up to date"),
          description: gt("No new {provider} chats were found in the last 30 days.", {
            provider: displayName,
          }),
        });
      }
      return;
    }
    const result = await startImport({
      environmentId,
      input: {
        instanceIds: [instanceId],
        windowDays: CARD_WINDOW_DAYS,
        projects: projectsWithNew.map((project) => ({
          path: project.path,
          title: project.title,
          ...(project.projectId === undefined ? {} : { projectId: project.projectId }),
          instanceIds: [instanceId],
        })),
      },
    });
    setSyncing(false);
    if (result._tag !== "Success") openModal();
  };

  const hasStats = kind === "ready" || kind === "turnedOff";
  const statusLine =
    latestJob?.phase === "running"
      ? gt("Importing… ({percent}%)", { percent: latestJob.percent ?? 0 })
      : latestJob?.phase === "done" && latestJob.instanceIds?.length === 1
        ? gt("Last import: {chats} chats imported", { chats: latestJob.importedChatsCount })
        : source.lastImportedAt !== null
          ? gt("Last imported {time}", { time: formatRelativeTimeLabel(source.lastImportedAt) })
          : gt("Not imported yet");

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 rounded-lg border border-border/70 bg-card p-3 text-card-foreground sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <ProviderInstanceIcon
            driverKind={source.driver}
            displayName={displayName}
            iconClassName="size-4"
          />
          <h3 className="truncate text-sm font-medium text-foreground">{displayName}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {kind === "turnedOff" ? (
            <Badge variant="outline" size="sm">
              {gt("Turned off")}
            </Badge>
          ) : null}
          {/* Until something has been imported every chat is new, which the count already says. */}
          {kind === "ready" && source.newChatCount > 0 && source.newChatCount < source.chatCount ? (
            <Badge variant="success" size="sm">
              {gt("{count} new", { count: source.newChatCount })}
            </Badge>
          ) : null}
          {hasStats ? (
            <Badge variant="outline" size="sm">
              {capabilities.chatResumability === "native"
                ? gt("Native resume")
                : capabilities.chatResumability === "portable_handoff"
                  ? gt("Portable handoff")
                  : gt("On-demand")}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="space-y-0.5 text-xs text-muted-foreground tabular-nums">
        {hasStats ? (
          <>
            <p className="text-foreground">
              {gt("{chats} chats · {projects} projects", {
                chats: source.chatCount,
                projects: source.projectCount,
              })}
            </p>
            <p>{statusLine}</p>
          </>
        ) : kind === "liveCheck" ? (
          <p>{gt("Open Import… to check its chats.")}</p>
        ) : (
          <p>{gt("Needs attention before T3 can read its history.")}</p>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        {kind === "turnedOff" ? (
          canManageProviders ? (
            <Button size="xs" variant="outline" disabled={enabling} onClick={onTurnOn}>
              {enabling ? gt("Turning on…") : gt("Turn on")}
            </Button>
          ) : null
        ) : (
          <>
            {kind === "ready" && capabilities.passiveDiscovery ? (
              <Button
                size="xs"
                variant="outline"
                disabled={isRunning}
                onClick={() => void syncNewChats()}
              >
                <RefreshCwIcon className="size-3.5" aria-hidden />
                {syncing ? gt("Checking…") : gt("Sync new chats")}
              </Button>
            ) : null}
            <Button size="xs" variant="outline" onClick={openModal}>
              <DownloadIcon className="size-3.5" aria-hidden />
              {gt("Import…")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

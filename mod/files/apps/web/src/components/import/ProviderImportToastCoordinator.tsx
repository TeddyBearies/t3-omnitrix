import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isImportJobActive, isImportJobTerminal } from "@t3tools/client-runtime/provider-import";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProviderImportJobId,
  ProviderImportJobSnapshot,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect, useRef } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { m } from "../../i18n/messages";
import { useEnvironments } from "../../state/environments";
import {
  isProviderImportToastSilenced,
  providerImportEnvironment,
  providerImportToastSilenceVersionAtom,
  useEnvironmentProviderImportJobs,
} from "../../state/providerImport";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { stackedThreadToast } from "../ui/toastHelpers";

export function ProviderImportToastCoordinator() {
  const { environments } = useEnvironments();
  return environments.map((environment) => (
    <EnvironmentProviderImportToasts
      key={environment.environmentId}
      environmentId={environment.environmentId}
    />
  ));
}

interface TrackedToast {
  readonly toastId: ReturnType<typeof toastManager.add>;
  readonly renderedKey: string;
  readonly phase: ProviderImportJobSnapshot["phase"];
}

function renderKey(job: ProviderImportJobSnapshot): string {
  return `${job.phase}:${job.completedProjects}/${job.totalProjects}:${job.importedChatsCount}:${job.failedChatsCount}:${job.percent}:${job.canUndo}:${job.detail ?? ""}:${job.error ?? ""}`;
}

async function runImportToastAction(
  title: string,
  action: () => Promise<AtomCommandResult<unknown, unknown>>,
) {
  const result = await action();
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
      }),
    );
  }
}

function EnvironmentProviderImportToasts({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const jobs = useEnvironmentProviderImportJobs(environmentId);
  const silenceVersion = useAtomValue(providerImportToastSilenceVersionAtom);
  const handleNewThread = useNewThreadHandler();
  const cancelImport = useAtomCommand(providerImportEnvironment.cancel, { reportFailure: false });
  const undoImport = useAtomCommand(providerImportEnvironment.undo, { reportFailure: false });
  const toasts = useRef(new Map<ProviderImportJobId, TrackedToast>());
  const announcedTerminal = useRef(new Set<ProviderImportJobId>());
  const seededInitialJobs = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes any active imperative toasts if the environment unmounts or disconnects
  useEffect(() => {
    return () => {
      for (const tracked of toasts.current.values()) {
        toastManager.close(tracked.toastId);
      }
      toasts.current.clear();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles imperative toastManager notifications with live server import job snapshots
  useEffect(() => {
    if (!seededInitialJobs.current && jobs.length > 0) {
      seededInitialJobs.current = true;
      for (const job of jobs) {
        if (isImportJobTerminal(job)) {
          announcedTerminal.current.add(job.jobId);
        }
      }
    }
    const seen = new Set<ProviderImportJobId>();
    for (const job of jobs) {
      seen.add(job.jobId);
      const tracked = toasts.current.get(job.jobId);
      const silenced = isProviderImportToastSilenced(job.jobId);
      const key = `${renderKey(job)}:${silenced}:${silenceVersion}`;
      const closeToast = () => {
        const current = toasts.current.get(job.jobId);
        if (!current) return;
        toastManager.close(current.toastId);
        toasts.current.delete(job.jobId);
      };

      if (silenced && isImportJobActive(job)) {
        closeToast();
        continue;
      }
      if (silenced && isImportJobTerminal(job)) {
        announcedTerminal.current.add(job.jobId);
        closeToast();
        continue;
      }
      if (tracked?.renderedKey === key) continue;

      if (isImportJobActive(job)) {
        const description =
          job.detail ??
          (job.currentProjectTitle
            ? m(
                msg("Importing {project} ({completed}/{total})", {
                  project: job.currentProjectTitle,
                  completed: job.completedProjects,
                  total: job.totalProjects,
                }),
              )
            : m(msg("{percent}% complete", { percent: job.percent ?? 0 })));
        const options = stackedThreadToast({
          type: "loading",
          title: m(msg("Importing provider history")),
          description,
          timeout: 0,
          actionProps: {
            children: m(msg("Cancel")),
            onClick: () => {
              void runImportToastAction(m(msg("Could not cancel import")), () =>
                cancelImport({ environmentId, input: { jobId: job.jobId } }),
              );
            },
          },
          data: { hideCopyButton: true },
        });
        if (tracked) {
          toastManager.update(tracked.toastId, options);
          toasts.current.set(job.jobId, { ...tracked, renderedKey: key, phase: "running" });
        } else {
          const toastId = toastManager.add(options);
          toasts.current.set(job.jobId, { toastId, renderedKey: key, phase: "running" });
        }
        continue;
      }

      // Skip re-announcing historical terminal jobs from before this session mounted.
      if (!tracked && announcedTerminal.current.has(job.jobId)) continue;
      announcedTerminal.current.add(job.jobId);

      if (job.phase === "done") {
        const hasFailures = job.failedChatsCount > 0;
        const landingProjectId = job.landingProjectId;
        const title = hasFailures
          ? m(msg("Imported with some skipped chats"))
          : m(
              msg("{count, plural, one {Imported {count} chat} other {Imported {count} chats}}", {
                count: job.importedChatsCount,
              }),
            );
        const description =
          job.importedChatsCount === 0 && job.skippedAlreadyImportedCount > 0
            ? m(msg("Everything selected was already imported."))
            : hasFailures
              ? m(
                  msg("{imported} imported · {failed} skipped", {
                    imported: job.importedChatsCount,
                    failed: job.failedChatsCount,
                  }),
                )
              : m(
                  msg(
                    "{projects, plural, one {{projects} project ready} other {{projects} projects ready}}",
                    { projects: Math.max(1, job.completedProjects) },
                  ),
                );
        const confirmAndUndo = () => {
          void (async () => {
            const prompt = requestConfirmDialog(
              m(
                msg(
                  "Remove the {chats} imported chats and {projects} newly created projects from this import? Original files on disk are untouched.",
                  { chats: job.importedChatsCount, projects: job.importedProjectsCount },
                ),
              ),
              { variant: "destructive" },
            );
            const confirmed = prompt === undefined ? true : await prompt;
            if (!confirmed) return;
            closeToast();
            await runImportToastAction(m(msg("Could not undo import")), () =>
              undoImport({ environmentId, input: { jobId: job.jobId } }),
            );
          })();
        };
        const actionProps =
          landingProjectId !== null
            ? {
                children: m(msg("Open project")),
                onClick: () => {
                  closeToast();
                  void handleNewThread(scopeProjectRef(environmentId, landingProjectId));
                },
              }
            : job.canUndo
              ? {
                  children: m(msg("Undo")),
                  onClick: confirmAndUndo,
                }
              : undefined;
        const options = stackedThreadToast({
          type: hasFailures ? "warning" : "success",
          title,
          description,
          timeout: hasFailures ? 0 : 8_000,
          ...(actionProps ? { actionProps } : {}),
        });
        if (tracked) {
          toastManager.update(tracked.toastId, options);
          toasts.current.set(job.jobId, { ...tracked, renderedKey: key, phase: "done" });
        } else {
          const toastId = toastManager.add(options);
          toasts.current.set(job.jobId, { toastId, renderedKey: key, phase: "done" });
        }
        continue;
      }

      if (job.phase === "cancelled") {
        const options = stackedThreadToast({
          type: "info",
          title: m(msg("Import cancelled")),
          description: job.detail ?? m(msg("Already imported items were kept.")),
          timeout: 6_000,
          ...(job.canUndo
            ? {
                actionProps: {
                  children: m(msg("Undo")),
                  onClick: () => {
                    void (async () => {
                      const prompt = requestConfirmDialog(
                        m(
                          msg(
                            "Remove the {chats} imported chats and {projects} newly created projects from this import? Original files on disk are untouched.",
                            { chats: job.importedChatsCount, projects: job.importedProjectsCount },
                          ),
                        ),
                        { variant: "destructive" },
                      );
                      const confirmed = prompt === undefined ? true : await prompt;
                      if (!confirmed) return;
                      closeToast();
                      await runImportToastAction(m(msg("Could not undo import")), () =>
                        undoImport({ environmentId, input: { jobId: job.jobId } }),
                      );
                    })();
                  },
                },
              }
            : {}),
        });
        if (tracked) {
          toastManager.update(tracked.toastId, options);
          toasts.current.set(job.jobId, { ...tracked, renderedKey: key, phase: "cancelled" });
        } else {
          const toastId = toastManager.add(options);
          toasts.current.set(job.jobId, { toastId, renderedKey: key, phase: "cancelled" });
        }
        continue;
      }

      if (job.phase === "failed") {
        const options = stackedThreadToast({
          type: "error",
          title: m(msg("Import failed")),
          description: job.error ?? m(msg("Some items could not be imported.")),
          timeout: 0,
        });
        if (tracked) {
          toastManager.update(tracked.toastId, options);
          toasts.current.set(job.jobId, { ...tracked, renderedKey: key, phase: "failed" });
        } else {
          const toastId = toastManager.add(options);
          toasts.current.set(job.jobId, { toastId, renderedKey: key, phase: "failed" });
        }
        continue;
      }

      if (job.phase === "undone" && tracked) {
        const options = stackedThreadToast({
          type: "info",
          title: m(msg("Import undone")),
          description: job.detail ?? m(msg("Imported items were removed.")),
          timeout: 5_000,
        });
        toastManager.update(tracked.toastId, options);
        toasts.current.set(job.jobId, { ...tracked, renderedKey: key, phase: "undone" });
      }
    }

    for (const [jobId, tracked] of toasts.current) {
      if (!seen.has(jobId)) {
        toastManager.close(tracked.toastId);
        toasts.current.delete(jobId);
      }
    }
  }, [cancelImport, environmentId, handleNewThread, jobs, silenceVersion, undoImport]);

  return null;
}

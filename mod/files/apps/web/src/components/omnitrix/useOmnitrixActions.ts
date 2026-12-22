import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type {
  DesktopOmnitrixActiveThread,
  DesktopOmnitrixFavoriteModel,
  DesktopOmnitrixPendingApproval,
  DesktopOmnitrixPendingQuestion,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useMemo } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useBrainstormStore } from "../../brainstormStore";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { newMessageId } from "../../lib/utils";
import { useOmnitrixConfig } from "../../omnitrixConfig";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  useProjects,
  useServerConfigs,
  useThreadShell,
  useThreadShells,
} from "../../state/entities";
import { resolveArtifactsScope } from "../artifactScope";
import { useEnvironments, useEnvironmentProviders } from "../../state/environments";
import { orchestrationEnvironment } from "../../state/orchestration";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readOmnitrixConfig } from "~/omnitrixConfig";
import { useRightPanelStore } from "~/rightPanelStore";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useLowestQuotaPercent } from "../usage/UsageHoverPreview";
import { usageReserveEntries, usageReserveEnvironmentsAtom } from "../usage/usageReserveState";
import {
  assertAllBuiltInHandlersCovered,
  buildOmnitrixWatchPods,
  type BuiltInActionHandlerMap,
  type OmnitrixWatchCommandDriver,
  type OmnitrixWatchPrItem,
  type OmnitrixWatchProjectItem,
  type OmnitrixWatchThreadItem,
} from "./buildOmnitrixWatchPods";
import { useOmnitrixClipStore } from "./clipboardStore";
import { omnitrixConnectionLabel, summarizeOmnitrixActivity } from "./notchThreadSummary";
import { providerLogoDataUrl } from "./providerLogoData";
import { useOmnitrixDialPrefs } from "./omnitrixDialPreferences";
import type { OmnitrixWheelActionId, OmnitrixWheelLoadout } from "./omnitrixWheelLoadout";
import type {
  OmnitrixInlinePrompt,
  OmnitrixRingFrame,
  OmnitrixStatusTone,
} from "./omnitrixWheelTypes";
import { openBrainstormForThread } from "~/components/brainstorm/brainstormPopupStore";

export { assertAllBuiltInHandlersCovered, type BuiltInActionHandlerMap };

interface UseOmnitrixActionsParams {
  readonly loadout: OmnitrixWheelLoadout;
  readonly pushRing: (frame: OmnitrixRingFrame) => void;
  readonly closeDial: () => void;
  readonly showStatus: (text: string, tone?: OmnitrixStatusTone) => void;
  readonly flashCoreToast: (kind: "ok" | "warn", label: string) => void;
  readonly openInlinePrompt: (prompt: OmnitrixInlinePrompt) => void;
  readonly openArtifactsModal: () => void;
  readonly onLastEngaged: (id: OmnitrixWheelActionId) => void;
}

export function useOmnitrixActions(params: UseOmnitrixActionsParams) {
  const {
    loadout,
    pushRing,
    closeDial,
    showStatus,
    flashCoreToast,
    openInlinePrompt,
    openArtifactsModal,
    onLastEngaged,
  } = params;

  const navigate = useNavigate();
  const omnitrixConfig = useOmnitrixConfig();
  const brainstormEnabled = omnitrixConfig.modules.brainstorm.enabled;
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const threads = useThreadShells();
  const projects = useProjects();
  const providersByEnv = useEnvironmentProviders();
  const { handleNewThread } = useHandleNewThread();
  const { shownTarget } = useShownThreadRouteTarget();
  const quotaPercent = useLowestQuotaPercent();
  const reserveEnvironments = useAtomValue(usageReserveEnvironmentsAtom);
  const reserveEnvironmentId =
    shownTarget?.kind === "server" ? shownTarget.threadRef.environmentId : localEnvironmentId;
  const reserves = usageReserveEntries(reserveEnvironments, Date.now()).filter(
    ({ environment }) => environment.environmentId === reserveEnvironmentId,
  );
  const reserveBadge = reserves.some(
    ({ status }) => status === "blocked" || status === "orphaned" || status === "accountChanged",
  )
    ? "!"
    : reserves.some(({ status }) => status === "waiting")
      ? "…"
      : null;
  const quotaBadge =
    [quotaPercent !== null ? `${Math.round(quotaPercent)}%` : null, reserveBadge]
      .filter(Boolean)
      .join(" ") || null;
  const manageReserves = reserves.length > 0;

  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const respondToApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const archiveThread = useAtomCommand(threadEnvironment.archive, {
    reportFailure: false,
  });
  const setModelSelection = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    reportFailure: false,
  });
  const setRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const setInteractionMode = useOrchestrationCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });

  const shownThreadRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const currentShell = useThreadShell(shownThreadRef);
  const serverConfigs = useServerConfigs();
  const activeThreadRunning = threadRuntimeIsActive(currentShell?.runtime ?? null);

  const projectByKey = useMemo(() => {
    const map = new Map<string, (typeof projects)[number]>();
    for (const p of projects) {
      map.set(`${p.environmentId}::${p.id}`, p);
    }
    return map;
  }, [projects]);

  const { activeCount, waitingCount, questionCount, unseenResultCount } = useMemo(
    () => summarizeOmnitrixActivity(threads),
    [threads],
  );
  const { presentationById } = useEnvironments();
  const activityStale =
    omnitrixConnectionLabel(
      Array.from(presentationById.values(), (entry) => entry.connection.phase),
    ) !== null;

  const { rankedThreads, waitingThreads, openPrs } = useMemo(() => {
    const prSeen = new Set<string>();
    const prs: OmnitrixWatchPrItem[] = [];

    const nonArchived = threads.filter((t) => !t.archivedAt && !t.delegatedFrom);
    const toItem = (t: (typeof threads)[number]): OmnitrixWatchThreadItem => {
      const projObj = projectByKey.get(`${t.environmentId}::${t.projectId}`);
      return {
        id: t.id,
        environmentId: t.environmentId,
        projectId: t.projectId,
        projectName: projObj?.title ?? "Workspace",
        projectRef: projObj,
        title: t.title || "Untitled",
        isWaiting: Boolean(t.hasPendingApprovals || t.hasPendingUserInput),
        isRunning: threadRuntimeIsActive(t.runtime),
      };
    };

    const waitingList = nonArchived
      .filter((t) => Boolean(t.hasPendingApprovals || t.hasPendingUserInput))
      .toSorted((a, b) => {
        const aApproval = a.hasPendingApprovals ? 1 : 0;
        const bApproval = b.hasPendingApprovals ? 1 : 0;
        if (aApproval !== bApproval) return bApproval - aApproval;
        return b.updatedAt.localeCompare(a.updatedAt);
      });

    const ranked = nonArchived
      .map((t) => {
        const isWaiting = Boolean(t.hasPendingApprovals || t.hasPendingUserInput);
        const isRunning = threadRuntimeIsActive(t.runtime);

        for (const pr of t.pullRequests ?? []) {
          const key = `${pr.repository}#${pr.number}`;
          if (!prSeen.has(key) && pr.source !== "stack-dismissed") {
            prSeen.add(key);
            prs.push({
              number: pr.number,
              repository: pr.repository,
              url: pr.url,
              threadEnvironmentId: t.environmentId,
              threadId: t.id,
              threadTitle: t.title || `PR #${pr.number}`,
            });
          }
        }

        const priority = isWaiting ? 0 : isRunning ? 1 : 2;
        return { thread: t, priority };
      })
      .toSorted((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return b.thread.updatedAt.localeCompare(a.thread.updatedAt);
      })
      .slice(0, 8)
      .map(({ thread }) => toItem(thread));

    return {
      rankedThreads: ranked,
      waitingThreads: waitingList,
      openPrs: prs.slice(0, 8),
    };
  }, [threads, projectByKey]);

  const waitingThreadItems = useMemo<ReadonlyArray<OmnitrixWatchThreadItem>>(
    () =>
      waitingThreads.map((t) => {
        const projObj = projectByKey.get(`${t.environmentId}::${t.projectId}`);
        return {
          id: t.id,
          environmentId: t.environmentId,
          projectId: t.projectId,
          projectName: projObj?.title ?? "Workspace",
          projectRef: projObj,
          title: t.title || "Untitled",
          isWaiting: true,
          isRunning: threadRuntimeIsActive(t.runtime),
        };
      }),
    [waitingThreads, projectByKey],
  );

  // Load projection for the top waiting thread (for instant Approve / Deny without leaving!)
  const topApprovalThread = useMemo(
    () => waitingThreads.find((t) => t.hasPendingApprovals) ?? null,
    [waitingThreads],
  );
  const topApprovalState = useEnvironmentThread(
    topApprovalThread?.environmentId ?? null,
    topApprovalThread?.id ?? null,
  );
  const topPendingApproval = useMemo<DesktopOmnitrixPendingApproval | null>(() => {
    if (!topApprovalThread || !Option.isSome(topApprovalState.data)) return null;
    const pending = derivePendingThreadRequests(topApprovalState.data.value);
    const first = pending.approvals[0];
    if (!first) return null;
    return {
      environmentId: topApprovalThread.environmentId,
      threadId: topApprovalThread.id,
      threadTitle: topApprovalThread.title || "Waiting thread",
      requestId: first.requestId,
      summary: first.detail ?? first.reason ?? first.requestKind ?? "Approval required",
    };
  }, [topApprovalThread, topApprovalState.data]);

  const topQuestionThread = useMemo(
    () => waitingThreads.find((t) => t.hasPendingUserInput) ?? null,
    [waitingThreads],
  );
  const topQuestionState = useEnvironmentThread(
    topQuestionThread?.environmentId ?? null,
    topQuestionThread?.id ?? null,
  );
  const topPendingQuestion = useMemo<DesktopOmnitrixPendingQuestion | null>(() => {
    if (!topQuestionThread || !Option.isSome(topQuestionState.data)) return null;
    const first = derivePendingThreadRequests(topQuestionState.data.value).userInputs[0];
    if (!first || first.questions.length === 0) return null;
    return {
      environmentId: topQuestionThread.environmentId,
      threadId: topQuestionThread.id,
      threadTitle: topQuestionThread.title || "Waiting thread",
      requestId: first.requestId,
      responseCapability:
        first.responseCapability === "not_resumable" ? "not_resumable" : "live",
      dismissible: first.dismissible,
      questions: first.questions.map((q) => ({
        id: q.id,
        header: q.header,
        question: q.question,
        multiSelect: q.multiSelect,
        ...(q.allowCustomAnswer !== undefined ? { allowCustomAnswer: q.allowCustomAnswer } : {}),
        ...(q.required !== undefined ? { required: q.required } : {}),
        ...(q.initialAnswer !== undefined ? { initialAnswer: q.initialAnswer } : {}),
        options: q.options.map((opt) => ({
          label: opt.label,
          description: opt.description,
          ...(opt.value !== undefined ? { value: opt.value } : {}),
        })),
      })),
      answerableFromDial:
        first.responseCapability !== "not_resumable" &&
        first.questions.every((q) => !q.multiSelect && q.options.length > 0),
    };
  }, [topQuestionThread, topQuestionState.data]);

  const artifactsProject = useMemo(() => {
    const match = projects.find(
      (p) => p.environmentId === currentShell?.environmentId && p.id === currentShell.projectId,
    );
    // No open chat means no project: never fall back to somebody else's files.
    return match
      ? resolveArtifactsScope(
          match,
          currentShell,
          serverConfigs.get(match.environmentId)?.scratchWorkspaceRoot,
        )
      : null;
  }, [currentShell, projects, serverConfigs]);

  const favoriteModels = useMemo<ReadonlyArray<DesktopOmnitrixFavoriteModel>>(() => {
    const envId = currentShell?.environmentId ?? localEnvironmentId;
    const providers = (envId ? (providersByEnv.get(envId) ?? []) : []).filter(
      (p) => p.enabled && (p.models?.length ?? 0) > 0,
    );
    const seen = new Set<string>();
    const out: DesktopOmnitrixFavoriteModel[] = [];
    // Round-robin across enabled providers so Claude, Codex, Gemini, etc. appear side by side.
    for (let round = 0; out.length < 8; round++) {
      let addedInRound = false;
      for (const p of providers) {
        const m = p.models?.[round];
        if (!m) continue;
        const key = `${p.instanceId}::${m.slug}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          id: key,
          label: m.name || m.slug,
          providerLabel: p.displayName || p.driver,
          providerLogo: providerLogoDataUrl(p.driver),
          selection: {
            instanceId: p.instanceId,
            model: m.slug,
          },
        });
        addedInRound = true;
        if (out.length >= 8) break;
      }
      if (!addedInRound) break;
    }
    return out;
  }, [currentShell, localEnvironmentId, providersByEnv]);

  const projectItems = useMemo<ReadonlyArray<OmnitrixWatchProjectItem>>(
    () =>
      projects.map((p) => ({
        id: p.id,
        environmentId: p.environmentId,
        title: p.title,
        projectRef: p,
      })),
    [projects],
  );

  const activeThread = useMemo<DesktopOmnitrixActiveThread | null>(() => {
    if (!currentShell) return null;
    return {
      environmentId: currentShell.environmentId,
      threadId: currentShell.id,
      title: currentShell.title || "Untitled thread",
      isRunning: activeThreadRunning,
      modelSelection: currentShell.modelSelection
        ? {
            instanceId: currentShell.modelSelection.instanceId,
            model: currentShell.modelSelection.model,
          }
        : null,
      runtimeMode: currentShell.runtimeMode ?? null,
      interactionMode: currentShell.interactionMode ?? "default",
    };
  }, [currentShell, activeThreadRunning]);

  const { dialClipboard, dialFileDrop } = useOmnitrixDialPrefs();
  const clips = useOmnitrixClipStore((state) => state.clips);
  const hasDesktopBridge = typeof window !== "undefined" && Boolean(window.desktopBridge?.omnitrix);

  const built = useMemo(() => {
    const bridge = typeof window !== "undefined" ? window.desktopBridge?.omnitrix : undefined;
    const commands: OmnitrixWatchCommandDriver = {
      focusThread: (environmentId, threadId) => {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams({
            environmentId: environmentId as EnvironmentId,
            threadId: threadId as ThreadId,
          }),
        });
      },
      stopThread: async (environmentId, threadId) => {
        const res = await forceStopThread({
          environmentId: environmentId as EnvironmentId,
          input: { threadId: threadId as ThreadId },
        });
        return res._tag === "Success";
      },
      archiveThread: async (environmentId, threadId) => {
        const res = await archiveThread({
          environmentId: environmentId as EnvironmentId,
          input: { threadId: threadId as ThreadId },
        });
        return res._tag === "Success";
      },
      startNewThread: async (environmentId, projectId, modelSelection) => {
        const created = await handleNewThread({
          environmentId: environmentId as EnvironmentId,
          projectId: projectId as ProjectId,
        });
        if (created && modelSelection) {
          useComposerDraftStore
            .getState()
            .setModelSelection(created.draftId, modelSelection as ModelSelection);
        }
      },
      openNewThreadPage: () => {
        void navigate({ to: "/new" });
      },
      openNewThreadPalette: () => {
        openCommandPalette({ open: "new-thread-in" });
      },
      openAddProjectPalette: () => {
        openCommandPalette({ open: "add-project" });
      },
      openCommandPalette: () => {
        openCommandPalette();
      },
      openQuickChat: (threadId, environmentId) => {
        if (bridge) {
          void bridge.toggleQuickChat(
            true,
            threadId ? { threadId, ...(environmentId ? { environmentId } : {}) } : undefined,
          );
        } else if (threadId && environmentId) {
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams({
              environmentId: environmentId as EnvironmentId,
              threadId: threadId as ThreadId,
            }),
          });
        } else {
          void navigate({ to: "/new" });
        }
      },
      openArtifacts: () => {
        openArtifactsModal();
      },
      ...(shownThreadRef
        ? { openBrainstorm: () => openBrainstormForThread(shownThreadRef) }
        : {}),
      openTester: readOmnitrixConfig().modules.appTester.enabled
        ? () => {
            if (activeThread) {
              useRightPanelStore
                .getState()
                .open(
                  scopeThreadRef(
                    activeThread.environmentId as EnvironmentId,
                    activeThread.threadId as ThreadId,
                  ),
                  "tester",
                );
            }
          }
        : undefined,
      openUsage: (manage) => {
        void navigate({
          to: "/usage",
          search: { metric: "limits" },
          ...(manage ? { hash: "active-usage-limits" } : {}),
        });
      },
      openPullRequests: () => {
        void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() });
      },
      openSettings: () => {
        void navigate({ to: "/settings/omnitrix" });
      },
      openModelSettings: () => {
        void navigate({ to: "/settings" });
      },
      openExternalUrl: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
      copyText: (text) => {
        void navigator.clipboard?.writeText(text);
      },
      sendSlashCommand: async (environmentId, threadId, command) => {
        if (!currentShell) return false;
        const result = await startThreadTurn({
          environmentId: environmentId as EnvironmentId,
          input: {
            threadId: threadId as ThreadId,
            message: {
              messageId: newMessageId(),
              role: "user",
              text: command,
              attachments: [],
            },
            modelSelection: currentShell.modelSelection,
            runtimeMode: currentShell.runtimeMode,
            interactionMode: currentShell.interactionMode ?? "default",
          },
        });
        return result._tag === "Success";
      },
      setModelSelection: async (environmentId, threadId, selection) => {
        const res = await setModelSelection({
          environmentId: environmentId as EnvironmentId,
          input: {
            threadId: threadId as ThreadId,
            modelSelection: selection as ModelSelection,
          },
        });
        return res._tag === "Success";
      },
      setRuntimeMode: async (environmentId, threadId, runtimeMode) => {
        const res = await setRuntimeMode({
          environmentId: environmentId as EnvironmentId,
          input: { threadId: threadId as ThreadId, runtimeMode },
        });
        return res._tag === "Success";
      },
      setInteractionMode: async (environmentId, threadId, interactionMode) => {
        const res = await setInteractionMode({
          environmentId: environmentId as EnvironmentId,
          input: { threadId: threadId as ThreadId, interactionMode },
        });
        return res._tag === "Success";
      },
      respondApproval: async (environmentId, threadId, requestId, decision) => {
        const res = await respondToApproval({
          environmentId: environmentId as EnvironmentId,
          input: {
            threadId: threadId as ThreadId,
            requestId: requestId as RuntimeRequestId,
            decision,
          },
        });
        return res._tag === "Success";
      },
      respondUserInput: async (environmentId, threadId, requestId, answers) => {
        const res = await respondToUserInput({
          environmentId: environmentId as EnvironmentId,
          input: {
            threadId: threadId as ThreadId,
            requestId: requestId as RuntimeRequestId,
            answers,
          },
        });
        return res._tag === "Success";
      },
      copyClip: async (clipId) => Boolean(await bridge?.updateClip?.("copy", clipId)),
      pinClip: async (clipId, pinned) =>
        Boolean(await bridge?.updateClip?.(pinned ? "pin" : "unpin", clipId)),
      removeClip: async (clipId) => Boolean(await bridge?.updateClip?.("remove", clipId)),
      attachClip: async (clipId, environmentId, threadId, projectId) =>
        Boolean(
          await bridge?.attachClips?.({
            type: "attach-clips",
            ids: [clipId],
            targetEnvironmentId: environmentId,
            targetThreadId: threadId,
            ...(projectId ? { targetProjectId: projectId } : {}),
          }),
        ),
      ...(shownThreadRef
        ? {
            sendClipToBrainstorm: (clipId: string) => {
              useBrainstormStore.getState().setPendingAction({
                kind: "drop-clip",
                threadRef: shownThreadRef,
                clipId,
              });
              openBrainstormForThread(shownThreadRef);
            },
          }
        : {}),
    };

    return buildOmnitrixWatchPods({
      snapshot: {
        loadout,
        activeCount,
        waitingCount,
        questionCount,
        rankedThreads,
        waitingThreads: waitingThreadItems,
        projects: projectItems,
        openPrs,
        favoriteModels,
        activeThread,
        topPendingApproval,
        topPendingQuestion,
        quotaBadge,
        manageReserves,
        hasArtifactsProject: Boolean(artifactsProject),
        brainstormEnabled,
        clips,
        clipsEnabled: Boolean((dialClipboard || dialFileDrop) && hasDesktopBridge),
        quickChatAvailable: true,
      },
      ui: {
        pushRing,
        closeDial,
        showStatus,
        flashCoreToast,
        openInlinePrompt,
        onLastEngaged,
      },
      commands,
    });
  }, [
    loadout,
    activeCount,
    waitingCount,
    questionCount,
    rankedThreads,
    waitingThreadItems,
    projectItems,
    openPrs,
    favoriteModels,
    activeThread,
    topPendingApproval,
    topPendingQuestion,
    quotaBadge,
    manageReserves,
    artifactsProject,
    brainstormEnabled,
    shownThreadRef,
    threads,
    clips,
    dialClipboard,
    dialFileDrop,
    hasDesktopBridge,
    pushRing,
    closeDial,
    showStatus,
    flashCoreToast,
    openInlinePrompt,
    onLastEngaged,
    navigate,
    forceStopThread,
    archiveThread,
    handleNewThread,
    openArtifactsModal,
    currentShell,
    startThreadTurn,
    setModelSelection,
    setRuntimeMode,
    setInteractionMode,
    respondToApproval,
    respondToUserInput,
  ]);

  return {
    rootSlotDefs: built.rootSlotDefs,
    rootPods: built.rootPods,
    activeCount,
    waitingCount,
    questionCount,
    activityStale,
    unseenResultCount,
    activeThreadRunning: built.activeThreadRunning,
    hasPendingApproval: built.hasPendingApproval,
    artifactsProject,
    handlers: built.handlers,
  };
}

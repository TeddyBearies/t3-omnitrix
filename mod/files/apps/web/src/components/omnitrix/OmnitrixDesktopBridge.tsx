import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  type DesktopOmnitrixAction,
  type DesktopOmnitrixActiveThread,
  type DesktopOmnitrixFavoriteModel,
  type DesktopOmnitrixMessageSummary,
  type DesktopOmnitrixPendingApproval,
  type DesktopOmnitrixPendingQuestion,
  type DesktopOmnitrixPrSummary,
  type DesktopOmnitrixProjectIcon,
  type DesktopOmnitrixWheelActionSummary,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useSidebarPendingFileDropStore } from "../../sidebarPendingFileDropStore";
import { readComposerDraftPrompt, useComposerDraftStore } from "../../composerDraftStore";
import { toastManager } from "../ui/toast";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { useOmnitrixClipStore } from "./clipboardStore";
import { requestOpenOmnitrixArtifacts } from "./omnitrixArtifactsBus";
import * as Option from "effect/Option";
import { useEffect, useMemo, useRef, useState } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useBrainstormStore } from "../../brainstormStore";
import { newMessageId, newThreadId } from "../../lib/utils";
import {
  applyLocalOmnitrixPatch,
  hydrateOmnitrixFromServerConfig,
  readOmnitrixConfig,
  type OmnitrixServerConfigPatch,
  setOmnitrixConfigSnapshot,
  useOmnitrixConfig,
} from "../../omnitrixConfig";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  readEnhancePromptSettings,
  registerEnhancePromptServerSync,
  resolveEffectiveEnhanceConfig,
} from "../../enhancePromptSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  useProjects,
  useServerConfigs,
  useThreadShell,
  useThreadShells,
} from "../../state/entities";
import { resolveArtifactsScope } from "../artifactScope";
import { useEnvironments, useEnvironmentProviders } from "../../state/environments";
import { useLowestQuotaPercent } from "../usage/UsageHoverPreview";
import { usageReserveEntries, usageReserveEnvironmentsAtom } from "../usage/usageReserveState";
import { orchestrationEnvironment } from "../../state/orchestration";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import {
  getEffectiveMotionStyle,
  patchOmnitrixDialPrefs,
  useOmnitrixDialPrefs,
} from "./omnitrixDialPreferences";
import {
  getOmnitrixWheelActionById,
  getOmnitrixWheelActionsForContext,
  useOmnitrixWheelLoadout,
} from "./omnitrixWheelLoadout";
import {
  resolveDesktopProjectIcon,
  subscribeProjectFaviconData,
  watchProjectIcons,
} from "./projectIconData";
import { useOverlayUsage } from "./useOverlayUsage";
import { providerLogoDataUrl } from "./providerLogoData";
import { buildNotchTurnContent } from "./notchSendAttachments";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { OmnitrixWalkthroughHost } from "../settings/omnitrix/OmnitrixWalkthrough";
import {
  buildNotchThreadSummaries,
  omnitrixConnectionLabel,
  summarizeOmnitrixActivity,
} from "./notchThreadSummary";
import { useTesterNotices } from "../../state/testerNotices";
import { withTesterNotices } from "./notchTesterNotices";
import {
  notchPrefsToOverlayConfig,
  patchOmnitrixNotchPrefs,
  readOmnitrixNotchPrefs,
  useOmnitrixNotchPrefs,
} from "./notchPreferences";
import { openBrainstormForThread } from "~/components/brainstorm/brainstormPopupStore";

export function OmnitrixDesktopBridge() {
  const omnitrixConfig = useOmnitrixConfig();
  const dialPrefs = useOmnitrixDialPrefs();
  const wheelLoadout = useOmnitrixWheelLoadout();
  const {
    usageQuotas,
    usageReserves,
    providerLogo,
    refreshUsage,
    usageRefreshing,
    usageRefreshedAt,
  } = useOverlayUsage();
  const notchPrefs = useOmnitrixNotchPrefs();
  const navigate = useNavigate();
  const openDraft = useNewThreadHandler();
  const openDraftRef = useRef(openDraft);
  openDraftRef.current = openDraft;
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const { shownTarget } = useShownThreadRouteTarget();
  const shownThreadRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const shownThreadRefCurrent = useRef(shownThreadRef);
  shownThreadRefCurrent.current = shownThreadRef;
  const currentShell = useThreadShell(shownThreadRef);
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();
  const providersByEnv = useEnvironmentProviders();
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
  const { environments, presentationById } = useEnvironments();
  const activityConnectionLabel = omnitrixConnectionLabel(
    Array.from(presentationById.values(), (entry) => entry.connection.phase),
  );
  const activity = useMemo(() => summarizeOmnitrixActivity(threads), [threads]);
  const testerNotices = useTesterNotices(localEnvironmentId);
  const projects = useProjects();
  const [faviconVersion, setFaviconVersion] = useState(0);

  const getOmnitrix = useAtomCommand(serverEnvironment.omnitrixConfigGet, {
    reportFailure: false,
  });
  const updateOmnitrix = useAtomCommand(serverEnvironment.omnitrixConfigUpdate, {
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
  const dismissUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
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
  const snoozeThreadMutation = useOrchestrationCommand(threadEnvironment.snooze, {
    reportFailure: false,
  });
  const settleThreadMutation = useOrchestrationCommand(threadEnvironment.settle, {
    reportFailure: false,
  });
  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });

  const [selectedRef, setSelectedRef] = useState<{
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  } | null>(null);
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const unsnoozeThread = useOrchestrationCommand(threadEnvironment.unsnooze, {
    reportFailure: true,
  });

  useEffect(() => {
    return subscribeProjectFaviconData(() => {
      setFaviconVersion((n) => n + 1);
    });
  }, []);

  useEffect(() => watchProjectIcons(projects), [projects]);

  // Hydrate unified server config (modules + dial + notch) once per local environment connection,
  // migrating localStorage watch/notch prefs into the single server config file once if needed.
  useEffect(() => {
    if (!localEnvironmentId) return;
    let active = true;
    void getOmnitrix({ environmentId: localEnvironmentId, input: {} }).then((res) => {
      if (!active || res._tag !== "Success") return;
      hydrateOmnitrixFromServerConfig(localEnvironmentId, res.value.config, (migrationPatch) => {
        void updateOmnitrix({
          environmentId: localEnvironmentId,
          input: { patch: migrationPatch },
        }).then((saved) => {
          if (active && saved._tag === "Success") {
            hydrateOmnitrixFromServerConfig(localEnvironmentId, saved.value.config);
          }
        });
      });
    });
    return () => {
      active = false;
    };
  }, [localEnvironmentId, getOmnitrix, updateOmnitrix]);

  // Persist Prompt Enhancer preference changes (provider, model, presets, context toggles) to the server config.
  useEffect(() => {
    if (!localEnvironmentId) {
      registerEnhancePromptServerSync(null);
      return;
    }
    registerEnhancePromptServerSync((nextPrefs) => {
      void updateOmnitrix({
        environmentId: localEnvironmentId,
        input: {
          patch: {
            promptEnhancer: {
              ...nextPrefs,
              presets: nextPrefs.presets.map((p) => ({
                id: p.id,
                name: p.name,
                creativity: p.creativity,
                style: p.style,
                instructions: p.instructions,
              })),
            },
          },
        },
      }).then((saved) => {
        if (saved._tag === "Success") {
          setOmnitrixConfigSnapshot(saved.value.config);
        }
      });
    });
    return () => {
      registerEnhancePromptServerSync(null);
    };
  }, [localEnvironmentId, updateOmnitrix]);

  // Sync overlay configuration directly to Electron's native Notch, System Dial & Quick-Chat manager.
  useEffect(() => {
    const bridge = window.desktopBridge?.omnitrix;
    if (!bridge) return;
    const systemReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const motionStyle = getEffectiveMotionStyle(dialPrefs, systemReduced);
    void bridge.syncConfig({
      notchEnabled: omnitrixConfig.modules.notchHud.enabled,
      hideNotchInFullscreen: omnitrixConfig.modules.notchHud.hideInFullscreen,
      notchUrgentPeekInFullscreen: dialPrefs.notchUrgentPeekInFullscreen,
      notchAutoPeekOnWaiting: dialPrefs.notchAutoPeekOnWaiting,
      notchAutoPeekOnFinished: dialPrefs.notchAutoPeekOnFinished,
      notchScreenShareStealth: omnitrixConfig.modules.notchHud.screenShareStealth,
      quickChatEnabled: omnitrixConfig.modules.quickChat.enabled,
      quickChatHotkey: omnitrixConfig.modules.quickChat.hotkey,
      quickChatScreenShareStealth: omnitrixConfig.modules.quickChat.screenShareStealth,
      motionStyle,
      dialEnabled: omnitrixConfig.modules.flyingWatch.enabled,
      dialPinned: dialPrefs.dialPinned,
      dialVisibility: dialPrefs.dialVisibility,
      dialHotkey: dialPrefs.dialHotkey,
      dialSize: dialPrefs.dialSize,
      dialOpacity: dialPrefs.dialOpacity,
      notchClipboard: dialPrefs.notchClipboard,
      dialClipboard: dialPrefs.dialClipboard,
      dialFileDrop: dialPrefs.dialFileDrop,
      globalHotkeysEnabled: dialPrefs.globalHotkeysEnabled,
      ...notchPrefsToOverlayConfig(notchPrefs),
    });
  }, [omnitrixConfig, dialPrefs, notchPrefs]);

  const activeThreads = useMemo(
    () =>
      threads
        .filter((t) => !t.archivedAt && !t.delegatedFrom)
        .toSorted((a, b) => {
          const aWait = a.hasPendingApprovals || a.hasPendingUserInput ? 0 : 1;
          const bWait = b.hasPendingApprovals || b.hasPendingUserInput ? 0 : 1;
          if (aWait !== bWait) return aWait - bWait;
          const aRun = threadRuntimeIsActive(a.runtime) ? 0 : 1;
          const bRun = threadRuntimeIsActive(b.runtime) ? 0 : 1;
          if (aRun !== bRun) return aRun - bRun;
          return b.updatedAt.localeCompare(a.updatedAt);
        }),
    [threads],
  );

  const effectiveSelected = useMemo(() => {
    if (
      selectedRef &&
      activeThreads.some(
        (t) => t.environmentId === selectedRef.environmentId && t.id === selectedRef.threadId,
      )
    ) {
      return selectedRef;
    }
    const first = activeThreads[0];
    return first ? { environmentId: first.environmentId, threadId: first.id } : null;
  }, [selectedRef, activeThreads]);

  const selectedThreadState = useEnvironmentThread(
    effectiveSelected?.environmentId ?? null,
    effectiveSelected?.threadId ?? null,
  );

  const topApprovalThread = useMemo(
    () => activeThreads.find((t) => Boolean(t.hasPendingApprovals)) ?? null,
    [activeThreads],
  );
  const topApprovalState = useEnvironmentThread(
    topApprovalThread?.environmentId ?? null,
    topApprovalThread?.id ?? null,
  );
  const topPendingApproval = useMemo<DesktopOmnitrixPendingApproval | null>(() => {
    if (!topApprovalThread || !Option.isSome(topApprovalState.data)) return null;
    const first = derivePendingThreadRequests(topApprovalState.data.value).approvals[0];
    if (!first) return null;
    return {
      environmentId: topApprovalThread.environmentId,
      threadId: topApprovalThread.id,
      threadTitle: topApprovalThread.title || "Waiting thread",
      requestId: first.requestId,
      summary: first.detail ?? first.reason ?? first.requestKind ?? "Approval required",
      requestKind: first.requestKind,
      detail: first.detail ?? null,
      reason: first.reason ?? null,
      canAllowForSession:
        !first.options || first.options.some((opt) => opt.decision === "acceptForSession"),
      responseCapability: first.responseCapability,
    };
  }, [topApprovalThread, topApprovalState.data]);

  const topQuestionThread = useMemo(
    () => activeThreads.find((t) => Boolean(t.hasPendingUserInput)) ?? null,
    [activeThreads],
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
      responseCapability: first.responseCapability === "not_resumable" ? "not_resumable" : "live",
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

  const activeThreadSnapshot = useMemo<DesktopOmnitrixActiveThread | null>(() => {
    const shell =
      currentShell ??
      (effectiveSelected
        ? activeThreads.find(
            (t) =>
              t.environmentId === effectiveSelected.environmentId &&
              t.id === effectiveSelected.threadId,
          )
        : null) ??
      null;
    if (!shell) return null;
    return {
      environmentId: shell.environmentId,
      threadId: shell.id,
      title: shell.title || "Untitled thread",
      isRunning: threadRuntimeIsActive(shell.runtime),
      modelSelection: shell.modelSelection
        ? {
            instanceId: shell.modelSelection.instanceId,
            model: shell.modelSelection.model,
          }
        : null,
      runtimeMode: shell.runtimeMode ?? null,
      interactionMode: shell.interactionMode ?? "default",
    };
  }, [currentShell, effectiveSelected, activeThreads]);

  const hasArtifactsProject = useMemo(() => {
    const match = projects.find(
      (p) => p.environmentId === currentShell?.environmentId && p.id === currentShell.projectId,
    );
    return Boolean(
      match &&
      resolveArtifactsScope(
        match,
        currentShell,
        serverConfigs.get(match.environmentId)?.scratchWorkspaceRoot,
      ),
    );
  }, [projects, currentShell, serverConfigs]);

  const dropTargetSnapshot = useMemo(() => {
    if (currentShell) {
      return {
        environmentId: currentShell.environmentId,
        threadId: currentShell.id,
        title: currentShell.title || "Current thread",
      };
    }
    const recent = activeThreads.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (recent) {
      return {
        environmentId: recent.environmentId,
        threadId: recent.id,
        title: recent.title || "Untitled thread",
      };
    }
    return null;
  }, [currentShell, activeThreads]);

  const projectInfoMap = useMemo(() => {
    // faviconVersion intentionally re-reads cached data URLs as favicons finish loading.
    void faviconVersion;
    const map = new Map<
      string,
      { readonly name: string; readonly icon: DesktopOmnitrixProjectIcon }
    >();
    for (const p of projects) {
      map.set(`${p.environmentId}::${p.id}`, {
        name: p.title,
        icon: resolveDesktopProjectIcon(p),
      });
    }
    return map;
  }, [projects, faviconVersion]);

  const wheelActionsSummary = useMemo((): ReadonlyArray<DesktopOmnitrixWheelActionSummary> => {
    const mapAction = (
      a: ReturnType<typeof getOmnitrixWheelActionsForContext>[number],
    ): DesktopOmnitrixWheelActionSummary => {
      const customBranch = a.id.startsWith("custom-branch:")
        ? wheelLoadout.customBranches.find((b) => b.id === a.id)
        : undefined;
      const children = customBranch
        ? customBranch.childIds
            .map((childId) => getOmnitrixWheelActionById(childId, wheelLoadout))
            .filter((child): child is NonNullable<typeof child> => child !== null)
            .map((child) => ({
              id: child.id,
              label: child.label,
              category: child.category,
              kind: child.kind,
              description: child.description,
              glyphId: child.glyphId,
              ...(child.slashCommand ? { slashCommand: child.slashCommand } : {}),
            }))
        : undefined;
      return {
        id: a.id,
        label: a.label,
        category: a.category,
        kind: a.kind,
        description: a.description,
        glyphId: a.glyphId,
        ...(a.slashCommand ? { slashCommand: a.slashCommand } : {}),
        ...(children && children.length > 0 ? { children } : {}),
      };
    };
    return getOmnitrixWheelActionsForContext(wheelLoadout, {
      waitingCount: activity.waitingCount,
      activeThreadRunning: activity.activeCount > 0,
      hasPendingApproval: activity.waitingCount > 0,
    }).map(mapAction);
  }, [wheelLoadout, activity.waitingCount, activity.activeCount]);

  const overlayState = useMemo(() => {
    // Extract pending approval, question, & latest activity for the selected thread when loaded.
    let selectedApproval: { id: string; summary: string } | null = null;
    let selectedPendingApproval: DesktopOmnitrixPendingApproval | null = null;
    let selectedPendingUserInput: DesktopOmnitrixPendingQuestion | null = null;
    let selectedActivity: string | null = null;
    if (effectiveSelected && Option.isSome(selectedThreadState.data)) {
      const projection = selectedThreadState.data.value;
      const pending = derivePendingThreadRequests(projection);
      const selectedShell = activeThreads.find(
        (t) =>
          t.environmentId === effectiveSelected.environmentId &&
          t.id === effectiveSelected.threadId,
      );
      const selectedTitle = selectedShell?.title || "Waiting thread";
      const topApproval = pending.approvals[0];
      if (topApproval) {
        const summary =
          topApproval.detail ??
          topApproval.reason ??
          topApproval.requestKind ??
          "Approval requested";
        selectedApproval = {
          id: topApproval.requestId,
          summary,
        };
        selectedPendingApproval = {
          environmentId: effectiveSelected.environmentId,
          threadId: effectiveSelected.threadId,
          threadTitle: selectedTitle,
          requestId: topApproval.requestId,
          summary,
          requestKind: topApproval.requestKind,
          detail: topApproval.detail ?? null,
          reason: topApproval.reason ?? null,
          canAllowForSession:
            !topApproval.options ||
            topApproval.options.some((opt) => opt.decision === "acceptForSession"),
          responseCapability: topApproval.responseCapability,
        };
      }
      const topInput = pending.userInputs[0];
      if (topInput && topInput.questions.length > 0) {
        selectedPendingUserInput = {
          environmentId: effectiveSelected.environmentId,
          threadId: effectiveSelected.threadId,
          threadTitle: selectedTitle,
          requestId: topInput.requestId,
          responseCapability:
            topInput.responseCapability === "not_resumable" ? "not_resumable" : "live",
          dismissible: topInput.dismissible,
          questions: topInput.questions.map((q) => ({
            id: q.id,
            header: q.header,
            question: q.question,
            multiSelect: q.multiSelect,
            ...(q.allowCustomAnswer !== undefined
              ? { allowCustomAnswer: q.allowCustomAnswer }
              : {}),
            ...(q.required !== undefined ? { required: q.required } : {}),
            ...(q.initialAnswer !== undefined ? { initialAnswer: q.initialAnswer } : {}),
            options: q.options.map((opt) => ({
              label: opt.label,
              description: opt.description,
              ...(opt.value !== undefined ? { value: opt.value } : {}),
            })),
          })),
          answerableFromDial:
            topInput.responseCapability !== "not_resumable" &&
            topInput.questions.every((q) => !q.multiSelect && q.options.length > 0),
        };
      }
      const lastItem = projection.turnItems.at(-1);
      if (lastItem) {
        if (lastItem.type === "file_change") selectedActivity = "Editing files";
        else if (lastItem.type === "command_execution") selectedActivity = "Running command";
        else if (lastItem.type === "web_search") selectedActivity = "Searching web";
        else if (lastItem.type === "file_search") selectedActivity = "Searching codebase";
        else if (lastItem.type === "reasoning") selectedActivity = "Reasoning";
      }
    }

    const prSeen = new Set<string>();
    const pullRequests: DesktopOmnitrixPrSummary[] = [];

    const threadSummaries = activeThreads.slice(0, 20).map((t) => {
      const isWaiting = Boolean(t.hasPendingApprovals || t.hasPendingUserInput);
      const isRunning = threadRuntimeIsActive(t.runtime);
      const isError = t.latestRun?.status === "failed";
      const status: "running" | "waiting" | "idle" | "error" = isWaiting
        ? "waiting"
        : isRunning
          ? "running"
          : isError
            ? "error"
            : "idle";

      for (const pr of t.pullRequests ?? []) {
        const key = `${pr.repository}#${pr.number}`;
        if (!prSeen.has(key) && pr.source !== "stack-dismissed") {
          prSeen.add(key);
          pullRequests.push({
            number: pr.number,
            title: t.title || `PR #${pr.number}`,
            repository: pr.repository,
            url: pr.url,
            checksState: "none",
            threadEnvironmentId: t.environmentId,
            threadId: t.id,
          });
        }
      }

      const isSelectedThread =
        effectiveSelected?.environmentId === t.environmentId &&
        effectiveSelected?.threadId === t.id;
      const projInfo = projectInfoMap.get(`${t.environmentId}::${t.projectId}`);

      return {
        id: t.id,
        environmentId: t.environmentId,
        projectId: t.projectId,
        projectName: projInfo?.name ?? "Workspace",
        projectIcon: projInfo?.icon ?? null,
        providerLogo: providerLogo(
          t.environmentId,
          t.runtime?.providerInstanceId ?? t.modelSelection.instanceId,
        ),
        title: t.title || "Untitled thread",
        status,
        updatedAt: t.updatedAt,
        branch: t.branch ?? null,
        currentActivity: isSelectedThread && isRunning ? selectedActivity : null,
        pendingRequestId:
          isSelectedThread && t.hasPendingApprovals ? (selectedApproval?.id ?? null) : null,
        pendingRequestKind: t.hasPendingApprovals
          ? ("approval" as const)
          : t.hasPendingUserInput
            ? ("user_input" as const)
            : null,
        pendingRequestSummary:
          isSelectedThread && t.hasPendingApprovals
            ? (selectedApproval?.summary ?? "Needs approval")
            : t.hasPendingUserInput
              ? "Waiting for answer"
              : null,
      };
    });

    const projectSummaries = projects.slice(0, 25).map((p) => {
      const projInfo = projectInfoMap.get(`${p.environmentId}::${p.id}`);
      return {
        id: p.id,
        environmentId: p.environmentId,
        name: p.title,
        cwd: p.workspaceRoot,
        icon: projInfo?.icon ?? null,
      };
    });

    let selectedThreadPayload: {
      readonly environmentId: string;
      readonly threadId: string;
      readonly title: string;
      readonly status: "running" | "waiting" | "idle" | "error";
      readonly messages: ReadonlyArray<DesktopOmnitrixMessageSummary>;
      readonly pendingApproval?: DesktopOmnitrixPendingApproval | null;
      readonly pendingUserInput?: DesktopOmnitrixPendingQuestion | null;
    } | null = null;

    if (effectiveSelected) {
      const shell = activeThreads.find(
        (t) =>
          t.environmentId === effectiveSelected.environmentId &&
          t.id === effectiveSelected.threadId,
      );
      const messages: DesktopOmnitrixMessageSummary[] = [];
      if (Option.isSome(selectedThreadState.data)) {
        for (const item of selectedThreadState.data.value.turnItems) {
          if (item.type === "user_message" && "text" in item && typeof item.text === "string") {
            messages.push({ id: item.messageId, role: "user", text: item.text });
          } else if (
            item.type === "assistant_message" &&
            "text" in item &&
            typeof item.text === "string"
          ) {
            messages.push({ id: item.id, role: "assistant", text: item.text });
          }
        }
      }
      const summaryMatch = threadSummaries.find(
        (t) =>
          t.environmentId === effectiveSelected.environmentId &&
          t.id === effectiveSelected.threadId,
      );
      selectedThreadPayload = {
        environmentId: effectiveSelected.environmentId,
        threadId: effectiveSelected.threadId,
        title: shell?.title || "Untitled thread",
        status: summaryMatch?.status ?? "idle",
        messages: messages.slice(-24),
        pendingApproval: selectedPendingApproval,
        pendingUserInput: selectedPendingUserInput,
      };
    }

    // The notch lists only what matters now; the watch keeps its own list above.
    const selectedQuestionFirst = selectedPendingUserInput?.questions[0];
    const selectedQuestionSummary = selectedQuestionFirst
      ? selectedQuestionFirst.question || selectedQuestionFirst.header
      : null;
    const notch = buildNotchThreadSummaries(
      threads,
      {
        now: Date.now(),
        project: (environmentId, projectId) => projectInfoMap.get(`${environmentId}::${projectId}`),
        providerLogo: (t) =>
          providerLogo(t.environmentId, t.runtime?.providerInstanceId ?? t.providerInstanceId),
        selected: effectiveSelected
          ? {
              environmentId: effectiveSelected.environmentId,
              threadId: effectiveSelected.threadId,
              activity: selectedActivity,
              approvalId: selectedApproval?.id ?? null,
              approvalSummary: selectedApproval?.summary ?? null,
              questionId: selectedPendingUserInput?.requestId ?? null,
              questionSummary: selectedQuestionSummary,
            }
          : null,
      },
      true,
    );

    return {
      ...activity,
      activityStale: activityConnectionLabel !== null,
      activityConnectionLabel,
      threads: threadSummaries,
      projects: projectSummaries,
      pullRequests,
      usageQuotas,
      usageReserves,
      usageRefreshing,
      usageRefreshedAt,
      wheelActions: wheelActionsSummary,
      wheelLoadout: {
        activeIds: wheelLoadout.activeIds,
        customSlashActions: wheelLoadout.customSlashActions,
        customBranches: wheelLoadout.customBranches,
        contextOverrides: wheelLoadout.contextOverrides,
      },
      activeThread: activeThreadSnapshot,
      favoriteModels,
      topPendingApproval,
      topPendingQuestion,
      quotaBadge,
      manageReserves,
      hasArtifactsProject,
      dropTarget: dropTargetSnapshot,
      selectedThread: selectedThreadPayload,
      notchThreads: withTesterNotices(notch.threads, testerNotices, localEnvironmentId, Date.now()),
      notchHiddenCount: notch.hiddenCount,
    };
  }, [
    threads,
    testerNotices,
    localEnvironmentId,
    activeThreads,
    projects,
    projectInfoMap,
    effectiveSelected,
    selectedThreadState.data,
    usageQuotas,
    usageReserves,
    usageRefreshing,
    usageRefreshedAt,
    providerLogo,
    wheelActionsSummary,
    wheelLoadout,
    activeThreadSnapshot,
    favoriteModels,
    topPendingApproval,
    topPendingQuestion,
    quotaBadge,
    manageReserves,
    hasArtifactsProject,
    dropTargetSnapshot,
    activity,
    activityConnectionLabel,
  ]);

  // Push live state to Electron overlays (throttled cleanly by React memoization).
  useEffect(() => {
    const bridge = window.desktopBridge?.omnitrix;
    if (!bridge) return;
    void bridge.syncState(overlayState);
  }, [overlayState]);

  const threadsRef = useRef(activeThreads);
  threadsRef.current = activeThreads;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const environmentsRef = useRef(environments);
  environmentsRef.current = environments;
  const wheelLoadoutRef = useRef(wheelLoadout);
  wheelLoadoutRef.current = wheelLoadout;

  useEffect(() => {
    const bridge = window.desktopBridge?.omnitrix;
    if (!bridge) return;
    void bridge
      .listClips?.()
      .then((clips) => useOmnitrixClipStore.setState({ clips }))
      .catch(() => undefined);
    return bridge.onAction((action: DesktopOmnitrixAction) => {
      if (action.type === "open-settings") {
        void navigate({ to: "/settings/omnitrix" });
        return;
      }
      if (action.type === "open-model-settings") {
        void navigate({ to: "/settings" });
        return;
      }
      if (action.type === "open-new-thread-page") {
        void navigate({ to: "/new" });
        return;
      }
      if (action.type === "open-artifacts") {
        requestOpenOmnitrixArtifacts();
        return;
      }
      if (action.type === "open-brainstorm") {
        const threadRef = shownThreadRefCurrent.current;
        if (threadRef && readOmnitrixConfig().modules.brainstorm.enabled) {
          openBrainstormForThread(threadRef);
        }
        return;
      }
      if (action.type === "disable-watch") {
        const patch: OmnitrixServerConfigPatch = { modules: { flyingWatch: { enabled: false } } };
        applyLocalOmnitrixPatch(patch);
        if (localEnvironmentId) {
          void updateOmnitrix({ environmentId: localEnvironmentId, input: { patch } }).then(
            (res) => {
              if (res._tag === "Success") setOmnitrixConfigSnapshot(res.value.config);
            },
          );
        }
        return;
      }
      if (action.type === "add-project") {
        openCommandPalette({ open: "add-project" });
        return;
      }
      if (action.type === "open-pull-requests") {
        void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() });
        return;
      }
      if (action.type === "open-usage") {
        void navigate({
          to: "/usage",
          search: { metric: "limits" },
          ...(action.manage ? { hash: "active-usage-limits" } : {}),
        });
        return;
      }
      if (action.type === "refresh-usage") {
        refreshUsage(action.manual === true);
        return;
      }
      if (action.type === "focus-thread") {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams({
            environmentId: action.environmentId as EnvironmentId,
            threadId: action.threadId as ThreadId,
          }),
        });
        return;
      }
      if (action.type === "select-thread") {
        setSelectedRef({
          environmentId: action.environmentId as EnvironmentId,
          threadId: action.threadId as ThreadId,
        });
        return;
      }
      if (action.type === "enhance-prompt" && action.requestId) {
        const requestId = action.requestId;
        void (async () => {
          try {
            const prefs = readEnhancePromptSettings();
            const effective = resolveEffectiveEnhanceConfig(prefs);
            const result = await runAtomCommand(
              appAtomRegistry,
              serverEnvironment.enhancePrompt,
              {
                environmentId: action.environmentId as EnvironmentId,
                input: {
                  prompt: action.prompt,
                  creativity: effective.creativity,
                  style: effective.style,
                  allowFallback: prefs.allowFallback,
                  includeWorkspaceContext: prefs.includeWorkspaceContext,
                  includeClarifications: false,
                  ...(effective.customInstructions
                    ? { customInstructions: effective.customInstructions }
                    : {}),
                  ...(prefs.preferredInstanceId
                    ? { preferredInstanceId: ProviderInstanceId.make(prefs.preferredInstanceId) }
                    : {}),
                  ...(prefs.preferredModel ? { preferredModel: prefs.preferredModel } : {}),
                  ...(action.projectId ? { projectId: ProjectId.make(action.projectId) } : {}),
                  ...(action.threadTitle ? { context: { threadTitle: action.threadTitle } } : {}),
                },
              },
              { reportFailure: false },
            );
            if (result._tag !== "Success") {
              const err = squashAtomCommandFailure(result);
              bridge.completePromptEnhance?.(requestId, {
                ok: false,
                error: err instanceof Error ? err.message : "Could not enhance prompt.",
              });
              return;
            }
            bridge.completePromptEnhance?.(requestId, {
              ok: true,
              text: result.value.text,
              model: result.value.model,
            });
          } catch (error) {
            bridge.completePromptEnhance?.(requestId, {
              ok: false,
              error: error instanceof Error ? error.message : "Could not enhance prompt.",
            });
          }
        })();
        return;
      }
      if (action.type === "approve-request") {
        void respondToApproval({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            requestId: action.requestId as RuntimeRequestId,
            decision: action.decision,
          },
        });
        return;
      }
      if (action.type === "respond-user-input") {
        void respondToUserInput({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            requestId: action.requestId as RuntimeRequestId,
            answers: action.answers,
          },
        });
        return;
      }
      if (action.type === "dismiss-user-input") {
        void dismissUserInput({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            requestId: action.requestId as RuntimeRequestId,
          },
        });
        return;
      }
      if (action.type === "stop-thread") {
        void forceStopThread({
          environmentId: action.environmentId as EnvironmentId,
          input: { threadId: action.threadId as ThreadId },
        });
        return;
      }
      if (action.type === "archive-thread") {
        void archiveThread({
          environmentId: action.environmentId as EnvironmentId,
          input: { threadId: action.threadId as ThreadId },
        });
        return;
      }
      if (action.type === "set-model-selection") {
        void setModelSelection({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            modelSelection: action.modelSelection as ModelSelection,
          },
        });
        return;
      }
      if (action.type === "set-runtime-mode") {
        void setRuntimeMode({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            runtimeMode: action.runtimeMode,
          },
        });
        return;
      }
      if (action.type === "set-interaction-mode") {
        void setInteractionMode({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            interactionMode: action.interactionMode,
          },
        });
        return;
      }
      if (action.type === "new-thread-in-project") {
        const project = projectsRef.current.find(
          (p) => p.environmentId === action.environmentId && p.id === action.projectId,
        );
        if (!project) return;
        void openDraftRef
          .current(scopeProjectRef(project.environmentId, project.id))
          .then((draft) => {
            if (draft && action.modelSelection) {
              useComposerDraftStore
                .getState()
                .setModelSelection(draft.draftId, action.modelSelection as ModelSelection);
            }
          });
        return;
      }
      if (action.type === "snooze-thread") {
        if (action.minutes === 0) {
          void unsnoozeThread({
            environmentId: action.environmentId as EnvironmentId,
            input: { threadId: action.threadId as ThreadId, reason: "user" },
          });
          return;
        }
        const snoozedUntil = new Date(
          Date.now() + Math.max(5, action.minutes || 30) * 60_000,
        ).toISOString();
        void snoozeThreadMutation({
          environmentId: action.environmentId as EnvironmentId,
          input: {
            threadId: action.threadId as ThreadId,
            snoozedUntil,
          },
        });
        return;
      }
      if (action.type === "mark-thread-seen") {
        void visitThread({
          environmentId: action.environmentId as EnvironmentId,
          input: { threadId: action.threadId as ThreadId, visitedAt: new Date().toISOString() },
        });
        return;
      }
      const persistOverlayPatch = (patch: OmnitrixServerConfigPatch) => {
        if (!localEnvironmentId) return;
        void updateOmnitrix({ environmentId: localEnvironmentId, input: { patch } }).then((res) => {
          if (res._tag === "Success") {
            hydrateOmnitrixFromServerConfig(localEnvironmentId, res.value.config);
          }
        });
      };
      if (action.type === "pin-notch-thread") {
        const pinned = new Set(readOmnitrixNotchPrefs().pinnedThreads);
        if (action.pinned) pinned.add(action.key);
        else pinned.delete(action.key);
        const pinnedThreads = [...pinned];
        patchOmnitrixNotchPrefs({ pinnedThreads });
        persistOverlayPatch({ notch: { pinnedThreads } });
        return;
      }
      if (action.type === "set-notch-chat-height") {
        const chatHeight = patchOmnitrixNotchPrefs({ chatHeight: action.height }).chatHeight;
        persistOverlayPatch({ notch: { chatHeight } });
        return;
      }
      if (action.type === "set-notch-clip-view") {
        const clipView = patchOmnitrixNotchPrefs({ clipView: action.view }).clipView;
        persistOverlayPatch({ notch: { clipView } });
        return;
      }
      if (action.type === "settle-thread") {
        void settleThreadMutation({
          environmentId: action.environmentId as EnvironmentId,
          input: { threadId: action.threadId as ThreadId },
        });
        return;
      }
      if (action.type === "toggle-dial-pin") {
        patchOmnitrixDialPrefs({ dialPinned: action.pinned });
        persistOverlayPatch({ dial: { dialPinned: action.pinned } });
        return;
      }
      if (action.type === "set-clipboard") {
        const dialPatch =
          action.surface === "notch"
            ? { notchClipboard: action.enabled }
            : { dialClipboard: action.enabled };
        patchOmnitrixDialPrefs(dialPatch);
        persistOverlayPatch({ dial: dialPatch });
        return;
      }
      if (action.type === "clipboard-history") {
        useOmnitrixClipStore.setState({ clips: action.clips });
        return;
      }
      if (action.type === "attach-clips") {
        void (async () => {
          const contents = await bridge.readClips?.(action.ids);
          const files = (contents?.files ?? []).map(
            (file) => new File([new Uint8Array(file.data)], file.name, { type: file.mimeType }),
          );
          const text = [action.draftText, ...(contents?.texts ?? [])].filter(Boolean).join("\n\n");
          if (files.length + (contents?.texts.length ?? 0) !== new Set(action.ids).size)
            throw new Error("These clips are no longer available.");
          const destination = action.targetThreadId
            ? threadsRef.current.find(
                (t) =>
                  t.environmentId === action.targetEnvironmentId && t.id === action.targetThreadId,
              )
            : null;
          if (action.targetThreadId && !destination)
            throw new Error(
              "This thread is no longer available. Choose another thread from Clips.",
            );
          const openWithFiles = async (
            ref: ReturnType<typeof scopeThreadRef>,
            show: () => Promise<unknown>,
          ) => {
            if (!files.length) {
              await show();
              return;
            }
            const store = useSidebarPendingFileDropStore.getState();
            const { promise, resolve } = Promise.withResolvers<number>();
            const pendingId = store.queuePendingFileDrop({
              threadRef: ref,
              files,
              onAttached: resolve,
            });
            const timeout = window.setTimeout(() => resolve(0), 24_000);
            try {
              const [, attached] = await Promise.all([show(), promise]);
              if (attached !== files.length) {
                throw new Error(
                  "The draft couldn’t accept all the attachments. Check the draft or choose another thread from Clips.",
                );
              }
            } finally {
              window.clearTimeout(timeout);
              store.clearPendingFileDrop(pendingId);
            }
          };
          if (destination) {
            const ref = scopeThreadRef(destination.environmentId, destination.id);
            await openWithFiles(ref, () =>
              navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(ref),
              }),
            );
            const earlier = readComposerDraftPrompt(ref) ?? "";
            if (text && text !== earlier)
              useComposerDraftStore
                .getState()
                .setPrompt(ref, [earlier, text].filter(Boolean).join("\n\n"));
            return;
          }
          const recentThread = threadsRef.current[0];
          const project =
            (action.targetProjectId
              ? projectsRef.current.find(
                  (p) =>
                    p.environmentId === action.targetEnvironmentId &&
                    p.id === action.targetProjectId,
                )
              : undefined) ??
            (recentThread
              ? projectsRef.current.find(
                  (p) =>
                    p.environmentId === recentThread.environmentId &&
                    p.id === recentThread.projectId,
                )
              : undefined) ??
            projectsRef.current[0];
          if (!project) throw new Error("Choose an available project to start a draft.");
          const draft = await openDraftRef.current(
            scopeProjectRef(project.environmentId, project.id),
          );
          if (!draft) throw new Error("Couldn’t open the draft. Your clips are still available.");
          const draftRef = scopeThreadRef(project.environmentId, draft.threadId);
          await openWithFiles(draftRef, async () => undefined);
          const earlier = readComposerDraftPrompt(draft.draftId) ?? "";
          if (text && earlier !== text)
            useComposerDraftStore
              .getState()
              .setPrompt(draft.draftId, [earlier, text].filter(Boolean).join("\n\n"));
        })().then(
          () => {
            if (action.requestId) bridge.completeClipAttachment?.(action.requestId, true);
          },
          (error: unknown) => {
            if (action.requestId) bridge.completeClipAttachment?.(action.requestId, false);
            toastManager.add({
              type: "error",
              title: "Couldn’t attach clips to the draft",
              description:
                error instanceof Error
                  ? error.message
                  : "Try choosing another destination in Clips.",
            });
          },
        );
        return;
      }
      if (action.type === "drop-files") {
        // The overlay read the bytes (this renderer cannot read arbitrary paths), so rebuild real Files
        // and hand them to the target thread's composer the same way a sidebar drop does.
        const files = action.files.map(
          (file) => new File([new Uint8Array(file.data)], file.name, { type: file.mimeType }),
        );
        if (files.length === 0) return;
        const queueFor = (environmentId: EnvironmentId, threadId: ThreadId) =>
          useSidebarPendingFileDropStore.getState().queuePendingFileDrop({
            threadRef: scopeThreadRef(environmentId, threadId),
            files,
          });
        if (!action.targetThreadId) {
          // Dropped on "+ New": open a draft in the most recent project and attach there.
          const recent = threadsRef.current[0];
          const project =
            projectsRef.current.find(
              (p) => p.id === recent?.projectId && p.environmentId === recent.environmentId,
            ) ?? projectsRef.current[0];
          if (!project) return;
          void openDraftRef
            .current(scopeProjectRef(project.environmentId, project.id))
            .then((draft) => {
              if (draft) queueFor(project.environmentId, draft.threadId);
            });
          return;
        }
        const target = {
          environmentId: action.targetEnvironmentId as EnvironmentId,
          threadId: action.targetThreadId as ThreadId,
        };
        queueFor(target.environmentId, target.threadId);
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(target),
        });
        return;
      }
      if (action.type === "toggle-notch") {
        const patch = { modules: { notchHud: { enabled: action.enabled } } };
        applyLocalOmnitrixPatch(patch);
        if (localEnvironmentId) {
          void updateOmnitrix({ environmentId: localEnvironmentId, input: { patch } }).then(
            (res) => {
              if (res._tag === "Success") setOmnitrixConfigSnapshot(res.value.config);
            },
          );
        }
        return;
      }
      // The notch waits on `requestId` (send-message / create-thread with clips); report how it went.
      const completeNotchSend = (requestId: string | undefined, ok: boolean, error?: unknown) => {
        if (requestId) bridge.completeClipAttachment?.(requestId, ok);
        if (!ok && error instanceof Error) {
          toastManager.add({
            type: "error",
            title: "Couldn’t send from the notch",
            description: error.message,
          });
        }
      };
      const notchTurnContent = (
        environmentId: EnvironmentId,
        text: string,
        clipIds: ReadonlyArray<string> | undefined,
        draftTarget: ReturnType<typeof scopeThreadRef>,
      ) =>
        buildNotchTurnContent({
          readClips: bridge.readClips,
          clipIds: clipIds ?? [],
          text,
          environmentId,
          supportsAttachmentUploads:
            environmentsRef.current.find((entry) => entry.environmentId === environmentId)
              ?.serverConfig != null,
          draftTarget,
        });
      if (action.type === "send-message") {
        const shell = threadsRef.current.find(
          (t) => t.environmentId === action.environmentId && t.id === action.threadId,
        );
        if (!shell) {
          completeNotchSend(action.requestId, false);
          return;
        }
        void (async () => {
          const content = await notchTurnContent(
            shell.environmentId,
            action.text,
            action.clipIds,
            scopeThreadRef(shell.environmentId, shell.id),
          );
          const result = await startThreadTurn({
            environmentId: shell.environmentId,
            input: {
              commandId: CommandId.make(action.replyId),
              threadId: shell.id,
              message: {
                messageId: MessageId.make(action.replyId),
                role: "user",
                text: content.text || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
                attachments: content.attachments,
              },
              modelSelection: shell.modelSelection,
              runtimeMode: shell.runtimeMode,
              interactionMode: shell.interactionMode ?? "default",
            },
          });
          if (result._tag !== "Success") throw new Error("T3 didn’t accept the message.");
        })().then(
          () => completeNotchSend(action.requestId, true),
          (error: unknown) => completeNotchSend(action.requestId, false, error),
        );
        return;
      }
      if (action.type === "create-thread") {
        const project = projectsRef.current.find(
          (p) => p.environmentId === action.environmentId && p.id === action.projectId,
        );
        if (!project) {
          completeNotchSend(action.requestId, false);
          return;
        }
        const projectRef = scopeProjectRef(project.environmentId, project.id);
        const text = action.text.trim();
        const hasClips = (action.clipIds?.length ?? 0) > 0;
        // Borrow the model and modes from the latest thread here, else from any latest thread.
        const template =
          threadsRef.current.find(
            (t) => t.environmentId === project.environmentId && t.projectId === project.id,
          ) ?? threadsRef.current.find((t) => t.environmentId === project.environmentId);
        if ((!text && !hasClips) || !template) {
          void openDraftRef.current(projectRef, text ? { prompt: text } : {});
          completeNotchSend(action.requestId, Boolean(text) && !hasClips);
          return;
        }
        const threadId = newThreadId();
        void (async () => {
          const content = await notchTurnContent(
            project.environmentId,
            text,
            action.clipIds,
            scopeThreadRef(project.environmentId, threadId),
          );
          const createdAt = new Date().toISOString();
          const title = (content.text || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT).slice(0, 60);
          const interactionMode = template.interactionMode ?? "default";
          const result = await startThreadTurn({
            environmentId: project.environmentId,
            input: {
              threadId,
              message: {
                messageId: newMessageId(),
                role: "user",
                text: content.text || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
                attachments: content.attachments,
              },
              modelSelection: template.modelSelection,
              titleSeed: title,
              runtimeMode: template.runtimeMode,
              interactionMode,
              bootstrap: {
                createThread: {
                  projectId: project.id,
                  title,
                  modelSelection: template.modelSelection,
                  runtimeMode: template.runtimeMode,
                  interactionMode,
                  branch: null,
                  worktreePath: null,
                  createdAt,
                },
              },
              createdAt,
            },
          });
          if (result._tag !== "Success") {
            // Keep what was typed: without clips, open a draft holding it; with clips the notch keeps them.
            if (!hasClips) void openDraftRef.current(projectRef, { prompt: text });
            throw new Error("T3 couldn’t start the thread.");
          }
          setSelectedRef({ environmentId: project.environmentId, threadId });
        })().then(
          () => completeNotchSend(action.requestId, true),
          (error: unknown) => completeNotchSend(action.requestId, false, error),
        );
        return;
      }
      if (action.type === "fire-wheel-action") {
        const focusThread = (t: (typeof threadsRef.current)[number]) =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams({
              environmentId: t.environmentId,
              threadId: t.id,
            }),
          });
        if (action.actionId === "new-thread") {
          openCommandPalette({ open: "new-thread-in" });
        } else if (action.actionId === "command-palette") {
          openCommandPalette();
        } else if (action.actionId === "next-waiting" || action.actionId === "approvals") {
          const waiting = threadsRef.current.find(
            (t) => t.hasPendingApprovals || t.hasPendingUserInput,
          );
          if (waiting) focusThread(waiting);
        } else if (action.actionId === "stop-run") {
          const running = threadsRef.current.find((t) => threadRuntimeIsActive(t.runtime));
          if (running) {
            void forceStopThread({
              environmentId: running.environmentId,
              input: { threadId: running.id },
            });
          }
        } else if (action.actionId === "quick-chat") {
          void bridge.toggleQuickChat?.(true);
        } else if (action.actionId === "usage-quotas") {
          void navigate({ to: "/usage", search: { metric: "limits" } });
        } else if (action.actionId === "pull-requests") {
          void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() });
        } else if (action.actionId === "settings") {
          void navigate({ to: "/settings/omnitrix" });
        } else if (
          action.actionId === "slash-compact" ||
          action.actionId === "slash-plan" ||
          action.actionId.startsWith("custom-slash:")
        ) {
          const target = threadsRef.current[0];
          const custom = action.actionId.startsWith("custom-slash:")
            ? wheelLoadoutRef.current.customSlashActions.find((c) => c.id === action.actionId)
            : null;
          const cmd =
            action.actionId === "slash-compact"
              ? "/compact"
              : action.actionId === "slash-plan"
                ? "/plan"
                : (custom?.command ?? "");
          if (target && cmd) {
            focusThread(target);
            const ref = scopeThreadRef(target.environmentId, target.id);
            useComposerDraftStore.getState().setPrompt(ref, custom?.acceptsArgs ? `${cmd} ` : cmd);
          } else {
            openCommandPalette();
          }
        } else if (action.actionId === "brainstorm") {
          const threadRef = shownThreadRefCurrent.current;
          if (threadRef && readOmnitrixConfig().modules.brainstorm.enabled) {
            openBrainstormForThread(threadRef);
          }
        } else if (action.actionId.startsWith("brainstorm-clip:")) {
          const clipId = action.actionId.slice("brainstorm-clip:".length);
          const threadRef = shownThreadRefCurrent.current;
          if (clipId && threadRef && readOmnitrixConfig().modules.brainstorm.enabled) {
            useBrainstormStore
              .getState()
              .setPendingAction({ kind: "drop-clip", threadRef, clipId });
            openBrainstormForThread(threadRef);
          }
        } else if (
          action.actionId === "artifacts" ||
          action.actionId === "slash-hub" ||
          action.actionId === "model-picker" ||
          action.actionId === "mode-switch"
        ) {
          const target = threadsRef.current[0];
          if (target) focusThread(target);
          openCommandPalette();
        }
        return;
      }
      if (action.type === "deep-link") {
        if (action.route === "hub") {
          void navigate({ to: "/settings/omnitrix" });
          return;
        }
        if (action.route === "new") {
          void navigate({ to: "/new" });
          return;
        }
        if ((action.route === "thread" || action.route === "capture") && action.threadId) {
          const match = threadsRef.current.find((t) => t.id === action.threadId);
          const envId = match?.environmentId ?? localEnvironmentId;
          if (envId) {
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams({
                environmentId: envId,
                threadId: action.threadId as ThreadId,
              }),
            });
          }
        }
      }
    });
  }, [
    navigate,
    localEnvironmentId,
    updateOmnitrix,
    startThreadTurn,
    respondToApproval,
    respondToUserInput,
    dismissUserInput,
    archiveThread,
    setModelSelection,
    setRuntimeMode,
    setInteractionMode,
    snoozeThreadMutation,
    settleThreadMutation,
    visitThread,
    unsnoozeThread,
    forceStopThread,
  ]);

  // First-run tour (opens once on desktop; Settings → Omnitrix can re-open it).
  return <OmnitrixWalkthroughHost />;
}

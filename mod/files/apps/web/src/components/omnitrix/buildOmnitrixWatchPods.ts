import type {
  DesktopOmnitrixActiveThread,
  DesktopOmnitrixClip,
  DesktopOmnitrixFavoriteModel,
  DesktopOmnitrixPendingApproval,
  DesktopOmnitrixPendingQuestion,
  DesktopOmnitrixProjectIcon,
  ProviderInteractionMode,
  RuntimeMode,
} from "@t3tools/contracts";

import type { ProjectFaviconProject } from "../ProjectFavicon";
import {
  getOmnitrixWheelActionsForContext,
  OMNITRIX_BUILT_IN_ACTIONS,
  type OmnitrixBuiltInActionId,
  type OmnitrixWheelActionDef,
  type OmnitrixWheelActionId,
  type OmnitrixWheelLoadout,
} from "./omnitrixWheelLoadout";
import type {
  OmnitrixInlinePrompt,
  OmnitrixRingFrame,
  OmnitrixRingPod,
  OmnitrixStatusTone,
} from "./omnitrixWheelTypes";

export type BuiltInActionHandlerMap = Record<
  OmnitrixBuiltInActionId,
  (slot: OmnitrixWheelActionDef) => Promise<void> | void
>;

export function assertAllBuiltInHandlersCovered(
  handlers: BuiltInActionHandlerMap,
): ReadonlyArray<OmnitrixBuiltInActionId> {
  const missing: OmnitrixBuiltInActionId[] = [];
  for (const def of OMNITRIX_BUILT_IN_ACTIONS) {
    const id = def.id as OmnitrixBuiltInActionId;
    if (typeof handlers[id] !== "function") {
      missing.push(id);
    }
  }
  return missing;
}

export interface OmnitrixWatchThreadItem {
  readonly id: string;
  readonly environmentId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly projectRef?: ProjectFaviconProject | undefined;
  readonly projectIcon?: DesktopOmnitrixProjectIcon | null | undefined;
  readonly title: string;
  readonly isWaiting: boolean;
  readonly isRunning: boolean;
}

export interface OmnitrixWatchProjectItem {
  readonly id: string;
  readonly environmentId: string;
  readonly title: string;
  readonly projectRef?: ProjectFaviconProject | undefined;
  readonly projectIcon?: DesktopOmnitrixProjectIcon | null | undefined;
}

export interface OmnitrixWatchPrItem {
  readonly number: number;
  readonly repository: string;
  readonly url: string;
  readonly threadTitle: string;
  readonly threadEnvironmentId?: string | undefined;
  readonly threadId?: string | undefined;
}

export interface OmnitrixWatchSnapshot {
  readonly loadout: OmnitrixWheelLoadout;
  readonly activeCount: number;
  readonly waitingCount: number;
  readonly questionCount: number;
  readonly rankedThreads: ReadonlyArray<OmnitrixWatchThreadItem>;
  readonly waitingThreads: ReadonlyArray<OmnitrixWatchThreadItem>;
  readonly projects: ReadonlyArray<OmnitrixWatchProjectItem>;
  readonly openPrs: ReadonlyArray<OmnitrixWatchPrItem>;
  readonly favoriteModels: ReadonlyArray<DesktopOmnitrixFavoriteModel>;
  readonly activeThread: DesktopOmnitrixActiveThread | null;
  readonly topPendingApproval: DesktopOmnitrixPendingApproval | null;
  readonly topPendingQuestion: DesktopOmnitrixPendingQuestion | null;
  readonly quotaBadge: string | null;
  readonly manageReserves: boolean;
  readonly hasArtifactsProject: boolean;
  readonly brainstormEnabled?: boolean;
  readonly clips: ReadonlyArray<DesktopOmnitrixClip>;
  readonly clipsEnabled: boolean;
  readonly quickChatAvailable: boolean;
}

export interface OmnitrixWatchUiCallbacks {
  readonly pushRing: (frame: OmnitrixRingFrame) => void;
  readonly closeDial: () => void;
  readonly showStatus: (text: string, tone?: OmnitrixStatusTone) => void;
  readonly flashCoreToast: (kind: "ok" | "warn", label: string) => void;
  readonly openInlinePrompt: (prompt: OmnitrixInlinePrompt) => void;
  readonly onLastEngaged: (id: OmnitrixWheelActionId) => void;
}

export interface OmnitrixWatchCommandDriver {
  readonly focusThread: (environmentId: string, threadId: string) => void;
  readonly stopThread: (environmentId: string, threadId: string) => Promise<boolean>;
  readonly archiveThread: (environmentId: string, threadId: string) => Promise<boolean>;
  readonly startNewThread: (
    environmentId: string,
    projectId: string,
    modelSelection?: { readonly instanceId: string; readonly model: string },
  ) => Promise<void> | void;
  readonly openNewThreadPage: () => void;
  readonly openNewThreadPalette: () => void;
  readonly openAddProjectPalette: () => void;
  readonly openCommandPalette: () => void;
  readonly openQuickChat: (threadId?: string, environmentId?: string) => void;
  readonly openArtifacts: () => void;
  readonly openBrainstorm?: () => void;
  readonly openTester?: (() => void) | undefined;
  readonly openUsage: (manage: boolean) => void;
  readonly openPullRequests: () => void;
  readonly openSettings: () => void;
  readonly openModelSettings: () => void;
  readonly openExternalUrl: (url: string) => void;
  readonly copyText: (text: string) => Promise<void> | void;
  readonly sendSlashCommand: (
    environmentId: string,
    threadId: string,
    command: string,
  ) => Promise<boolean>;
  readonly setModelSelection: (
    environmentId: string,
    threadId: string,
    selection: { readonly instanceId: string; readonly model: string },
  ) => Promise<boolean>;
  readonly setRuntimeMode: (
    environmentId: string,
    threadId: string,
    runtimeMode: RuntimeMode,
  ) => Promise<boolean>;
  readonly setInteractionMode: (
    environmentId: string,
    threadId: string,
    interactionMode: ProviderInteractionMode,
  ) => Promise<boolean>;
  readonly respondApproval: (
    environmentId: string,
    threadId: string,
    requestId: string,
    decision: "accept" | "acceptForSession" | "decline",
  ) => Promise<boolean>;
  readonly respondUserInput: (
    environmentId: string,
    threadId: string,
    requestId: string,
    answers: Readonly<Record<string, string>>,
  ) => Promise<boolean>;
  readonly copyClip: (clipId: string) => Promise<boolean>;
  readonly pinClip: (clipId: string, pinned: boolean) => Promise<boolean>;
  readonly removeClip: (clipId: string) => Promise<boolean>;
  readonly attachClip: (
    clipId: string,
    environmentId: string,
    threadId: string,
    projectId?: string,
  ) => Promise<boolean>;
  readonly sendClipToBrainstorm?: (clipId: string) => void;
}

export function buildOmnitrixWatchPods(input: {
  readonly snapshot: OmnitrixWatchSnapshot;
  readonly ui: OmnitrixWatchUiCallbacks;
  readonly commands: OmnitrixWatchCommandDriver;
}): {
  readonly rootSlotDefs: ReadonlyArray<OmnitrixWheelActionDef>;
  readonly rootPods: ReadonlyArray<OmnitrixRingPod>;
  readonly handlers: BuiltInActionHandlerMap;
  readonly activeThreadRunning: boolean;
  readonly hasPendingApproval: boolean;
} {
  const { snapshot, ui, commands } = input;
  const {
    loadout,
    activeCount,
    waitingCount,
    questionCount,
    rankedThreads,
    waitingThreads,
    projects,
    openPrs,
    favoriteModels,
    activeThread,
    topPendingApproval,
    topPendingQuestion,
    quotaBadge,
    manageReserves,
    hasArtifactsProject,
    brainstormEnabled = true,
    clips,
    clipsEnabled,
    quickChatAvailable,
  } = snapshot;
  const { pushRing, closeDial, showStatus, flashCoreToast, openInlinePrompt, onLastEngaged } = ui;

  const activeThreadRunning = Boolean(activeThread?.isRunning);
  const hasPendingDecision = Boolean(topPendingApproval ?? topPendingQuestion);

  const fireSlashCommand = async (command: string) => {
    if (!activeThread) {
      showStatus("Open a thread first", "warn");
      flashCoreToast("warn", "No thread");
      return;
    }
    showStatus(`Sending ${command}...`, "info");
    const ok = await commands.sendSlashCommand(
      activeThread.environmentId,
      activeThread.threadId,
      command,
    );
    if (ok) {
      showStatus(`Sent ${command}`, "ok");
      flashCoreToast("ok", command);
      window.setTimeout(() => closeDial(), 680);
    } else {
      showStatus("Send failed", "warn");
      flashCoreToast("warn", "Failed");
    }
  };

  const report = (ok: boolean, text: string) => flashCoreToast(ok ? "ok" : "warn", text);

  const attachClipTo = async (
    id: string,
    environmentId: string,
    threadId: string,
    projectId?: string,
  ) => {
    try {
      const opened = await commands.attachClip(id, environmentId, threadId, projectId);
      if (opened) {
        flashCoreToast("ok", "Attached");
        closeDial();
      } else {
        report(false, "Couldn’t open the draft · Clip kept");
      }
    } catch {
      report(false, "Couldn’t open the draft · Clip kept");
    }
  };

  const chooseDraftProject = (clipId: string, offset = 0) => {
    if (!projects.length) {
      closeDial();
      commands.openAddProjectPalette();
      return;
    }
    const pods: OmnitrixRingPod[] = projects.slice(offset, offset + 6).map((project) => ({
      id: project.environmentId + "::" + project.id,
      label: project.title,
      description: "Open a draft in this project.",
      kind: "leaf",
      category: "System",
      glyphId: "new-thread",
      projectRef: project.projectRef,
      projectIcon: project.projectIcon,
      onEngage: () => attachClipTo(clipId, project.environmentId, "", project.id),
    }));
    if (offset + 6 < projects.length) {
      pods.push({
        id: "more-projects",
        label: "More projects",
        description: "See more projects.",
        kind: "branch",
        category: "System",
        glyphId: "new-thread",
        onEngage: () => chooseDraftProject(clipId, offset + 6),
      });
    }
    pushRing({ id: "clip-projects:" + offset, title: "Choose a project", pods });
  };

  const buildClipDestinationsRing = (clipId: string): OmnitrixRingFrame => ({
    id: "clip-destinations",
    title: "Attach to",
    pods: [
      ...rankedThreads.slice(0, 5).map((thread) => ({
        id: thread.id,
        label: thread.title,
        kind: "leaf" as const,
        category: "System" as const,
        glyphId: "threads" as const,
        projectRef: thread.projectRef,
        projectIcon: thread.projectIcon,
        description: "Add to this draft.",
        engageCue: "ATTACH",
        onEngage: () => attachClipTo(clipId, thread.environmentId, thread.id),
      })),
      {
        id: "new",
        label: "New draft",
        kind: "branch",
        category: "System",
        glyphId: "new-thread",
        description: "Choose a project for your new draft.",
        engageCue: "NEW",
        onEngage: () => chooseDraftProject(clipId),
      },
    ],
  });

  const buildClipActionsRing = (clip: DesktopOmnitrixClip): OmnitrixRingFrame => ({
    id: "clip:" + clip.id,
    title: (clip.name || clip.preview).slice(0, 14),
    pods: [
      ...(clip.kind !== "file"
        ? [
            {
              id: "copy",
              label: "Copy",
              description: "Copy to the macOS clipboard.",
              kind: "leaf" as const,
              category: "System" as const,
              glyphId: "artifactsExplorer" as const,
              engageCue: "COPY",
              onEngage: async () => {
                try {
                  const ok = await commands.copyClip(clip.id);
                  report(
                    ok,
                    ok ? (clip.kind === "image" ? "Copied image" : "Copied") : "Couldn’t copy clip",
                  );
                } catch {
                  report(false, "Couldn’t copy clip");
                }
              },
            },
          ]
        : []),
      {
        id: "attach",
        label: "Attach to…",
        category: "System",
        kind: "branch",
        glyphId: "threads",
        description: "Choose which draft receives this clip.",
        engageCue: "CHOOSE",
        onEngage: () => pushRing(buildClipDestinationsRing(clip.id)),
      },
      ...(brainstormEnabled && commands.sendClipToBrainstorm
        ? [
            {
              id: "brainstorm",
              label: "Brainstorm",
              category: "Workspace" as const,
              kind: "leaf" as const,
              glyphId: "brainstorm" as const,
              accent: "amber" as const,
              description: "Drop this clip directly into Brainstorm.",
              engageCue: "DROP",
              onEngage: () => {
                closeDial();
                commands.sendClipToBrainstorm?.(clip.id);
              },
            },
          ]
        : []),
      {
        id: "pin",
        label: clip.pinned ? "Unpin" : "Pin",
        category: "System",
        kind: "leaf",
        glyphId: "artifactsExplorer",
        description: "Keep this clip pinned across sessions.",
        engageCue: clip.pinned ? "UNPIN" : "PIN",
        onEngage: async () => {
          try {
            const ok = await commands.pinClip(clip.id, !clip.pinned);
            if (ok) closeDial();
            report(ok, ok ? "Clips updated" : "Couldn’t update clip");
          } catch {
            report(false, "Couldn’t update clip");
          }
        },
      },
      {
        id: "remove",
        label: "Remove",
        category: "System",
        kind: "leaf",
        glyphId: "stop-run",
        accent: "rose",
        description: "Remove this item from shared Clips.",
        engageCue: "REMOVE",
        onEngage: async () => {
          try {
            const ok = await commands.removeClip(clip.id);
            if (ok) closeDial();
            report(ok, ok ? "Clip removed" : "Couldn’t remove clip");
          } catch {
            report(false, "Couldn’t remove clip");
          }
        },
      },
    ],
  });

  const openClips = () => {
    if (clips.length === 0) {
      report(false, "No clips yet");
      showStatus("Drop a file or take a screenshot to populate Clips", "info");
      return;
    }
    pushRing({
      id: "branch:clipboard",
      title: "Clips",
      pods: clips.slice(0, 8).map((clip) => ({
        id: clip.id,
        label: (clip.name || clip.preview).slice(0, 18),
        category: "System",
        description: activeThread
          ? `Click to attach to ${activeThread.title} · Hold for actions`
          : clip.preview,
        glyphId: "artifactsExplorer",
        thumbUrl: clip.thumb ?? null,
        kind: activeThread ? "leaf" : "branch",
        badge: clip.pinned ? "★" : null,
        engageCue: activeThread ? "ATTACH" : "ENTER",
        onEngage: () => {
          if (activeThread) {
            return attachClipTo(clip.id, activeThread.environmentId, activeThread.threadId);
          }
          pushRing(buildClipDestinationsRing(clip.id));
        },
        getLongPressRing: () => buildClipActionsRing(clip),
      })),
    });
  };

  // --- Branch Builders ---
  const buildLiveThreadsRing = (): OmnitrixRingFrame => {
    const pods: OmnitrixRingPod[] =
      rankedThreads.length === 0
        ? [
            {
              id: "threads-empty-new",
              label: "New thread",
              category: "Action",
              description: "No active threads yet. Start a fresh thread.",
              glyphId: "new-thread",
              kind: "leaf",
              engageCue: "START",
              onEngage: () => {
                closeDial();
                commands.openNewThreadPalette();
              },
            },
          ]
        : rankedThreads.map((thread) => {
            const matchesTopApproval =
              Boolean(topPendingApproval) &&
              thread.environmentId === topPendingApproval?.environmentId &&
              thread.id === topPendingApproval?.threadId;
            const matchesTopQuestion =
              !matchesTopApproval &&
              Boolean(topPendingQuestion) &&
              thread.environmentId === topPendingQuestion?.environmentId &&
              thread.id === topPendingQuestion?.threadId;
            const statusLabel = matchesTopApproval
              ? "Needs approval"
              : matchesTopQuestion
                ? "Asked a question"
                : thread.isWaiting
                  ? "Needs you"
                  : thread.isRunning
                    ? "Running"
                    : "Ready";
            return {
              id: `thread:${thread.id}`,
              label: (thread.title || "Untitled").slice(0, 18),
              category: thread.isWaiting ? "Urgent" : "Action",
              description: `${thread.projectName} · ${statusLabel}`,
              glyphId: thread.isWaiting ? "next-waiting" : "threads",
              projectRef: thread.projectRef,
              projectIcon: thread.projectIcon,
              kind: (matchesTopApproval || matchesTopQuestion ? "branch" : "leaf") as
                | "branch"
                | "leaf",
              accent: matchesTopQuestion
                ? "violet"
                : thread.isWaiting
                  ? "amber"
                  : thread.isRunning
                    ? "emerald"
                    : undefined,
              pulsingDot: thread.isRunning,
              badge: matchesTopQuestion ? "?" : thread.isWaiting ? "!" : null,
              engageCue: matchesTopApproval ? "DECIDE" : matchesTopQuestion ? "ANSWER" : "OPEN",
              onEngage: () => {
                if (matchesTopApproval) {
                  pushRing(buildApprovalsRing());
                  return;
                }
                if (matchesTopQuestion && topPendingQuestion) {
                  pushRing(buildQuestionRing(topPendingQuestion, 0, {}));
                  return;
                }
                closeDial();
                commands.focusThread(thread.environmentId, thread.id);
              },
              getLongPressRing: (): OmnitrixRingFrame => ({
                id: `thread-actions:${thread.id}`,
                title: (thread.title || "Thread").slice(0, 14),
                pods: [
                  {
                    id: `open:${thread.id}`,
                    label: "Open",
                    category: "Action",
                    description: "Jump straight into this thread.",
                    glyphId: "threads",
                    kind: "leaf",
                    engageCue: "OPEN",
                    onEngage: () => {
                      closeDial();
                      commands.focusThread(thread.environmentId, thread.id);
                    },
                  },
                  ...(thread.isRunning
                    ? [
                        {
                          id: `stop:${thread.id}`,
                          label: "Stop",
                          category: "Urgent" as const,
                          description: "Force-stop this thread run.",
                          glyphId: "stop-run" as const,
                          kind: "leaf" as const,
                          accent: "rose" as const,
                          engageCue: "STOP",
                          onEngage: async () => {
                            const ok = await commands.stopThread(thread.environmentId, thread.id);
                            flashCoreToast(ok ? "ok" : "warn", ok ? "Stopped" : "Failed");
                            showStatus(ok ? "Run stopped" : "Stop failed", ok ? "ok" : "warn");
                          },
                        },
                      ]
                    : []),
                  {
                    id: `quick:${thread.id}`,
                    label: "Quick chat",
                    category: "Action",
                    description: "Pop out this thread in the Notch.",
                    glyphId: "quick-chat",
                    kind: "leaf",
                    engageCue: "POP",
                    onEngage: () => {
                      closeDial();
                      commands.openQuickChat(thread.id, thread.environmentId);
                    },
                  },
                  {
                    id: `archive:${thread.id}`,
                    label: "Archive",
                    category: "Workspace",
                    description: "Archive this thread out of the active list.",
                    glyphId: "artifactsExplorer",
                    kind: "leaf",
                    engageCue: "ARCHIVE",
                    onEngage: async () => {
                      const ok = await commands.archiveThread(thread.environmentId, thread.id);
                      flashCoreToast(ok ? "ok" : "warn", ok ? "Archived" : "Failed");
                      showStatus(ok ? "Thread archived" : "Archive failed", ok ? "ok" : "warn");
                    },
                  },
                ],
              }),
            };
          });
    return { id: "branch:live-threads", title: "Threads", pods };
  };

  const buildNewThreadRing = (): OmnitrixRingFrame => {
    const topProjects = projects.slice(0, 8);
    if (topProjects.length === 0) {
      return {
        id: "branch:new-thread",
        title: "New Thread",
        pods: [
          {
            id: "new-thread-fallback",
            label: "Open /new",
            category: "Action",
            description: "Start a brand-new thread.",
            glyphId: "new-thread",
            kind: "leaf",
            engageCue: "START",
            onEngage: () => {
              closeDial();
              commands.openNewThreadPage();
            },
          },
        ],
      };
    }

    return {
      id: "branch:new-thread",
      title: "Projects",
      pods: topProjects.map((proj) => ({
        id: `proj:${proj.id}`,
        label: proj.title.slice(0, 16),
        category: "Action" as const,
        description:
          favoriteModels.length > 0
            ? `Start new thread in ${proj.title} · Hold to pick model`
            : `Launch new thread in ${proj.title}`,
        glyphId: "projectsRail" as const,
        projectRef: proj.projectRef,
        projectIcon: proj.projectIcon,
        kind: "leaf" as const,
        engageCue: "START",
        onEngage: async () => {
          closeDial();
          await commands.startNewThread(proj.environmentId, proj.id);
          flashCoreToast("ok", proj.title.slice(0, 10));
        },
        ...(favoriteModels.length > 0
          ? {
              getLongPressRing: (): OmnitrixRingFrame => ({
                id: `branch:new-thread-model:${proj.id}`,
                title: proj.title.slice(0, 12),
                pods: favoriteModels.map((m) => ({
                  id: `launch:${proj.id}:${m.id}`,
                  label: m.label.slice(0, 16),
                  category: "Action",
                  description: `${m.providerLabel} · ${proj.title}`,
                  glyphId: "modelPicker",
                  providerLogo: m.providerLogo ?? null,
                  kind: "leaf",
                  engageCue: "LAUNCH",
                  onEngage: async () => {
                    closeDial();
                    await commands.startNewThread(proj.environmentId, proj.id, m.selection);
                    flashCoreToast("ok", proj.title.slice(0, 10));
                  },
                })),
              }),
            }
          : {}),
      })),
    };
  };

  const buildSlashHubRing = (): OmnitrixRingFrame => {
    const builtIns: Array<{
      id: string;
      label: string;
      command: string;
      description: string;
      acceptsArgs?: boolean;
    }> = [
      {
        id: "slash:compact",
        label: "/compact",
        command: "/compact",
        description: "Compact context window.",
      },
      {
        id: "slash:plan",
        label: "/plan",
        command: "/plan",
        description: "Switch agent into planning mode.",
      },
      {
        id: "slash:review",
        label: "/review",
        command: "/review",
        description: "Run a code review pass.",
        acceptsArgs: true,
      },
      {
        id: "slash:goal",
        label: "/goal",
        command: "/goal",
        description: "Set a thorough autonomous goal.",
        acceptsArgs: true,
      },
      {
        id: "slash:grill",
        label: "/grill-me",
        command: "/grill-me",
        description: "Stress-test design decisions.",
      },
    ];
    const customs = loadout.customSlashActions.map((c) => ({
      id: c.id,
      label: c.label,
      command: c.command,
      description: c.description,
      acceptsArgs: c.acceptsArgs,
    }));
    const all = [...customs, ...builtIns].slice(0, 10);
    return {
      id: "branch:slash-hub",
      title: "Slash",
      pods: all.map((item) => ({
        id: item.id,
        label: item.label,
        category: "Slash",
        description: item.acceptsArgs ? `${item.description} (takes args)` : item.description,
        glyphId: "slash-power",
        kind: "leaf",
        badge: item.acceptsArgs ? "…" : null,
        engageCue: item.acceptsArgs ? "TYPE" : "RUN",
        onEngage: async () => {
          if (item.acceptsArgs) {
            openInlinePrompt({
              title: item.command,
              command: item.command,
              placeholder: `Args for ${item.command} (optional)...`,
              onSubmit: async (argText) => {
                const full = argText.trim() ? `${item.command} ${argText.trim()}` : item.command;
                await fireSlashCommand(full);
              },
            });
            return;
          }
          await fireSlashCommand(item.command);
        },
      })),
    };
  };

  const buildModelPickerRing = (): OmnitrixRingFrame => {
    const pods: OmnitrixRingPod[] =
      favoriteModels.length === 0
        ? [
            {
              id: "model-settings-fallback",
              label: "Model settings",
              category: "System",
              description: "Configure providers in Settings.",
              glyphId: "modelPicker",
              kind: "leaf",
              engageCue: "OPEN",
              onEngage: () => {
                closeDial();
                commands.openModelSettings();
              },
            },
          ]
        : favoriteModels.map((m) => {
            const isCurrent =
              activeThread?.modelSelection?.model === m.selection.model &&
              activeThread?.modelSelection?.instanceId === m.selection.instanceId;
            return {
              id: `model:${m.id}`,
              label: m.label.slice(0, 16),
              category: "Action",
              description: `${m.providerLabel}${isCurrent ? " · Active" : ""}`,
              glyphId: "modelPicker",
              providerLogo: m.providerLogo ?? null,
              kind: "leaf",
              accent: isCurrent ? "emerald" : undefined,
              badge: isCurrent ? "ON" : null,
              engageCue: "SET",
              onEngage: async () => {
                if (!activeThread) {
                  showStatus("Open a thread first", "warn");
                  flashCoreToast("warn", "No thread");
                  return;
                }
                const ok = await commands.setModelSelection(
                  activeThread.environmentId,
                  activeThread.threadId,
                  m.selection,
                );
                flashCoreToast(ok ? "ok" : "warn", ok ? m.label.slice(0, 12) : "Failed");
                showStatus(
                  ok ? `Switched to ${m.label}` : "Model switch failed",
                  ok ? "ok" : "warn",
                );
                if (ok) window.setTimeout(() => closeDial(), 620);
              },
            };
          });
    return { id: "branch:model-picker", title: "Models", pods };
  };

  const buildModeSwitchRing = (): OmnitrixRingFrame => {
    const currentRuntime = activeThread?.runtimeMode;
    const currentInteraction = activeThread?.interactionMode ?? "default";
    const modes: Array<{
      id: string;
      label: string;
      description: string;
      active: boolean;
      interactionMode?: ProviderInteractionMode;
      runtimeMode?: RuntimeMode;
    }> = [
      {
        id: "mode:chat",
        label: "Chat Default",
        description: "Standard interactive coding mode.",
        active: currentInteraction === "default",
        interactionMode: "default",
      },
      {
        id: "mode:plan",
        label: "Plan Mode",
        description: "Think and draft a plan before editing files.",
        active: currentInteraction === "plan",
        interactionMode: "plan",
      },
      {
        id: "mode:auto-accept",
        label: "Auto-Accept",
        description: "Auto-approve file edits while prompting for shell commands.",
        active: currentRuntime === "auto-accept-edits",
        runtimeMode: "auto-accept-edits",
      },
      {
        id: "mode:full-access",
        label: "Full Access",
        description: "Run autonomously without manual confirmation gates.",
        active: currentRuntime === "full-access",
        runtimeMode: "full-access",
      },
    ];
    return {
      id: "branch:mode-switch",
      title: "Mode",
      pods: modes.map((m) => ({
        id: m.id,
        label: m.label,
        category: "Action",
        description: m.description,
        glyphId: "mode",
        kind: "leaf",
        accent: m.active ? "emerald" : undefined,
        badge: m.active ? "ON" : null,
        engageCue: "SET",
        onEngage: async () => {
          if (!activeThread) {
            showStatus("Open a thread first", "warn");
            flashCoreToast("warn", "No thread");
            return;
          }
          const ok = m.interactionMode
            ? await commands.setInteractionMode(
                activeThread.environmentId,
                activeThread.threadId,
                m.interactionMode,
              )
            : await commands.setRuntimeMode(
                activeThread.environmentId,
                activeThread.threadId,
                m.runtimeMode!,
              );
          flashCoreToast(ok ? "ok" : "warn", ok ? m.label : "Failed");
          showStatus(ok ? `Mode: ${m.label}` : "Mode update failed", ok ? "ok" : "warn");
          if (ok) window.setTimeout(() => closeDial(), 620);
        },
      })),
    };
  };

  const buildQuestionRing = (
    question: DesktopOmnitrixPendingQuestion,
    index: number,
    collected: Readonly<Record<string, string>>,
  ): OmnitrixRingFrame => {
    const current = question.questions[index];
    const answerFallback: OmnitrixRingPod = quickChatAvailable
      ? {
          id: "question:open-notch",
          label: "Answer in Notch",
          category: "Action",
          description: `Open ${question.threadTitle} right inside the Notch`,
          glyphId: "quick-chat",
          kind: "leaf",
          accent: "violet",
          engageCue: "NOTCH",
          onEngage: () => {
            closeDial();
            commands.openQuickChat(question.threadId, question.environmentId);
          },
        }
      : {
          id: "question:open",
          label: "Answer in Thread",
          category: "Action",
          description: `Open ${question.threadTitle} to write your own answer`,
          glyphId: "next-waiting",
          kind: "leaf",
          accent: "violet",
          engageCue: "OPEN",
          onEngage: () => {
            closeDial();
            commands.focusThread(question.environmentId, question.threadId);
          },
        };
    if (!current || !question.answerableFromDial) {
      return { id: "branch:questions", title: "Asked You", pods: [answerFallback] };
    }
    const submitAnswer = async (value: string, label: string) => {
      const answers = { ...collected, [current.id]: value };
      if (index + 1 < question.questions.length) {
        pushRing(buildQuestionRing(question, index + 1, answers));
        return;
      }
      const ok = await commands.respondUserInput(
        question.environmentId,
        question.threadId,
        question.requestId,
        answers,
      );
      flashCoreToast(ok ? "ok" : "warn", ok ? "Sent" : "Failed");
      showStatus(ok ? `Answered · ${label}` : "Could not send answer", ok ? "ok" : "warn");
      if (ok) window.setTimeout(() => closeDial(), 600);
    };

    const optionPods = current.options.slice(0, 6).map((option, optionIndex): OmnitrixRingPod => ({
      id: `question:${current.id}:${optionIndex}`,
      label: option.label,
      category: "Urgent",
      description: option.description || current.question || option.label,
      glyphId: "quick-chat",
      kind: "leaf",
      accent: "violet",
      engageCue: "PICK",
      onEngage: () => submitAnswer(option.value ?? option.label, option.label),
    }));

    const customPod: ReadonlyArray<OmnitrixRingPod> =
      current.allowCustomAnswer !== false
        ? [
            {
              id: `question:custom:${current.id}`,
              label: "Other…",
              category: "Urgent",
              description: current.question || "Type a custom answer right in the Watch",
              glyphId: "slash-power",
              kind: "leaf",
              accent: "violet",
              badge: "…",
              engageCue: "TYPE",
              onEngage: () => {
                openInlinePrompt({
                  title: current.header.slice(0, 18),
                  command: "",
                  placeholder: current.question || "Type your answer...",
                  submitLabel: "Send",
                  onSubmit: async (rawText) => {
                    const trimmed = rawText.trim();
                    if (!trimmed) return;
                    await submitAnswer(trimmed, trimmed.slice(0, 24));
                  },
                });
              },
            },
          ]
        : [];

    const progress =
      question.questions.length > 1 ? ` ${index + 1}/${question.questions.length}` : "";
    return {
      id: `branch:questions:${current.id}`,
      title: `${current.header}${progress}`,
      pods: [...optionPods, ...customPod, answerFallback],
    };
  };

  const buildApprovalsRing = (): OmnitrixRingFrame => {
    if (!topPendingApproval && topPendingQuestion) {
      return buildQuestionRing(topPendingQuestion, 0, {});
    }
    if (!topPendingApproval) {
      return {
        id: "branch:approvals",
        title: "Approvals",
        pods: [
          {
            id: "approvals:clear",
            label: "All Clear",
            category: "Urgent",
            description: "Zero approvals waiting right now.",
            glyphId: "approvals",
            kind: "leaf",
            engageCue: "OK",
            onEngage: () => {
              showStatus("All clear · 0 approvals", "ok");
              flashCoreToast("ok", "All clear");
            },
          },
        ],
      };
    }
    return {
      id: "branch:approvals",
      title: "Approve",
      pods: [
        {
          id: "approval:accept",
          label: "Approve Once",
          category: "Urgent",
          description: topPendingApproval.summary,
          glyphId: "approvals",
          kind: "leaf",
          accent: "emerald",
          engageCue: "ALLOW",
          onEngage: async () => {
            const ok = await commands.respondApproval(
              topPendingApproval.environmentId,
              topPendingApproval.threadId,
              topPendingApproval.requestId,
              "accept",
            );
            flashCoreToast(ok ? "ok" : "warn", ok ? "Approved" : "Failed");
            showStatus(ok ? "Approval granted" : "Approve failed", ok ? "ok" : "warn");
            if (ok) window.setTimeout(() => closeDial(), 600);
          },
        },
        {
          id: "approval:session",
          label: "For Session",
          category: "Urgent",
          description: "Approve this tool for the rest of the session.",
          glyphId: "approvals",
          kind: "leaf",
          accent: "emerald",
          engageCue: "ALLOW",
          onEngage: async () => {
            const ok = await commands.respondApproval(
              topPendingApproval.environmentId,
              topPendingApproval.threadId,
              topPendingApproval.requestId,
              "acceptForSession",
            );
            flashCoreToast(ok ? "ok" : "warn", ok ? "Allowed" : "Failed");
            showStatus(ok ? "Allowed for session" : "Approve failed", ok ? "ok" : "warn");
            if (ok) window.setTimeout(() => closeDial(), 600);
          },
        },
        {
          id: "approval:decline",
          label: "Deny",
          category: "Urgent",
          description: "Decline this pending request.",
          glyphId: "stop-run",
          kind: "leaf",
          accent: "rose",
          engageCue: "DENY",
          onEngage: async () => {
            const ok = await commands.respondApproval(
              topPendingApproval.environmentId,
              topPendingApproval.threadId,
              topPendingApproval.requestId,
              "decline",
            );
            flashCoreToast(ok ? "ok" : "warn", ok ? "Denied" : "Failed");
            showStatus(ok ? "Request declined" : "Decline failed", ok ? "ok" : "warn");
            if (ok) window.setTimeout(() => closeDial(), 600);
          },
        },
        {
          id: "approval:open",
          label: "Inspect Thread",
          category: "Action",
          description: `Jump to ${topPendingApproval.threadTitle}`,
          glyphId: "next-waiting",
          kind: "leaf",
          accent: "amber",
          engageCue: "JUMP",
          onEngage: () => {
            closeDial();
            commands.focusThread(topPendingApproval.environmentId, topPendingApproval.threadId);
          },
        },
      ],
    };
  };

  const buildPullRequestsRing = (): OmnitrixRingFrame => {
    const pods: OmnitrixRingPod[] = [
      ...openPrs.map((pr) => ({
        id: `pr:${pr.repository}#${pr.number}`,
        label: `PR #${pr.number}`,
        category: "Workspace" as const,
        description: `${pr.repository} · ${pr.threadTitle}`,
        glyphId: "pull-requests" as const,
        kind: "leaf" as const,
        engageCue: "OPEN",
        onEngage: () => {
          closeDial();
          commands.openExternalUrl(pr.url);
        },
        getLongPressRing: (): OmnitrixRingFrame => ({
          id: `pr-actions:${pr.number}`,
          title: `PR #${pr.number}`,
          pods: [
            {
              id: `pr-open:${pr.number}`,
              label: "Open in Browser",
              category: "Workspace",
              description: pr.url,
              glyphId: "pull-requests",
              kind: "leaf",
              engageCue: "OPEN",
              onEngage: () => {
                closeDial();
                commands.openExternalUrl(pr.url);
              },
            },
            ...(pr.threadEnvironmentId && pr.threadId
              ? [
                  {
                    id: `pr-thread:${pr.number}`,
                    label: "Open Thread",
                    category: "Action" as const,
                    description: `Jump to ${pr.threadTitle}`,
                    glyphId: "threads" as const,
                    kind: "leaf" as const,
                    engageCue: "JUMP",
                    onEngage: () => {
                      closeDial();
                      commands.focusThread(pr.threadEnvironmentId!, pr.threadId!);
                    },
                  },
                ]
              : []),
            {
              id: `pr-copy:${pr.number}`,
              label: "Copy PR URL",
              category: "Workspace",
              description: "Copy pull request link to clipboard.",
              glyphId: "command-palette",
              kind: "leaf",
              engageCue: "COPY",
              onEngage: () => {
                void commands.copyText(pr.url);
                flashCoreToast("ok", "Copied");
                showStatus(`Copied PR #${pr.number} URL`, "ok");
              },
            },
          ],
        }),
      })),
      {
        id: "pr:all",
        label: "All PRs",
        category: "Workspace",
        description: "Open the Pull Requests view in T3.",
        glyphId: "pull-requests",
        kind: "leaf",
        engageCue: "OPEN",
        onEngage: () => {
          closeDial();
          commands.openPullRequests();
        },
      },
    ];
    return { id: "branch:pull-requests", title: "PRs", pods: pods.slice(0, 8) };
  };

  const buildToolsHubRing = (): OmnitrixRingFrame => {
    const modeBadge =
      activeThread?.interactionMode === "plan"
        ? "PLAN"
        : activeThread?.runtimeMode === "full-access"
          ? "FULL"
          : activeThread?.runtimeMode === "auto-accept-edits"
            ? "AUTO"
            : null;
    const pods: OmnitrixRingPod[] = [
      {
        id: "tool:mode",
        label: "Mode",
        category: "Action",
        description: "Switch between Chat, Plan, Auto-Accept, and Full Access.",
        glyphId: "mode",
        kind: "branch",
        badge: modeBadge,
        childCountHint: 4,
        engageCue: "ENTER",
        onEngage: () => {
          pushRing(buildModeSwitchRing());
        },
      },
      ...(clipsEnabled
        ? [
            {
              id: "tool:clips",
              label: "Clips",
              category: "Workspace" as const,
              description: clips.length
                ? `${clips.length} saved clips & screenshots`
                : "Drop files on the Watch to save clips.",
              glyphId: "artifactsExplorer" as const,
              kind: "branch" as const,
              childCountHint: Math.min(6, clips.length),
              engageCue: "ENTER",
              onEngage: () => {
                openClips();
              },
            },
          ]
        : []),
      {
        id: "tool:artifacts",
        label: "Artifacts",
        category: "Workspace",
        description: "Open Finder-style artifacts browser.",
        glyphId: "artifactsExplorer",
        kind: "leaf",
        engageCue: "OPEN",
        onEngage: () => {
          if (hasArtifactsProject) {
            closeDial();
            commands.openArtifacts();
          } else {
            showStatus("No project available", "warn");
            flashCoreToast("warn", "No project");
          }
        },
      },
      ...(brainstormEnabled && commands.openBrainstorm
        ? [
            {
              id: "tool:brainstorm",
              label: "Brainstorm",
              category: "Workspace" as const,
              description: "Open the MagicPath visual ideation canvas.",
              glyphId: "brainstorm" as const,
              accent: "amber" as const,
              kind: "leaf" as const,
              engageCue: "OPEN",
              onEngage: () => {
                closeDial();
                commands.openBrainstorm?.();
              },
            },
          ]
        : []),
      {
        id: "tool:pull-requests",
        label: "Pull requests",
        category: "Workspace",
        description:
          openPrs.length > 0
            ? `${openPrs.length} linked pull requests`
            : "Open Pull Requests view in T3.",
        glyphId: "pull-requests",
        kind: "branch",
        childCountHint: Math.min(6, openPrs.length + 1),
        engageCue: "ENTER",
        onEngage: () => {
          pushRing(buildPullRequestsRing());
        },
      },
      {
        id: "tool:usage",
        label: "Usage quotas",
        category: "Workspace",
        description: "Inspect pooled provider quotas and guardrails.",
        glyphId: "pooledUsage",
        kind: "leaf",
        badge: quotaBadge,
        engageCue: "OPEN",
        onEngage: () => {
          closeDial();
          commands.openUsage(manageReserves);
        },
      },
      ...(quickChatAvailable && (hasPendingDecision || activeThreadRunning)
        ? [
            {
              id: "tool:quick-chat",
              label: "Quick chat",
              category: "Action" as const,
              description: "Open Quick Chat in the Notch.",
              glyphId: "quick-chat" as const,
              kind: "leaf" as const,
              engageCue: "POP",
              onEngage: () => {
                closeDial();
                commands.openQuickChat();
              },
            },
          ]
        : []),
      ...(activeThreadRunning && hasPendingDecision
        ? [
            {
              id: "tool:stop-run",
              label: "Stop run",
              category: "Urgent" as const,
              description: "Stop the active run immediately.",
              glyphId: "stop-run" as const,
              kind: "leaf" as const,
              accent: "rose" as const,
              engageCue: "STOP",
              onEngage: async () => {
                if (!activeThread) return;
                const ok = await commands.stopThread(
                  activeThread.environmentId,
                  activeThread.threadId,
                );
                flashCoreToast(ok ? "ok" : "warn", ok ? "Stopped" : "Failed");
                showStatus(ok ? "Run stopped" : "Stop failed", ok ? "ok" : "warn");
              },
            },
          ]
        : []),
      ...(commands.openTester
        ? [
            {
              id: "tool:app-tester",
              label: "Juryrigg Tester",
              category: "Workspace" as const,
              description: "Watch an AI or Playwright test this app beside chat.",
              glyphId: "appTester" as const,
              kind: "leaf" as const,
              engageCue: "OPEN",
              onEngage: () => {
                closeDial();
                commands.openTester?.();
              },
            },
          ]
        : []),
      {
        id: "tool:settings",
        label: "Omnitrix Settings",
        category: "System",
        description: "Customize Watch, Notch, modules, and shortcuts.",
        glyphId: "settings",
        kind: "leaf",
        engageCue: "OPEN",
        onEngage: () => {
          closeDial();
          commands.openSettings();
        },
      },
    ];
    return {
      id: "branch:tools-hub",
      title: "Tools",
      pods,
    };
  };

  // Complete, exhaustive handler map for every built-in action ID
  const handlers: BuiltInActionHandlerMap = {
    "next-waiting": () => {
      const target = waitingThreads[0];
      if (target) {
        closeDial();
        commands.focusThread(target.environmentId, target.id);
      } else {
        showStatus("All clear · 0 waiting", "ok");
        flashCoreToast("ok", "All clear");
      }
    },
    approvals: () => {
      pushRing(buildApprovalsRing());
    },
    "stop-run": async () => {
      if (!activeThread || !activeThread.isRunning) {
        showStatus("No active run", "warn");
        flashCoreToast("warn", "Idle");
        return;
      }
      showStatus("Stopping run...", "info");
      const ok = await commands.stopThread(activeThread.environmentId, activeThread.threadId);
      flashCoreToast(ok ? "ok" : "warn", ok ? "Stopped" : "Failed");
      showStatus(ok ? "Run stopped" : "Stop failed", ok ? "ok" : "warn");
    },
    "live-threads": () => {
      pushRing(buildLiveThreadsRing());
    },
    "new-thread": () => {
      pushRing(buildNewThreadRing());
    },
    "slash-hub": () => {
      pushRing(buildSlashHubRing());
    },
    "model-picker": () => {
      pushRing(buildModelPickerRing());
    },
    "mode-switch": () => {
      pushRing(buildModeSwitchRing());
    },
    "pull-requests": () => {
      pushRing(buildPullRequestsRing());
    },
    "tools-hub": () => {
      pushRing(buildToolsHubRing());
    },
    "quick-chat": () => {
      closeDial();
      commands.openQuickChat();
    },
    artifacts: () => {
      if (hasArtifactsProject) {
        closeDial();
        commands.openArtifacts();
      } else {
        showStatus("No project available", "warn");
        flashCoreToast("warn", "No project");
      }
    },
    brainstorm: () => {
      if (!brainstormEnabled || !commands.openBrainstorm) {
        showStatus("Enable Brainstorm in Omnitrix Settings", "warn");
        flashCoreToast("warn", "Disabled");
        return;
      }
      closeDial();
      commands.openBrainstorm();
    },
    "slash-compact": async () => {
      await fireSlashCommand("/compact");
    },
    "slash-plan": async () => {
      await fireSlashCommand("/plan");
    },
    "command-palette": () => {
      closeDial();
      commands.openCommandPalette();
    },
    "usage-quotas": () => {
      closeDial();
      commands.openUsage(manageReserves);
    },
    settings: () => {
      closeDial();
      commands.openSettings();
    },
  };

  const engageDef = async (def: OmnitrixWheelActionDef) => {
    onLastEngaged(def.id);
    if (def.id.startsWith("custom-branch:")) {
      const branch = loadout.customBranches.find((b) => b.id === def.id);
      if (!branch) return;
      const childDefs = branch.childIds
        .map((cid) => {
          const builtIn = OMNITRIX_BUILT_IN_ACTIONS.find((a) => a.id === cid);
          if (builtIn) return builtIn;
          const customSlash = loadout.customSlashActions.find((s) => s.id === cid);
          if (customSlash) {
            return {
              id: customSlash.id,
              label: customSlash.label,
              kind: "leaf" as const,
              category: "Slash" as const,
              description: customSlash.description,
              glyphId: "slash-power" as const,
              slashCommand: customSlash.command,
              acceptsArgs: customSlash.acceptsArgs,
            };
          }
          return null;
        })
        .filter((d): d is NonNullable<typeof d> => d !== null);

      pushRing({
        id: `custom-branch-ring:${branch.id}`,
        title: branch.label.slice(0, 14),
        pods: childDefs.map((c) => ({
          id: c.id,
          label: c.label,
          category: c.category,
          description: c.description,
          glyphId: c.glyphId,
          kind: "leaf",
          engageCue: c.slashCommand ? "RUN" : "ENGAGE",
          onEngage: () => engageDef(c),
        })),
      });
      return;
    }

    if (def.id.startsWith("custom-slash:") && def.slashCommand) {
      if (def.acceptsArgs) {
        openInlinePrompt({
          title: def.slashCommand,
          command: def.slashCommand,
          placeholder: `Args for ${def.slashCommand}...`,
          onSubmit: async (argText) => {
            const full = argText.trim()
              ? `${def.slashCommand} ${argText.trim()}`
              : def.slashCommand!;
            await fireSlashCommand(full);
          },
        });
        return;
      }
      await fireSlashCommand(def.slashCommand);
      return;
    }

    const handler = handlers[def.id as OmnitrixBuiltInActionId];
    if (handler) {
      await handler(def);
    }
  };

  // Build root ring pods from context-reshaped loadout
  const rawRootSlotDefs = getOmnitrixWheelActionsForContext(loadout, {
    waitingCount,
    activeThreadRunning,
    hasPendingApproval: hasPendingDecision,
  });
  const rootSlotDefs = quickChatAvailable
    ? rawRootSlotDefs
    : rawRootSlotDefs.filter((def) => def.id !== "quick-chat");

  const baseRootPods: OmnitrixRingPod[] = rootSlotDefs.map((def) => {
    const isWaitingSlot = def.id === "next-waiting" && waitingCount > 0;
    const isApprovalSlot = def.id === "approvals" && hasPendingDecision;
    const isQuestionSlot = isApprovalSlot && !topPendingApproval;
    const isStopSlot = def.id === "stop-run" && activeThreadRunning;
    const isThreadsSlot = def.id === "live-threads";
    const isUsageSlot = def.id === "usage-quotas";

    const childCountHint =
      def.id === "live-threads"
        ? rankedThreads.length
        : def.id === "new-thread"
          ? projects.length
          : def.id === "slash-hub"
            ? 5 + loadout.customSlashActions.length
            : def.id === "model-picker"
              ? favoriteModels.length
              : def.id === "mode-switch"
                ? 4
                : def.id === "pull-requests"
                  ? openPrs.length + 1
                  : def.id === "approvals"
                    ? topPendingApproval
                      ? 4
                      : topPendingQuestion
                        ? Math.min(9, (topPendingQuestion.questions[0]?.options.length ?? 0) + 1)
                        : 0
                    : def.id === "tools-hub"
                      ? 5 + (clipsEnabled ? 1 : 0)
                      : def.id.startsWith("custom-branch:")
                        ? (loadout.customBranches.find((b) => b.id === def.id)?.childIds.length ??
                          0)
                        : 0;

    // States, not counts: the pod's colour says something waits; only "?" / "!" marks and the
    // quota percentage are drawn as text.
    const badge = isApprovalSlot ? (isQuestionSlot ? "?" : "!") : isUsageSlot ? quotaBadge : null;
    const waitingIsQuestionOnly = isWaitingSlot && questionCount >= waitingCount;

    const smartLabel = isQuestionSlot ? "Answer" : isApprovalSlot ? "Approve" : def.label;
    const smartDescription = isQuestionSlot
      ? topPendingQuestion?.questions[0]?.question ||
        `Answer ${topPendingQuestion?.threadTitle ?? "question"}`
      : isApprovalSlot
        ? topPendingApproval?.summary || def.description
        : def.description;

    const engageCue = isQuestionSlot
      ? "ANSWER"
      : isApprovalSlot
        ? "DECIDE"
        : def.kind === "branch"
          ? "ENTER"
          : isWaitingSlot
            ? "JUMP"
            : isStopSlot
              ? "STOP"
              : def.slashCommand
                ? "RUN"
                : "ENGAGE";

    return {
      id: def.id,
      label: smartLabel,
      category: def.category,
      description: smartDescription,
      glyphId: isQuestionSlot ? "quick-chat" : def.glyphId,
      kind: def.kind,
      accent:
        isQuestionSlot || waitingIsQuestionOnly
          ? "violet"
          : isWaitingSlot || isApprovalSlot
            ? "amber"
            : isStopSlot
              ? "rose"
              : undefined,
      badge,
      pulsingDot: isStopSlot,
      spinnerArc: isThreadsSlot && activeCount > 0,
      childCountHint: def.kind === "branch" ? Math.min(6, childCountHint) : undefined,
      engageCue,
      onEngage: () => engageDef(def),
    };
  });

  // Clips live cleanly inside Tools when Tools is on the ring (keeping the default dial calm at 6 pods).
  // Only append a root Clips pod if the user removed Tools from a custom loadout.
  const rootHasTools = rootSlotDefs.some((def) => def.id === "tools-hub");
  const rootPods: OmnitrixRingPod[] =
    clipsEnabled && !rootHasTools
      ? [
          ...baseRootPods,
          {
            id: "clipboard",
            label: "Clips",
            category: "System",
            glyphId: "artifactsExplorer",
            description: clips.length
              ? "Review, pin, copy, or attach a clip."
              : "Drop something on the watch to save it.",
            kind: "branch",
            childCountHint: Math.min(6, clips.length),
            engageCue: "ENTER",
            onEngage: () => openClips(),
          },
        ]
      : baseRootPods;

  return {
    rootSlotDefs,
    rootPods,
    handlers,
    activeThreadRunning,
    hasPendingApproval: hasPendingDecision,
  };
}

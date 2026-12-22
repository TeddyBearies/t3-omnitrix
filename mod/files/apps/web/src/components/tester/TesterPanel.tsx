import { Link } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AlertCircleIcon, FlaskConicalIcon, HistoryIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDiscoveredLocalServers } from "~/components/preview/useDiscoveredLocalServers";
import { Button } from "~/components/ui/button";
import { cn, randomUUID } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useTesterSession } from "~/state/testerAtoms";
import { resolveTesterPreferences, useTesterPreferencesStore } from "~/testerPreferencesStore";
import { TesterDiagnosticsDrawer } from "./TesterDiagnosticsDrawer";
import { TesterLaunchBar } from "./TesterLaunchBar";
import { TesterLiveStage } from "./TesterLiveStage";
import { TesterLoopStrip } from "./TesterLoopStrip";
import { TesterStepRail } from "./TesterStepRail";
import { TesterTicketBoard } from "./TesterTicketBoard";

export interface TesterPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly configuredUrls?: ReadonlyArray<string> | undefined;
  readonly visible: boolean;
}

/**
 * Lazy-loaded Omnitrix Tester workspace mounted inside T3's Right Panel (`kind: "tester"`).
 *
 * Layout:
 * - Launch bar & Vercel-style live status strip (`TesterLaunchBar`)
 * - Multi-loop progression & Undo strip (`TesterLoopStrip`)
 * - Resizable stage + contextual rail (`TesterLiveStage` ↔ `TesterStepRail` | `TesterTicketBoard`)
 * - Collapsible synced bottom diagnostics drawer (`TesterDiagnosticsDrawer`)
 */
export default function TesterPanel(props: TesterPanelProps) {
  const gt = useGT();
  const { threadRef, configuredUrls, visible } = props;
  const threadKey = scopedThreadKey(threadRef);
  const projectKey = threadRef.environmentId;
  const focused = useRightPanelStore((s) => s.byThreadKey[threadKey]?.maximized === true);

  const discoveredServers = useDiscoveredLocalServers({
    environmentId: threadRef.environmentId,
    configuredUrls,
  });
  const defaultUrl = discoveredServers[0]?.url ?? configuredUrls?.[0] ?? "http://localhost:3000";

  const storedPrefs = useTesterPreferencesStore((s) => s.byProject[projectKey]);
  const prefs = useMemo(
    () => resolveTesterPreferences(storedPrefs, defaultUrl),
    [storedPrefs, defaultUrl],
  );
  const patchSetup = useTesterPreferencesStore((s) => s.patchSetup);
  const replaceSetup = useTesterPreferencesStore((s) => s.replaceSetup);
  const setShowOverlays = useTesterPreferencesStore((s) => s.setShowOverlays);
  const setDiagnosticsOpen = useTesterPreferencesStore((s) => s.setDiagnosticsOpen);
  const setStageRatio = useTesterPreferencesStore((s) => s.setStageRatio);
  const setActiveRailTab = useTesterPreferencesStore((s) => s.setActiveRailTab);

  // Auto-populate discovered local server when URL is still default
  const autoSeededRef = useRef(false);
  useEffect(() => {
    if (autoSeededRef.current) return;
    if (discoveredServers.length > 0 && prefs.setup.url === "http://localhost:3000") {
      autoSeededRef.current = true;
      patchSetup(projectKey, {
        url: discoveredServers[0]!.url,
        targetId: `web:${discoveredServers[0]!.url}`,
      });
    }
  }, [discoveredServers, prefs.setup.url, patchSetup, projectKey]);

  const session = useTesterSession(threadRef, prefs.setup);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedStepByLoop, setSelectedStepByLoop] = useState<Record<string, number | null>>({});
  const [activeLoopFilter, setActiveLoopFilter] = useState<number | null>(null);
  const [manualLoginTabId, setManualLoginTabId] = useState<string | null>(null);

  // Track responsive narrow vs wide split
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 900;
      setNarrow(width < 720);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const displayedRun = useMemo(() => {
    if (!session.state) return null;
    if (selectedRunId) {
      return session.state.runs.find((r) => r.id === selectedRunId) ?? session.activeRun;
    }
    return session.activeRun;
  }, [session.state, session.activeRun, selectedRunId]);

  const selectionPartitionKey = `${displayedRun?.id ?? "none"}:${activeLoopFilter ?? displayedRun?.activeLoop ?? 1}`;
  const selectedStepSeq = selectedStepByLoop[selectionPartitionKey] ?? null;

  const setSelectedStep = useCallback(
    (seq: number | null) => {
      setSelectedStepByLoop((prev) => ({ ...prev, [selectionPartitionKey]: seq }));
    },
    [selectionPartitionKey],
  );

  // Auto-select failing step when a run finishes with findings (unless user picked a step manually)
  const prevOutcomeRef = useRef<string | null>(null);
  useEffect(() => {
    if (!displayedRun) return;
    const key = `${displayedRun.id}:${displayedRun.outcome ?? ""}`;
    if (prevOutcomeRef.current === key) return;
    prevOutcomeRef.current = key;

    if (displayedRun.outcome === "findings" && displayedRun.tickets.length > 0) {
      setActiveRailTab(projectKey, "tickets");
      if (selectedStepSeq === null) {
        const failedStep =
          displayedRun.steps.find((s) => s.status === "failed") ?? displayedRun.steps.at(-1);
        if (failedStep) setSelectedStep(failedStep.seq);
      }
    }
  }, [displayedRun, projectKey, selectedStepSeq, setActiveRailTab, setSelectedStep]);

  const selectedStep = useMemo(
    () =>
      selectedStepSeq !== null && displayedRun
        ? displayedRun.steps.find((s) => s.seq === selectedStepSeq) ?? null
        : null,
    [displayedRun, selectedStepSeq],
  );

  // Load evidence frames + ARIA tree on demand whenever a step is selected
  useEffect(() => {
    if (!displayedRun || !selectedStep) return;
    if (selectedStep.hasAfterFrame || selectedStep.hasBeforeFrame || selectedStep.hasA11ySnapshot) {
      void session.loadStepEvidence(displayedRun.id, selectedStep.seq);
    }
  }, [displayedRun?.id, selectedStep?.seq, session.loadStepEvidence]);

  const selectedEvidence =
    displayedRun && selectedStep
      ? session.evidenceCache[`${displayedRun.id}:${selectedStep.seq}`] ?? null
      : null;

  const isRunning = Boolean(
    session.activeRun &&
      (session.activeRun.phase === "preflight" ||
        session.activeRun.phase === "running" ||
        session.activeRun.phase === "paused_human" ||
        session.activeRun.phase === "triaging" ||
        session.activeRun.phase === "fixing" ||
        session.activeRun.phase === "waiting_rebuild"),
  );
  const isPaused = session.activeRun?.phase === "paused_human";

  const openTicketCount = (displayedRun?.tickets ?? []).filter(
    (t) => t.status !== "fixed" && t.status !== "dismissed" && t.category !== "setup_flake",
  ).length;

  // Resizable splitter drag handler
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (narrow || !bodyRef.current) return;
    event.preventDefault();
    const rect = bodyRef.current.getBoundingClientRect();
    const onMove = (moveEvent: PointerEvent) => {
      const ratio = (moveEvent.clientX - rect.left) / Math.max(1, rect.width);
      setStageRatio(projectKey, ratio);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleOpenWorkspaceFile = useCallback(
    (relativePath: string) => {
      useRightPanelStore.getState().openFile(threadRef, relativePath);
    },
    [threadRef],
  );

  const handleToggleFocus = () => {
    useRightPanelStore.getState().setMaximized(threadRef, !focused);
  };

  // Disabled state gate
  if (session.state && !session.state.enabled) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-card text-emerald-500">
          <FlaskConicalIcon className="size-5" />
        </span>
        <div className="max-w-sm space-y-1">
          <h3 className="text-sm font-semibold text-foreground">{gt("App Tester is turned off")}</h3>
          <p className="text-xs text-muted-foreground">
            {gt(
              "Enable App Tester in Settings → Omnitrix → Features to run Vision AI checks, Playwright suites, and multi-loop bug fixing.",
            )}
          </p>
        </div>
        <Button size="sm" variant="outline" render={<Link to="/settings/omnitrix" />}>
          {gt("Open Omnitrix Settings")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      {/* Error toast bar */}
      {session.error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-rose-500/40 bg-rose-500/12 px-3 py-1.5 text-xs text-rose-300"
        >
          <div className="flex items-center gap-1.5">
            <AlertCircleIcon className="size-3.5 shrink-0" />
            <span>{session.error}</span>
          </div>
          <button
            type="button"
            aria-label={gt("Dismiss error")}
            onClick={session.clearError}
            className="text-rose-300/80 hover:text-rose-200"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* Top Launch Bar & Run Status */}
      <TesterLaunchBar
        setup={prefs.setup}
        activeRun={displayedRun}
        capabilities={session.capabilities}
        targets={session.state?.targets ?? []}
        suggestions={session.suggestions?.suggestions ?? []}
        profiles={session.state?.profiles ?? []}
        authProfiles={session.state?.authProfiles ?? []}
        isRunning={isRunning}
        isPaused={isPaused}
        busy={session.busy}
        focused={focused}
        onPatchSetup={(patch) => patchSetup(projectKey, patch, defaultUrl)}
        onReplaceSetup={(next) => replaceSetup(projectKey, next)}
        onStart={async () => {
          setSelectedRunId(null);
          setActiveLoopFilter(null);
          setSelectedStep(null);
          setActiveRailTab(projectKey, "steps");
          await session.dispatchCommand({
            _tag: "start",
            id: randomUUID(),
            setup: prefs.setup,
          });
        }}
        onPause={() => {
          if (session.activeRun) {
            void session.dispatchCommand({
              _tag: "control",
              runId: session.activeRun.id,
              mode: "pause",
            });
          }
        }}
        onResume={() => {
          if (session.activeRun) {
            void session.dispatchCommand({
              _tag: "control",
              runId: session.activeRun.id,
              mode: "resume",
            });
          }
        }}
        onStop={() => {
          if (session.activeRun) {
            void session.dispatchCommand({
              _tag: "control",
              runId: session.activeRun.id,
              mode: "stop",
            });
          }
        }}
        onToggleFocus={handleToggleFocus}
        onSaveProfile={(name) => {
          void session.dispatchCommand({ _tag: "profile", name, setup: prefs.setup });
        }}
        onDeleteProfile={(name) => {
          void session.dispatchCommand({ _tag: "profile", name, setup: null });
        }}
        onBeginManualLogin={async () => {
          const res = await session.dispatchCommand({
            _tag: "authProfile",
            mode: "begin-manual-login",
            url: prefs.setup.url,
          });
          if (res?.manualLoginTabId) {
            setManualLoginTabId(res.manualLoginTabId);
          }
        }}
        onDeleteAuthProfile={(profileId) => {
          void session.dispatchCommand({
            _tag: "authProfile",
            mode: "delete",
            profileId,
          });
        }}
      />

      {/* Multi-loop history & Undo strip */}
      <TesterLoopStrip
        run={displayedRun}
        activeLoopFilter={activeLoopFilter}
        busy={session.busy}
        onSelectLoop={setActiveLoopFilter}
        onUndoFix={async (loopIndex, selectedPaths) => {
          if (!displayedRun) return;
          await session.dispatchCommand({
            _tag: "undoFix",
            runId: displayedRun.id,
            loopIndex,
            ...(selectedPaths ? { selectedPaths } : {}),
          });
        }}
      />

      {/* Main Stage + Contextual Rail Split */}
      <div
        ref={bodyRef}
        className={cn(
          "flex min-h-0 flex-1 overflow-hidden",
          narrow ? "flex-col" : "flex-row",
        )}
      >
        {/* Stage Pane */}
        <div
          className="flex min-h-0 min-w-0 flex-col"
          style={narrow ? { flex: "1 1 55%" } : { width: `${Math.round(prefs.stageRatio * 100)}%` }}
        >
          <TesterLiveStage
            threadRef={threadRef}
            run={displayedRun}
            selectedStep={selectedStep}
            evidence={selectedEvidence}
            visible={visible}
            showOverlays={prefs.showOverlays}
            manualLoginTabId={manualLoginTabId}
            onToggleOverlays={() => setShowOverlays(projectKey, !prefs.showOverlays)}
            onSelectStep={(seq) => setSelectedStep(seq)}
            onJumpToLive={() => setSelectedStep(null)}
            onTakeControl={() => {
              if (session.activeRun) {
                void session.dispatchCommand({
                  _tag: "takeover",
                  runId: session.activeRun.id,
                  mode: "take",
                });
              }
            }}
            onHandBack={(hint) => {
              if (session.activeRun) {
                void session.dispatchCommand({
                  _tag: "takeover",
                  runId: session.activeRun.id,
                  mode: "handback",
                  hint,
                });
              }
            }}
            onSelectPopupTab={(tabId) => {
              if (session.activeRun) {
                void session.dispatchCommand({
                  _tag: "takeover",
                  runId: session.activeRun.id,
                  mode: "select-tab",
                  tabId,
                });
              }
            }}
            onPopupDetected={(tabId) => {
              if (session.activeRun) {
                void session.dispatchCommand({
                  _tag: "takeover",
                  runId: session.activeRun.id,
                  mode: "select-tab",
                  tabId,
                });
              }
            }}
            onSaveManualLogin={async (name) => {
              const res = await session.dispatchCommand({
                _tag: "authProfile",
                mode: "save-session",
                name,
              });
              setManualLoginTabId(null);
              const saved = res?.state.authProfiles.at(-1);
              if (saved) {
                patchSetup(projectKey, { authProfileId: saved.id }, defaultUrl);
              }
            }}
          />
        </div>

        {/* Resizable Split Handle */}
        {!narrow ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={gt("Resize stage and activity rail")}
            onPointerDown={startResize}
            className="w-1 shrink-0 cursor-col-resize bg-border/60 transition-colors hover:bg-emerald-500/60"
          />
        ) : null}

        {/* Right Contextual Rail: Steps | Tickets | History Switcher */}
        <aside
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col bg-card/40",
            narrow && "border-t border-border/80",
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border/70 px-2 py-1.5">
            <div role="tablist" className="flex items-center gap-1">
              <button
                type="button"
                role="tab"
                aria-selected={prefs.activeRailTab === "steps"}
                onClick={() => setActiveRailTab(projectKey, "steps")}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  prefs.activeRailTab === "steps"
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {gt("Steps")}
                {displayedRun ? ` (${displayedRun.steps.length})` : ""}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={prefs.activeRailTab === "tickets"}
                onClick={() => setActiveRailTab(projectKey, "tickets")}
                className={cn(
                  "flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  prefs.activeRailTab === "tickets"
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{gt("Tickets")}</span>
                {openTicketCount > 0 ? (
                  <span className="rounded-full bg-rose-500/20 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-rose-400">
                    {openTicketCount}
                  </span>
                ) : (
                  <span className="text-muted-foreground">({displayedRun?.tickets.length ?? 0})</span>
                )}
              </button>
            </div>

            {/* Run history selector */}
            {(session.state?.runs.length ?? 0) > 1 ? (
              <div className="flex items-center gap-1">
                <HistoryIcon className="size-3 text-muted-foreground" />
                <select
                  aria-label={gt("Select run history")}
                  value={displayedRun?.id ?? ""}
                  onChange={(e) => {
                    setSelectedRunId(e.target.value || null);
                    setActiveLoopFilter(null);
                  }}
                  className="max-w-28 truncate rounded border border-border/70 bg-background px-1 py-0.5 text-[10.5px] text-muted-foreground"
                >
                  {session.state!.runs.map((r, idx) => (
                    <option key={r.id} value={r.id}>
                      #{session.state!.runs.length - idx} · {r.outcome ?? r.phase}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          {prefs.activeRailTab === "steps" ? (
            <TesterStepRail
              run={displayedRun}
              activeLoopFilter={activeLoopFilter}
              selectedStepSeq={selectedStepSeq}
              onSelectStep={(seq) => setSelectedStep(seq)}
            />
          ) : (
            <TesterTicketBoard
              run={displayedRun}
              busy={session.busy}
              onInspectStep={(seq) => setSelectedStep(seq)}
              onDismissTickets={(ticketIds) => {
                if (displayedRun) {
                  void session.dispatchCommand({
                    _tag: "review",
                    runId: displayedRun.id,
                    ticketIds: [...ticketIds],
                    mode: "dismiss",
                  });
                }
              }}
              onReopenTickets={(ticketIds) => {
                if (displayedRun) {
                  void session.dispatchCommand({
                    _tag: "review",
                    runId: displayedRun.id,
                    ticketIds: [...ticketIds],
                    mode: "reopen",
                  });
                }
              }}
              onSaveNote={(ticketId, note) => {
                if (displayedRun) {
                  void session.dispatchCommand({
                    _tag: "review",
                    runId: displayedRun.id,
                    ticketIds: [ticketId],
                    mode: "note",
                    note,
                  });
                }
              }}
              onHandoff={async (handoff) => {
                if (!displayedRun) return;
                await session.dispatchCommand({
                  _tag: "review",
                  runId: displayedRun.id,
                  ticketIds: [...handoff.ticketIds],
                  mode: handoff.mode,
                  destination: handoff.destination,
                  note: handoff.note,
                });
              }}
              onCancelCountdown={() => {
                if (session.activeRun) {
                  void session.dispatchCommand({
                    _tag: "control",
                    runId: session.activeRun.id,
                    mode: "cancel-countdown",
                  });
                }
              }}
              onSwitchCountdownToReview={() => {
                if (session.activeRun) {
                  void session.dispatchCommand({
                    _tag: "control",
                    runId: session.activeRun.id,
                    mode: "switch-to-review",
                  });
                }
              }}
              onExportRegression={async (format, ticketIds, writeToWorkspace) => {
                if (!displayedRun) return null;
                const res = await session.dispatchCommand({
                  _tag: "exportRegression",
                  runId: displayedRun.id,
                  format,
                  ticketIds: [...ticketIds],
                  writeToWorkspace,
                });
                return res?.exported ?? null;
              }}
              onExportArtifacts={async () => {
                if (!displayedRun) return;
                await session.dispatchCommand({
                  _tag: "exportArtifacts",
                  runId: displayedRun.id,
                });
              }}
              onOpenWorkspaceFile={handleOpenWorkspaceFile}
            />
          )}
        </aside>
      </div>

      {/* Collapsible Bottom Diagnostics Drawer */}
      <TesterDiagnosticsDrawer
        run={displayedRun}
        selectedStep={selectedStep}
        evidence={selectedEvidence}
        open={prefs.diagnosticsOpen}
        onToggleOpen={() => setDiagnosticsOpen(projectKey, !prefs.diagnosticsOpen)}
        onOpenWorkspaceFile={handleOpenWorkspaceFile}
      />
    </div>
  );
}

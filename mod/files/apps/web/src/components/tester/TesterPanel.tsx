import { Link, useNavigate } from "@tanstack/react-router";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type ScopedThreadRef,
  type TesterRun,
  type TesterSetup,
  ThreadId,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import {
  EllipsisIcon,
  RotateCcwIcon,
  Settings2Icon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { useComposerHandleContext } from "~/composerHandleContext";
import { observeResize } from "~/lib/observeResize";
import { cn, randomUUID } from "~/lib/utils";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useRightPanelStore } from "~/rightPanelStore";
import { useThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useTesterPreflight, useTesterSession } from "~/state/testerAtoms";
import {
  NO_TRIAGE,
  type TesterScreen,
  updateTesterScreen,
  useTesterMemory,
} from "~/state/testerMemory";
import {
  ALL_TESTER_ANSWERS,
  resolveTesterPreferences,
  testerProjectKey,
  useTesterPreferencesStore,
} from "~/testerPreferencesStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { JuryriggDial, JuryriggIcon } from "./Juryrigg";
import { Field } from "./parts";
import { FixProgress } from "./results/FixProgress";
import { TesterResults } from "./results/TesterResults";
import {
  appLabel,
  parseAddress,
  resolveSetup,
  runnableSetup,
  type SetupFacts,
} from "./setup/setupFlow.logic";
import { SetupFlow } from "./setup/SetupFlow";
import { useTesterModels } from "./setup/useTesterModels";
import {
  takeTesterShortcut,
  type TesterShortcut,
  usePendingTesterShortcut,
} from "./testerShortcuts";
import { TesterSignIn } from "./TesterSignIn";
import {
  fixingLoop,
  isRunActive,
  resolveTesterView,
  runHeadline,
  type TesterView,
} from "./testerRun.logic";
import { TesterWatch } from "./watch/TesterWatch";

export interface TesterPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
}

/** Juryrigg, the Omnitrix's app tester, in the right panel: set up a test, watch it, then go through what it found. */
export default function TesterPanel(props: TesterPanelProps) {
  const gt = useGT();
  const thread = useThreadShell(props.threadRef);
  const composer = useComposerHandleContext();
  if (thread) return <TesterWorkspace key={scopedThreadKey(props.threadRef)} {...props} />;
  return (
    <TesterNotice
      title={gt("Send a first message, then come back")}
      detail={gt("Juryrigg tests a thread's app and changes, and this one hasn't started yet.")}
      action={
        composer ? (
          <Button variant="outline" onClick={() => composer.current?.focusAtEnd()}>
            {gt("Go to the message box")}
          </Button>
        ) : null
      }
    />
  );
}

function TesterNotice(props: {
  readonly title: string;
  readonly detail: string;
  readonly action: ReactNode;
}) {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <JuryriggIcon />
        </EmptyMedia>
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.detail}</EmptyDescription>
      </EmptyHeader>
      {props.action ? <EmptyContent>{props.action}</EmptyContent> : null}
    </Empty>
  );
}

function TesterWorkspace({ threadRef, visible }: TesterPanelProps) {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const { environmentId } = threadRef;
  const thread = useThreadShell(threadRef);
  const environment = useEnvironment(environmentId);
  const connected = environment === null || environment.connection.phase === "connected";
  const projectId = thread?.projectId ?? null;
  const projectKey = testerProjectKey(environmentId, projectId ?? "");

  const store = useTesterPreferencesStore();
  const preferences = resolveTesterPreferences(store.byProject, projectKey, store.newProjectSetups);
  const defaultModel = store.defaultModels[environmentId];

  const session = useTesterSession(threadRef);
  const { state, activeRun, dispatchCommand, loadStepEvidence } = session;
  const modelChecks = state?.modelChecks ?? NO_CHECKS;
  const models = useTesterModels({
    environmentId,
    projectId,
    threadSelection: thread?.modelSelection ?? null,
    savedSelection: preferences.setup.testerModel,
    savedLocator: preferences.setup.locatorModel,
    defaultSelection: defaultModel,
    modelChecks,
  });
  const facts: SetupFacts = {
    targets: state?.targets ?? [],
    testers: (state?.adapters ?? []).filter((adapter) => adapter.kind === "provider"),
    customTesters: state?.customTesters ?? [],
    suggestions: session.suggestions,
    modelChecks,
    recommendedModel: models.recommendedModel,
    modelProblem: models.modelProblem,
    modelName: models.modelName,
    fixerProblem: models.fixers.modelProblem,
    fixerName: models.fixers.modelName,
  };
  const setup = resolveSetup(preferences, facts);
  const runnable = runnableSetup(setup, facts.testers);
  const { preflight, check } = useTesterPreflight(
    threadRef,
    runnable,
    // Allowing a project's command changes the answer without changing the setup.
    JSON.stringify(state?.customTesters ?? []),
  );

  // The screen follows the run until the person picks another one.
  const threadKey = scopedThreadKey(threadRef);
  const { picked, pastRunId, selection, signInTabId, openStep, triage, tip } =
    useTesterMemory(threadKey).screen;
  const go = (patch: Partial<TesterScreen>) => updateTesterScreen(threadKey, patch);
  const [naming, setNaming] = useState(false);
  /** Set by a shortcut: start as soon as the setup is known to work. */
  const [autoStart, setAutoStart] = useState(false);
  const [wantsControl, setWantsControl] = useState(false);
  /** Changes when a setup is replaced from outside the flow, which has to start over then. */
  const [setupVersion, setSetupVersion] = useState(0);

  const run = state?.runs.find((candidate) => candidate.id === pastRunId) ?? activeRun;
  const isPast = run !== null && run.id !== activeRun?.id;
  const natural = resolveTesterView(run);
  const selectedStep =
    run && selection?.runId === run.id
      ? (run.steps.find((step) => step.seq === selection.seq) ?? null)
      : null;
  // A finished test doesn't pull the person away from a step they opened.
  const lingering = natural === "results" && selectedStep !== null;
  const moment = `${run?.id ?? ""}:${natural}`;
  const view: TesterView =
    picked &&
    (picked.during === moment ||
      // Finishing doesn't pull the person out of the setup they're working on either.
      (picked.view === "setup" && picked.during.startsWith(`${run?.id ?? ""}:`)) ||
      (lingering && picked.view === "watch"))
      ? picked.view
      : lingering
        ? "watch"
        : natural;
  const show = (next: TesterView) => {
    go({
      picked: { view: next, during: moment },
      ...(next === "watch" ? {} : { selection: null }),
    });
  };

  const selectStep = (seq: number | null) =>
    go({ selection: run && seq !== null ? { runId: run.id, seq } : null });
  const runId = run?.id ?? null;
  const loadEvidence = useStableCallback((seq: number) => {
    if (runId) void loadStepEvidence(runId, seq);
  });
  const selectedSeq = selectedStep?.seq ?? null;
  const selectedHasEvidence = Boolean(
    selectedStep?.hasAfterFrame || selectedStep?.hasBeforeFrame || selectedStep?.hasA11ySnapshot,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the server for the open step's pictures, which can arrive after the step was opened.
  useEffect(() => {
    if (selectedSeq !== null && selectedHasEvidence) loadEvidence(selectedSeq);
  }, [selectedSeq, selectedHasEvidence, loadEvidence]);
  const evidenceFor = (seq: number) =>
    run ? (session.evidenceCache[`${run.id}:${seq}`] ?? null) : null;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follows the panel's width, which the person changes by dragging.
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    return observeResize(element, ([entry]) => setNarrow((entry?.contentRect.width ?? 0) < 720));
  }, []);

  const startRun = async (next: TesterSetup) => {
    const result = await dispatchCommand({ _tag: "start", id: randomUUID(), setup: next });
    if (!result) return;
    go({ pastRunId: null, selection: null, picked: null });
  };
  const editSetup = (next?: TesterSetup) => {
    if (next) {
      store.replaceSetup(projectKey, next, { chosen: ALL_TESTER_ANSWERS, setupDone: true });
      setSetupVersion((version) => version + 1);
      go({ openStep: null });
    }
    show("setup");
  };
  const openThread = (threadId: string) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, ThreadId.make(threadId))),
    });
  const openFile = (path: string) => useRightPanelStore.getState().openFile(threadRef, path);

  const composer = useComposerHandleContext();
  const askAgentToStartApp = () => {
    composer?.current?.insertTextAtEnd(
      gt("Start this project's app so it can be tested, and leave it running."),
      { ensureLeadingBoundary: true },
    );
    composer?.current?.focusAtEnd();
  };

  const running = activeRun !== null && isRunActive(activeRun);
  const runShortcut = useStableCallback((shortcut: TesterShortcut) => {
    go({ pastRunId: null, selection: null });
    if (shortcut === "test-changes" && !running) {
      store.answer(projectKey, { runMode: "diff-sweep" }, ["goal"]);
      setSetupVersion((version) => version + 1);
      // Someone who never finished the setup gets the questions, not a surprise test.
      setAutoStart(preferences.setupDone);
      go({
        picked: { view: "setup", during: `${activeRun?.id ?? ""}:${resolveTesterView(activeRun)}` },
        ...(preferences.setupDone ? { openStep: null } : {}),
      });
      return;
    }
    go({ picked: null });
    if (!running) return;
    if (shortcut === "take-control") setWantsControl(true);
    if (shortcut === "stop") {
      void dispatchCommand({ _tag: "control", runId: activeRun.id, mode: "stop" });
    }
  });
  const pressed = usePendingTesterShortcut(scopedThreadKey(threadRef));
  const canAct = connected && state?.enabled === true && session.suggestions !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Acts on a key press that may have opened this panel, once the server's state has arrived.
  useEffect(() => {
    if (!pressed || !canAct) return;
    const shortcut = takeTesterShortcut(pressed);
    if (shortcut) runShortcut(shortcut);
  }, [pressed, canAct, runShortcut]);

  if (state && !state.enabled) {
    return (
      <TesterNotice
        title={gt("Juryrigg Tester is turned off")}
        detail={gt("Turn it on in Omnitrix settings to test the app you're building.")}
        action={
          <Button variant="outline" render={<Link to="/settings/omnitrix" />}>
            {gt("Open Omnitrix settings")}
          </Button>
        }
      />
    );
  }

  const notice = !connected ? (
    <p
      role="status"
      className="mb-3 flex items-center justify-center gap-2 text-muted-foreground text-sm"
    >
      <Spinner size="md" />
      {gt("Reconnecting. A running test keeps going.")}
    </p>
  ) : session.error ? (
    <Alert variant="error" className="mx-auto mb-3 max-w-[600px]">
      <TriangleAlertIcon />
      <AlertDescription>{session.error}</AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline" onClick={session.clearError}>
          {gt("Dismiss")}
        </Button>
      </AlertAction>
    </Alert>
  ) : null;
  const busy = session.busy || !connected;

  const body = () => {
    if (!state) {
      return session.error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="max-w-sm text-foreground text-sm">{session.error}</p>
          <Button
            variant="outline"
            onClick={() => {
              session.clearError();
              void session.refresh();
            }}
          >
            {gt("Try again")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center" role="status">
          <JuryriggDial state="running" className="size-16" />
          <span className="sr-only">{gt("Opening Juryrigg")}</span>
        </div>
      );
    }
    if (signInTabId) {
      return (
        <TesterSignIn
          threadRef={threadRef}
          tabId={signInTabId}
          visible={visible}
          busy={busy}
          notice={notice}
          suggestedName={parseAddress(setup.url)?.host ?? ""}
          onCancel={() => {
            go({ signInTabId: null });
            void dispatchCommand({ _tag: "authProfile", mode: "cancel-manual-login" });
          }}
          onSave={async (name) => {
            const result = await dispatchCommand({
              _tag: "authProfile",
              mode: "save-session",
              name,
            });
            if (!result) return;
            go({ signInTabId: null });
            const saved = result.state.authProfiles.find((profile) => profile.name === name);
            if (saved) store.answer(projectKey, { authProfileId: saved.id });
          }}
        />
      );
    }
    if (view === "setup" || !run) {
      return (
        <SetupFlow
          key={`${projectKey}:${setupVersion}`}
          environmentId={environmentId}
          preferences={preferences}
          setup={setup}
          facts={facts}
          models={models}
          state={state}
          busy={busy}
          preflight={preflight}
          notice={
            activeRun && isRunActive(activeRun) ? (
              <p className="mb-3 text-center text-muted-foreground text-sm">
                {gt("A test is running. Changes here are for the next one.")}
              </p>
            ) : (
              notice
            )
          }
          canStart={connected && !(activeRun && isRunActive(activeRun))}
          isDefaultModel={
            defaultModel !== undefined &&
            setup.testerModel !== undefined &&
            modelSelectionsEqual(defaultModel, setup.testerModel)
          }
          onCheck={check}
          onCommand={dispatchCommand}
          onAnswer={(patch, chosen) => store.answer(projectKey, patch, chosen)}
          open={openStep}
          onOpen={(step) => go({ openStep: step })}
          onSettled={(settled) => store.update(projectKey, { settled })}
          onDone={() => store.replaceSetup(projectKey, setup, { setupDone: true })}
          onStart={async () => {
            store.replaceSetup(projectKey, setup, { setupDone: true });
            await startRun(runnable);
          }}
          onSave={() => setNaming(true)}
          autoStart={autoStart}
          onAutoStartUsed={() => setAutoStart(false)}
          onAskAgentToStartApp={composer ? askAgentToStartApp : null}
          onLookAgain={async () => {
            await Promise.all([session.refresh(), check()]);
          }}
          onOpenDevices={() => useRightPanelStore.getState().open(threadRef, "device")}
          onSignIn={async () => {
            const result = await dispatchCommand({
              _tag: "authProfile",
              mode: "begin-manual-login",
              url: runnable.url,
            });
            if (result?.manualLoginTabId) go({ signInTabId: result.manualLoginTabId });
          }}
          onChangeDefaultModel={(on) =>
            store.setDefaultModel(environmentId, on ? (setup.testerModel ?? null) : null)
          }
        />
      );
    }
    if (view === "watch") {
      return (
        <TesterWatch
          key={run.id}
          tip={tip?.runId === run.id ? tip.text : ""}
          onTip={(text) => go({ tip: { runId: run.id, text } })}
          threadRef={threadRef}
          run={run}
          visible={visible}
          narrow={narrow}
          busy={busy}
          models={models}
          modelChecks={modelChecks}
          selectedStep={selectedStep}
          evidence={selectedStep ? evidenceFor(selectedStep.seq) : null}
          showOverlays={preferences.showOverlays}
          diagnosticsOpen={preferences.diagnosticsOpen}
          stageRatio={preferences.stageRatio}
          notice={notice}
          onCommand={dispatchCommand}
          onSelectStep={selectStep}
          wantsControl={wantsControl}
          onControlAnswered={() => setWantsControl(false)}
          onToggleOverlays={() =>
            store.update(projectKey, { showOverlays: !preferences.showOverlays })
          }
          onToggleDiagnostics={() =>
            store.update(projectKey, { diagnosticsOpen: !preferences.diagnosticsOpen })
          }
          onResize={(stageRatio) => store.update(projectKey, { stageRatio })}
          onOpenFile={openFile}
          onSeeResults={() => show("results")}
        />
      );
    }
    if (run.autoCountdown || fixingLoop(run)) {
      return (
        <FixProgress
          run={run}
          busy={busy}
          notice={notice}
          fixerName={models.fixers.modelName}
          onCommand={dispatchCommand}
          onOpenThread={openThread}
        />
      );
    }
    const round = `${run.id}:${run.activeLoop}`;
    const current = triage?.round === round ? triage : NO_TRIAGE;
    return (
      <TesterResults
        key={round}
        environmentId={environmentId}
        models={models}
        triage={current}
        onTriage={(patch) => go({ triage: { ...current, ...patch, round } })}
        run={run}
        readOnly={isPast}
        narrow={narrow}
        busy={busy}
        threadBusy={thread?.runtime?.status === "running"}
        modelName={run.setup.testerModel ? models.modelName(run.setup.testerModel) : null}
        notice={notice}
        evidenceFor={evidenceFor}
        onLoadEvidence={loadEvidence}
        onCommand={dispatchCommand}
        onSeeStep={(seq) => {
          go({
            selection: { runId: run.id, seq },
            picked: { view: "watch", during: moment },
          });
        }}
        onRun={startRun}
        onEditSetup={() => (isPast ? editSetup(run.setup) : show("setup"))}
        onOpenThread={openThread}
        onOpenFile={openFile}
      />
    );
  };

  const stages: ReadonlyArray<{ readonly id: TesterView; readonly label: string }> = [
    { id: "setup", label: gt("Set up") },
    { id: "watch", label: gt("Watch") },
    { id: "results", label: gt("Results") },
  ];
  const runs = state?.runs ?? [];

  return (
    <div
      ref={rootRef}
      className="@container/tester flex h-full min-h-0 flex-col bg-background text-foreground"
    >
      <header className="flex shrink-0 items-center gap-1 border-border border-b px-3 py-2">
        <nav aria-label={gt("Juryrigg Tester")} className="flex items-center gap-0.5">
          {stages.map((stage) => (
            <Button
              key={stage.id}
              size="sm"
              variant={view === stage.id ? "secondary" : "ghost-muted"}
              aria-current={view === stage.id ? "page" : undefined}
              disabled={
                signInTabId !== null ||
                (stage.id !== "setup" && !run) ||
                (stage.id === "results" && natural === "watch")
              }
              onClick={() => show(stage.id)}
            >
              {stage.label}
            </Button>
          ))}
        </nav>
        {isPast && run ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto min-w-0"
            onClick={() => {
              go({ pastRunId: null, picked: null });
            }}
          >
            {gt("Back to the latest")}
          </Button>
        ) : null}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                className={cn(!isPast && "ml-auto")}
                aria-label={gt("More Juryrigg options")}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {(state?.profiles.length ?? 0) > 0 ? (
              <MenuSub>
                <MenuSubTrigger>{gt("Saved setups")}</MenuSubTrigger>
                <MenuSubPopup>
                  {state?.profiles.map((profile) => (
                    <MenuItem key={profile.name} onClick={() => editSetup(profile.setup)}>
                      {profile.name}
                    </MenuItem>
                  ))}
                  <MenuSeparator />
                  <MenuSub>
                    <MenuSubTrigger>{gt("Delete a setup")}</MenuSubTrigger>
                    <MenuSubPopup>
                      {state?.profiles.map((profile) => (
                        <MenuItem
                          key={profile.name}
                          onClick={() =>
                            void dispatchCommand({
                              _tag: "profile",
                              name: profile.name,
                              setup: null,
                            })
                          }
                        >
                          <Trash2Icon />
                          {profile.name}
                        </MenuItem>
                      ))}
                    </MenuSubPopup>
                  </MenuSub>
                </MenuSubPopup>
              </MenuSub>
            ) : null}
            {(state?.authProfiles.length ?? 0) > 0 ? (
              <MenuSub>
                <MenuSubTrigger>{gt("Delete a saved sign-in")}</MenuSubTrigger>
                <MenuSubPopup>
                  {state?.authProfiles.map((profile) => (
                    <MenuItem
                      key={profile.id}
                      onClick={() => {
                        if (setup.authProfileId === profile.id) {
                          store.answer(projectKey, { authProfileId: null });
                        }
                        void dispatchCommand({
                          _tag: "authProfile",
                          mode: "delete",
                          profileId: profile.id,
                        });
                      }}
                    >
                      <Trash2Icon />
                      {profile.name}
                    </MenuItem>
                  ))}
                </MenuSubPopup>
              </MenuSub>
            ) : null}
            {runs.length > 0 ? (
              <MenuSub>
                <MenuSubTrigger>{gt("Past tests")}</MenuSubTrigger>
                <MenuSubPopup className="max-w-80">
                  {runs.map((past) => (
                    <MenuItem
                      key={past.id}
                      onClick={() => {
                        go({ pastRunId: past.id, picked: null, selection: null });
                      }}
                    >
                      <span className="min-w-0">
                        <MenuItemLabel>
                          {isRunActive(past) ? gt("Running now") : runHeadline(past, resolve).title}
                        </MenuItemLabel>
                        <MenuItemDetail>
                          {pastRunDetail(past, appLabel(past.setup, facts))}
                        </MenuItemDetail>
                      </span>
                    </MenuItem>
                  ))}
                </MenuSubPopup>
              </MenuSub>
            ) : null}
            <MenuItem
              onClick={() => {
                store.reset(projectKey);
                go({ openStep: undefined });
                setSetupVersion((version) => version + 1);
                show("setup");
              }}
            >
              <RotateCcwIcon />
              {gt("Reset to recommended")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem render={<Link to="/settings/omnitrix" />}>
              <Settings2Icon />
              {gt("Juryrigg Tester settings")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </header>
      {body()}
      {naming ? (
        <SaveSetupDialog
          onClose={() => setNaming(false)}
          onSave={async (name) => {
            const saved = await dispatchCommand({ _tag: "profile", name, setup: runnable });
            if (saved) setNaming(false);
          }}
        />
      ) : null}
    </div>
  );
}

const NO_CHECKS: ReadonlyArray<never> = [];

function pastRunDetail(run: TesterRun, app: string): string {
  const when = new Date(run.startedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${when}, ${app}`;
}

function SaveSetupDialog(props: {
  readonly onClose: () => void;
  readonly onSave: (name: string) => Promise<void>;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="max-w-md">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) void props.onSave(name.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt("Save setup")}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Field label={gt("Name")} help={gt("Find it later under Saved setups in the menu.")}>
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  autoFocus
                  maxLength={200}
                  value={name}
                  placeholder={gt("Checkout on phone")}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={props.onClose}>
              {gt("Cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              {gt("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

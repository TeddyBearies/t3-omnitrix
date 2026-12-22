import type {
  EnvironmentId,
  ModelSelection,
  TesterCommand,
  TesterCommandResult,
  TesterSetup,
  TesterState,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import type {
  TesterAnswer,
  TesterProjectPreferences,
  TesterSetupPatch,
} from "~/testerPreferencesStore";
import { JuryriggIntro } from "../Juryrigg";
import { Screen } from "../parts";
import { AiStep } from "./AiStep";
import { AppStep } from "./AppStep";
import { GoalStep } from "./GoalStep";
import { RulesStep } from "./RulesStep";
import {
  currentTester,
  firstIssue,
  readySentence,
  recommendTester,
  runnableSetup,
  SETUP_STEPS,
  type SetupFacts,
  type SetupStepId,
  stepIssue,
  type StepIssue,
  stepSummary,
  type TesterPreflight,
  uncheckedModels,
} from "./setupFlow.logic";
import { TesterStep } from "./TesterStep";
import type { TesterModels } from "./useTesterModels";

export interface SetupFlowProps {
  readonly environmentId: EnvironmentId;
  readonly preferences: TesterProjectPreferences;
  readonly setup: TesterSetup;
  readonly facts: SetupFacts;
  readonly models: TesterModels;
  readonly state: TesterState;
  readonly busy: boolean;
  readonly preflight: TesterPreflight;
  /** False while a test is running or the server is out of reach. */
  readonly canStart: boolean;
  readonly isDefaultModel: boolean;
  readonly onCheck: () => Promise<TesterPreflight>;
  readonly onCommand: (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;
  readonly onAnswer: (patch: TesterSetupPatch, chosen?: ReadonlyArray<TesterAnswer>) => void;
  readonly onDone: () => void;
  readonly onStart: () => Promise<void>;
  readonly onSave: () => void;
  /** Start without another click, unless a question needs the person first. */
  readonly autoStart: boolean;
  readonly onAutoStartUsed: () => void;
  /** Null when there is no message box to put the request in. */
  readonly onAskAgentToStartApp: (() => void) | null;
  readonly onLookAgain: () => void;
  readonly onOpenDevices: () => void;
  readonly onSignIn: () => void | Promise<void>;
  readonly onChangeDefaultModel: (isDefault: boolean) => void;
  readonly notice: ReactNode;
}

/**
 * Setup as one question at a time. Finished questions fold into a line that says what was
 * answered, so the finished setup is its own summary.
 */
export function SetupFlow(props: SetupFlowProps) {
  const gt = useGT();
  const resolve = useMessages();
  const { setup, facts, preflight, state, onAnswer } = props;
  const done = props.preferences.setupDone;
  const [open, setOpen] = useState<SetupStepId | null>(done ? null : "app");
  const [reached, setReached] = useState(done ? SETUP_STEPS.length : 0);
  const [working, setWorking] = useState<"checking" | "starting" | null>(null);
  const [reopened, setReopened] = useState<SetupStepId | null>(null);
  const moveFocus = useRef(false);

  const tester = currentTester(setup, facts.testers);
  const needsModel = tester?.needsModel === true;
  const finished = reached >= SETUP_STEPS.length;
  const openIndex = open ? SETUP_STEPS.indexOf(open) : -1;
  const issue = open ? stepIssue(open, setup, facts, preflight, resolve) : null;
  const blocker = finished ? firstIssue(setup, facts, preflight, resolve) : null;
  const unchecked = uncheckedModels(setup, facts);

  const goTo = (step: SetupStepId | null) => {
    moveFocus.current = true;
    setReopened(null);
    setOpen(step);
  };

  // An answer that stopped fitting reopens its own question. It stays open until the person is
  // done with it, even if the problem goes away on its own.
  if (finished && open === null && blocker && working === null) {
    setOpen(blocker.step);
    setReopened(blocker.step);
  }

  /** The keyboard follows the flow to whatever it shows next. */
  const focusWhenMoved = (element: HTMLElement | null) => {
    if (!element || !moveFocus.current) return;
    moveFocus.current = false;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
  };

  const next = (from: SetupStepId): SetupStepId | null => {
    const index = SETUP_STEPS.indexOf(from);
    const candidate = SETUP_STEPS[index + 1];
    return candidate === "ai" && !needsModel ? "rules" : (candidate ?? null);
  };

  /** Shows each unchecked model a picture. False when one can't be used as chosen. */
  const checkModels = async (selections: ReadonlyArray<ModelSelection>): Promise<boolean> => {
    for (const modelSelection of selections) {
      const result = await props.onCommand({ _tag: "checkModel", modelSelection });
      if (result?.modelCheck?.result !== "sees") return false;
    }
    return true;
  };

  /** Settles what only the server or the model can answer for a step. */
  const settle = async (step: SetupStepId): Promise<StepIssue | "model" | null> => {
    const known = stepIssue(step, setup, facts, preflight, resolve);
    if (known?.kind === "answer") return known;
    if (step === "ai") return (await checkModels(unchecked)) ? null : "model";
    if (step !== "app" && step !== "tester") return known;
    const fresh =
      preflight.status === "done" && preflight.capabilities.ready
        ? preflight
        : await props.onCheck();
    return stepIssue(step, setup, facts, fresh, resolve);
  };

  const advance = async () => {
    if (!open || working) return;
    setWorking("checking");
    const problem = await settle(open);
    setWorking(null);
    if (problem) return;
    if (finished) {
      goTo(null);
      return;
    }
    const following = next(open);
    setReached(following ? SETUP_STEPS.indexOf(following) : SETUP_STEPS.length);
    if (!following) props.onDone();
    goTo(following);
  };

  /** Accepts what's filled in from here on, stopping at the first question that needs a person. */
  const acceptRest = async () => {
    if (!open || working) return;
    setWorking("checking");
    let step: SetupStepId | null = open;
    while (step) {
      // The model check spends a little of the person's plan, so it waits for their click.
      const problem =
        step === "ai" && unchecked.length > 0 && step !== open ? "model" : await settle(step);
      if (problem) break;
      step = next(step);
    }
    setWorking(null);
    setReached(step ? Math.max(reached, SETUP_STEPS.indexOf(step)) : SETUP_STEPS.length);
    if (!step) props.onDone();
    goTo(step);
  };

  const start = async () => {
    if (working) return;
    setWorking("starting");
    const fresh = await props.onCheck();
    const problem = firstIssue(setup, facts, fresh, resolve);
    if (problem) {
      setWorking(null);
      goTo(problem.step);
      setReopened(problem.step);
      return;
    }
    if (fresh.status !== "done" || !(await checkModels(unchecked))) {
      setWorking(null);
      if (fresh.status === "done") goTo("ai");
      return;
    }
    await props.onStart();
    setWorking(null);
  };

  const startUnasked = useStableCallback(() => {
    props.onAutoStartUsed();
    if (open === null && preflight.status === "done") void start();
  });
  const autoStartSettled =
    props.autoStart &&
    working === null &&
    (open !== null || (props.canStart && preflight.status !== "checking"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts the test a shortcut asked for, after the server has checked the setup.
  useEffect(() => {
    if (autoStartSettled) startUnasked();
  }, [autoStartSettled, startUnasked]);

  const continueOnEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.target instanceof HTMLInputElement && !/checkbox|radio/.test(event.target.type)) {
      event.preventDefault();
      if (issue?.kind !== "answer") void advance();
    }
  };

  const questions: Record<SetupStepId, { readonly name: string; readonly question: string }> = {
    app: { name: gt("App"), question: gt("What do you want to test?") },
    goal: { name: gt("Goal"), question: gt("What should it check?") },
    tester: { name: gt("Tester"), question: gt("Who should test it?") },
    ai: { name: gt("AI"), question: gt("Which AI should do the testing?") },
    rules: { name: gt("Rules"), question: gt("What should happen while it runs?") },
  };

  const body: Record<SetupStepId, ReactNode> = {
    app: (
      <AppStep
        setup={setup}
        targets={facts.targets}
        signIns={state.authProfiles}
        busy={props.busy}
        onAnswer={onAnswer}
        onLookAgain={props.onLookAgain}
        onAskAgentToStartApp={props.onAskAgentToStartApp}
        onOpenDevices={props.onOpenDevices}
        onSignIn={() => void props.onSignIn()}
      />
    ),
    goal: (
      <GoalStep
        setup={setup}
        suggestions={facts.suggestions}
        onAnswer={onAnswer}
        onSuggestChecks={
          setup.testerModel && facts.modelProblem(setup.testerModel) === null
            ? async () => {
                const result = await props.onCommand({
                  _tag: "suggestChecks",
                  modelSelection: setup.testerModel!,
                  goal: "",
                });
                return result?.suggestedChecks ?? null;
              }
            : null
        }
      />
    ),
    tester: (
      <TesterStep
        setup={setup}
        testers={facts.testers}
        recommendedId={recommendTester(setup, facts)?.id ?? null}
        onAnswer={onAnswer}
      />
    ),
    ai: (
      <AiStep
        environmentId={props.environmentId}
        setup={setup}
        models={props.models}
        modelChecks={facts.modelChecks}
        reason={
          props.preferences.chosen.includes("model")
            ? null
            : (facts.recommendedModel?.reason ?? null)
        }
        isDefault={props.isDefaultModel}
        supportsPrice={tester?.limits?.includes("cost") === true}
        onAnswer={onAnswer}
        onChangeDefault={props.onChangeDefaultModel}
      />
    ),
    rules: <RulesStep setup={setup} tester={tester} onAnswer={onAnswer} />,
  };

  const primaryLabel =
    working === "checking"
      ? gt("Checking…")
      : open === "ai" && unchecked.length > 0
        ? gt("Check and continue")
        : finished
          ? gt("Done")
          : gt("Continue");

  const footer = open ? (
    <>
      {!finished && openIndex > 0 ? (
        <Button
          variant="ghost"
          disabled={working !== null}
          onClick={() => {
            const previous = SETUP_STEPS[openIndex - 1]!;
            goTo(previous === "ai" && !needsModel ? "tester" : previous);
          }}
        >
          {gt("Back")}
        </Button>
      ) : null}
      {!finished ? (
        <Button
          variant="ghost-muted"
          disabled={working !== null || issue?.kind === "answer"}
          onClick={() => void acceptRest()}
        >
          <span className="@md/tester:hidden">{gt("Use recommended")}</span>
          <span className="hidden @md/tester:inline">{gt("Use recommended for the rest")}</span>
        </Button>
      ) : null}
      <Button
        className="ml-auto"
        disabled={working !== null || issue?.kind === "answer"}
        onClick={() => void advance()}
      >
        {working ? <Spinner /> : null}
        {primaryLabel}
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost-muted" onClick={props.onSave}>
        {gt("Save setup")}
      </Button>
      <Button
        className="ml-auto"
        disabled={
          !props.canStart || working !== null || blocker !== null || preflight.status === "failed"
        }
        onClick={() => void start()}
      >
        {working ? <Spinner /> : null}
        {working ? gt("Starting…") : gt("Start test")}
      </Button>
    </>
  );

  return (
    <Screen
      footer={footer}
      notice={
        <>
          {props.notice}
          {preflight.status === "failed" ? (
            <Alert variant="error" className="mx-auto mb-3 max-w-[600px]">
              <TriangleAlertIcon />
              <AlertDescription>
                {gt("Couldn't check this setup: {reason}", { reason: resolve(preflight.message) })}
              </AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => void props.onCheck()}>
                  {gt("Check again")}
                </Button>
              </AlertAction>
            </Alert>
          ) : null}
        </>
      }
    >
      <JuryriggIntro done={reached} total={SETUP_STEPS.length} />
      <ol className="divide-y divide-border border-border border-t">
        {SETUP_STEPS.map((step, index) => {
          const isOpen = open === step;
          const skipped = step === "ai" && !needsModel;
          const answered = !isOpen && index < reached;
          const { name, question } = questions[step];
          const marker = (
            <span
              aria-hidden
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs",
                answered
                  ? "border-transparent bg-success/16 text-success-foreground"
                  : isOpen
                    ? "border-primary text-foreground"
                    : "border-border text-muted-foreground",
              )}
            >
              {answered ? <CheckIcon className="size-3.5" /> : index + 1}
            </span>
          );
          return (
            <li key={step} aria-current={isOpen ? "step" : undefined}>
              {isOpen ? (
                <section onKeyDown={continueOnEnter} className="py-4">
                  <div className="mb-4 flex items-center gap-3">
                    {marker}
                    <h3
                      ref={focusWhenMoved}
                      tabIndex={-1}
                      className="font-semibold text-foreground text-lg leading-snug outline-none"
                    >
                      {question}
                    </h3>
                  </div>
                  <div className="space-y-4 @md/tester:ps-9">
                    {issue && (reopened === step || issue.kind === "check") ? (
                      <Alert variant="warning" role="status">
                        <TriangleAlertIcon />
                        <AlertDescription>
                          {reopened === step
                            ? gt("Needs another look. {reason}", { reason: issue.message })
                            : issue.message}
                        </AlertDescription>
                        {issue.kind === "check" ? (
                          <AlertAction>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => void props.onCheck()}
                            >
                              {gt("Try again")}
                            </Button>
                          </AlertAction>
                        ) : null}
                      </Alert>
                    ) : null}
                    {body[step]}
                    {issue?.kind === "answer" && reopened !== step ? (
                      <p role="status" className="text-sm text-muted-foreground">
                        {issue.message}
                      </p>
                    ) : null}
                  </div>
                </section>
              ) : (
                <button
                  type="button"
                  disabled={!answered || skipped || working !== null}
                  onClick={() => goTo(step)}
                  className="group flex min-h-12 w-full items-center gap-3 rounded-md py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {marker}
                  <span
                    className={cn(
                      "w-11 shrink-0 text-sm @md/tester:w-14",
                      answered ? "font-medium text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {name}
                  </span>
                  <span className="line-clamp-2 min-w-0 flex-1 text-foreground text-sm">
                    {answered ? stepSummary(step, setup, facts, resolve) : null}
                  </span>
                  {answered && !skipped ? (
                    <span className="shrink-0 text-muted-foreground text-sm group-hover:text-foreground">
                      {gt("Change")}
                    </span>
                  ) : null}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {open === null ? (
        <div ref={focusWhenMoved} tabIndex={-1} className="space-y-2 pt-5 outline-none">
          <p className="text-foreground text-sm leading-relaxed">
            {readySentence(runnableSetup(setup, facts.testers), facts, resolve)}
          </p>
          {unchecked.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              {gt("First it checks that the AI can see screenshots, using one tiny picture.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </Screen>
  );
}

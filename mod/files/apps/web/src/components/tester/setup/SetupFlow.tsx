import type {
  EnvironmentId,
  ModelSelection,
  TesterCommand,
  TesterCommandResult,
  TesterSetup,
  TesterState,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useStableCallback } from "~/hooks/useStableCallback";
import type {
  TesterAnswer,
  TesterProjectPreferences,
  TesterSetupPatch,
} from "~/testerPreferencesStore";
import { JuryriggIntro } from "../Juryrigg";
import { NextButton, Screen } from "../parts";
import { AiStep } from "./AiStep";
import { AppStep } from "./AppStep";
import { GoalStep } from "./GoalStep";
import { RulesStep } from "./RulesStep";
import { type DialChoice, type DialStatus, SetupDial } from "./SetupDial";
import {
  currentTester,
  firstIssue,
  nextField,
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
  /** The open question, null for the summary, or undefined to start wherever fits. */
  readonly open: SetupStepId | null | undefined;
  readonly onOpen: (step: SetupStepId | null) => void;
  readonly onSettled: (steps: ReadonlyArray<SetupStepId>) => void;
  readonly onAnswer: (patch: TesterSetupPatch, chosen?: ReadonlyArray<TesterAnswer>) => void;
  readonly onDone: () => void;
  readonly onStart: () => Promise<void>;
  readonly onSave: () => void;
  /** Start without another click, unless a question needs the person first. */
  readonly autoStart: boolean;
  readonly onAutoStartUsed: () => void;
  /** Null when there is no message box to put the request in. */
  readonly onAskAgentToStartApp: (() => void) | null;
  readonly onLookAgain: () => Promise<void>;
  readonly onOpenDevices: () => void;
  readonly onSignIn: () => void | Promise<void>;
  readonly onChangeDefaultModel: (isDefault: boolean) => void;
  readonly notice: ReactNode;
}

/**
 * Setup around a dial. Every question already holds a suggested answer, so the person can open
 * them in any order, and the finished dial is its own summary.
 */
export function SetupFlow(props: SetupFlowProps) {
  const gt = useGT();
  const resolve = useMessages();
  const { setup, facts, preflight, state, onAnswer } = props;
  const done = props.preferences.setupDone;
  const open = props.open === undefined ? (done ? null : "app") : props.open;
  const [working, setWorking] = useState<"checking" | "starting" | null>(null);
  const [reopened, setReopened] = useState<SetupStepId | null>(null);
  const moveFocus = useRef(false);

  const tester = currentTester(setup, facts.testers);
  const needsModel = tester?.needsModel === true;
  const isUsed = (step: SetupStepId) => step !== "ai" || needsModel;
  const steps = SETUP_STEPS.filter(isUsed);
  const settled = new Set(done ? SETUP_STEPS : props.preferences.settled);
  const openIndex = open ? steps.indexOf(open) : -1;
  const searching = state.looking === true;
  const issue = open ? stepIssue(open, setup, facts, preflight, resolve) : null;
  const blocker = done && !searching ? firstIssue(setup, facts, preflight, resolve) : null;
  const unchecked = uncheckedModels(setup, facts);
  const next = open ? nextField(open, setup, facts, preflight) : null;

  const goTo = (step: SetupStepId | null) => {
    moveFocus.current = true;
    setReopened(null);
    props.onOpen(step);
  };

  // An answer that stopped fitting reopens its own question. It stays open until the person is
  // done with it, even if the problem goes away on its own.
  const broken = done && open === null && working === null ? (blocker?.step ?? null) : null;
  const reopen = useStableCallback((step: SetupStepId) => {
    setReopened(step);
    props.onOpen(step);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens the question the server's newest answer is about; which one is open outlives this component.
  useEffect(() => {
    if (broken) reopen(broken);
  }, [broken, reopen]);

  /** The keyboard follows the flow to whatever it shows next. */
  const focusWhenMoved = (element: HTMLElement | null) => {
    if (!element || !moveFocus.current) return;
    moveFocus.current = false;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
  };

  /** The next question that is new, or whose answer stopped fitting, going around the dial. */
  const nextAfter = (from: SetupStepId, been: ReadonlySet<string>): SetupStepId | null => {
    const at = SETUP_STEPS.indexOf(from);
    const around = [...SETUP_STEPS.slice(at + 1), ...SETUP_STEPS.slice(0, at)];
    const isOpenQuestion = (step: SetupStepId) =>
      !been.has(step) || stepIssue(step, setup, facts, preflight, resolve)?.kind === "answer";
    return around.find((step) => isUsed(step) && isOpenQuestion(step)) ?? null;
  };
  const settle = (been: ReadonlySet<string>) =>
    props.onSettled(SETUP_STEPS.filter((step) => been.has(step)));

  /** Shows each unchecked model a picture. False when one can't be used as chosen. */
  const checkModels = async (selections: ReadonlyArray<ModelSelection>): Promise<boolean> => {
    for (const modelSelection of selections) {
      const result = await props.onCommand({ _tag: "checkModel", modelSelection });
      if (result?.modelCheck?.result !== "sees") return false;
    }
    return true;
  };

  /** Settles what only the server or the model can answer for a step. */
  const resolveStep = async (step: SetupStepId): Promise<StepIssue | "model" | null> => {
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
    const problem = await resolveStep(open);
    setWorking(null);
    if (problem) return;
    if (done) {
      goTo(null);
      return;
    }
    const been = new Set([...settled, open]);
    settle(been);
    const following = nextAfter(open, been);
    if (!following) props.onDone();
    goTo(following);
  };

  /** Accepts what's filled in everywhere else, stopping at the first question that needs a person. */
  const acceptRest = async () => {
    if (!open || working) return;
    setWorking("checking");
    const been = new Set(settled);
    let step: SetupStepId | null = open;
    while (step) {
      // The model check spends a little of the person's plan, so it waits for their click.
      const problem =
        step === "ai" && unchecked.length > 0 && step !== open ? "model" : await resolveStep(step);
      if (problem) break;
      been.add(step);
      step = nextAfter(step, been);
    }
    setWorking(null);
    settle(been);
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

  const hasAnswer = (step: SetupStepId) =>
    stepIssue(step, setup, facts, preflight, resolve) === null;
  const questions: Record<SetupStepId, { readonly name: string; readonly question: string }> = {
    app: { name: gt("App"), question: gt("What do you want to test?") },
    goal: { name: gt("Goal"), question: gt("What should it check?") },
    tester: { name: gt("Tester"), question: gt("Who should test it?") },
    ai: { name: gt("AI"), question: gt("Which AI should do the testing?") },
    rules: { name: gt("Rules"), question: gt("What should happen while it runs?") },
  };

  // A project tester's own box asks for the OK, so a banner above would only repeat it.
  const asksToAllow =
    setup.provider === "mcp-tester" &&
    state.customTesters?.some(
      (tester) => tester.id === setup.providerOptions.customTester && !tester.allowed,
    );

  const body: Record<SetupStepId, ReactNode> = {
    app: (
      <AppStep
        environmentId={props.environmentId}
        setup={setup}
        targets={facts.targets}
        signIns={state.authProfiles}
        busy={props.busy}
        searching={searching}
        next={next}
        problem={issue?.kind === "answer" && reopened !== "app" ? issue.message : null}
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
        next={next}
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
        customTesters={state.customTesters ?? []}
        busy={props.busy}
        onCommand={props.onCommand}
        recommendedId={recommendTester(setup, facts)?.id ?? null}
        next={next}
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
        isNext={next === "model"}
        isDefault={props.isDefaultModel}
        supportsPrice={tester?.limits?.includes("cost") === true}
        onAnswer={onAnswer}
        onChangeDefault={props.onChangeDefaultModel}
      />
    ),
    rules: (
      <RulesStep
        environmentId={props.environmentId}
        models={props.models}
        fixerIsNext={next === "fixer"}
        setup={setup}
        tester={tester}
        onAnswer={onAnswer}
      />
    ),
  };

  const statusOf = (step: SetupStepId): DialStatus => {
    if (!isUsed(step)) return "unused";
    if (step === "app" && searching && !hasAnswer("app")) return "looking";
    if (step === "goal" && facts.suggestions === null) return "looking";
    if (!hasAnswer(step)) return "needs";
    return settled.has(step) ? "done" : "suggested";
  };
  const choices: ReadonlyArray<DialChoice> = SETUP_STEPS.map((step) => ({
    id: step,
    name: questions[step].name,
    answer: isUsed(step) ? stepSummary(step, setup, facts, resolve) : "",
    status: statusOf(step),
  }));

  const primaryLabel =
    working === "checking"
      ? gt("Checking…")
      : open === "ai" && unchecked.length > 0
        ? gt("Check and continue")
        : done
          ? gt("Done")
          : gt("Continue");

  const canStart =
    props.canStart && working === null && blocker === null && preflight.status !== "failed";
  const footer = open ? (
    <>
      {!done && openIndex > 0 ? (
        <Button
          variant="ghost"
          disabled={working !== null}
          onClick={() => goTo(steps[openIndex - 1]!)}
        >
          {gt("Back")}
        </Button>
      ) : null}
      {!done ? (
        <Button
          variant="ghost-muted"
          disabled={working !== null || issue?.kind === "answer"}
          onClick={() => void acceptRest()}
        >
          <span className="@md/tester:hidden">{gt("Use recommended")}</span>
          <span className="hidden @md/tester:inline">{gt("Use recommended for the rest")}</span>
        </Button>
      ) : null}
      <NextButton active={working === null && issue === null}>
        <Button
          disabled={working !== null || issue?.kind === "answer"}
          onClick={() => void advance()}
        >
          {working ? <Spinner /> : null}
          {primaryLabel}
        </Button>
      </NextButton>
    </>
  ) : (
    <>
      <Button variant="ghost-muted" onClick={props.onSave}>
        {gt("Save setup")}
      </Button>
      <NextButton active={canStart}>
        <Button disabled={!canStart} onClick={() => void start()}>
          {working ? <Spinner /> : null}
          {working ? gt("Starting…") : gt("Start test")}
        </Button>
      </NextButton>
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
      {done ? null : <JuryriggIntro />}
      <SetupDial
        choices={choices}
        open={open}
        working={working !== null || searching}
        disabled={working !== null}
        onOpen={goTo}
      />
      {open ? (
        <section
          key={open}
          onKeyDown={continueOnEnter}
          className="space-y-4 border-border border-t pt-4"
        >
          <h3
            ref={focusWhenMoved}
            tabIndex={-1}
            className="font-semibold text-foreground text-lg leading-snug outline-none"
          >
            {questions[open].question}
          </h3>
          {issue &&
          (reopened === open || issue.kind === "check") &&
          !(open === "tester" && asksToAllow) ? (
            <Alert variant="warning" role="status">
              <TriangleAlertIcon />
              <AlertDescription>
                {reopened === open
                  ? gt("Needs another look. {reason}", { reason: issue.message })
                  : issue.message}
              </AlertDescription>
              {issue.kind === "check" ? (
                <AlertAction>
                  <Button size="xs" variant="outline" onClick={() => void props.onCheck()}>
                    {gt("Try again")}
                  </Button>
                </AlertAction>
              ) : null}
            </Alert>
          ) : null}
          {body[open]}
          {/* The app question says what's missing beside the control it's about. */}
          {issue?.kind === "answer" && reopened !== open && open !== "app" ? (
            <p role="status" className="text-muted-foreground text-sm">
              {issue.message}
            </p>
          ) : null}
        </section>
      ) : null}
      {open === null ? (
        <div
          ref={focusWhenMoved}
          tabIndex={-1}
          className="space-y-2 border-border border-t pt-4 outline-none"
        >
          <h3 className="font-semibold text-foreground text-lg leading-snug">
            {gt("Ready to test")}
          </h3>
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

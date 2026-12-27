import type { EnvironmentId, TesterAdapterDescriptor, TesterSetup } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "~/components/ui/number-field";
import type { TesterSetupPatch } from "~/testerPreferencesStore";
import {
  CardChoices,
  ChoiceCard,
  Field,
  Group,
  MoreOptions,
  NextUp,
  Segments,
  SwitchRow,
} from "../parts";
import { FixerChoice } from "./FixerChoice";
import {
  activeLimits,
  type Depth,
  depthLabel,
  depthOf,
  DEPTHS,
  formatMoney,
  handoffLabel,
  handoffPatch,
  hasAddress,
  parseAddress,
} from "./setupFlow.logic";
import type { TesterModels } from "./useTesterModels";

export function RulesStep(props: {
  readonly environmentId: EnvironmentId;
  readonly models: TesterModels;
  /** The AI that fixes the bugs needs the person now. */
  readonly fixerIsNext: boolean;
  readonly setup: TesterSetup;
  readonly tester: TesterAdapterDescriptor | null;
  readonly onAnswer: (patch: TesterSetupPatch) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { setup, tester, onAnswer } = props;
  const limits = activeLimits(setup, tester);
  const [customOpen, setCustomOpen] = useState(false);
  const depth: Depth = customOpen ? "custom" : depthOf(setup);
  const minutes = setup.timeoutMs / 60_000;

  return (
    <div className="space-y-6">
      <Group title={gt("When it finds bugs")}>
        <CardChoices
          columns={1}
          label={gt("When it finds bugs")}
          value={setup.handoffMode}
          onChange={(mode) => onAnswer(handoffPatch(setup, mode as TesterSetup["handoffMode"]))}
        >
          <ChoiceCard
            value="review"
            title={handoffLabel("review", resolve)}
            detail={gt("You go through the bugs and decide what gets fixed")}
          />
          <ChoiceCard
            value="auto-confirmed"
            title={handoffLabel("auto-confirmed", resolve)}
            detail={gt("Your coding agent fixes them, then Juryrigg checks again")}
          />
          <ChoiceCard
            value="auto-all"
            title={handoffLabel("auto-all", resolve)}
            detail={gt("Includes design opinions, which may be wrong")}
          />
        </CardChoices>
        {setup.handoffMode !== "review" ? (
          <div className="space-y-4 rounded-lg border border-border p-3">
            <div className="grid grid-cols-2 gap-3">
              <NumberRow
                label={gt("Rounds")}
                value={setup.maxLoops}
                min={1}
                max={10}
                onChange={(maxLoops) => onAnswer({ maxLoops })}
              />
              <NumberRow
                label={gt("Bugs per round")}
                value={setup.batchCapPerLoop}
                min={1}
                max={12}
                onChange={(batchCapPerLoop) => onAnswer({ batchCapPerLoop })}
              />
            </div>
            <p className="text-muted-foreground text-xs">
              {gt("A round is one set of fixes and the test that checks them.")}
            </p>
            <NextUp active={props.fixerIsNext}>
              <FixerChoice
                environmentId={props.environmentId}
                models={props.models}
                value={setup.fixModel}
                destination={setup.fixDestination}
                onChange={(fixModel) => onAnswer({ fixModel })}
              />
            </NextUp>
            <Group title={gt("Fix them in")}>
              <Segments
                label={gt("Fix them in")}
                value={setup.fixDestination}
                onChange={(fixDestination) => onAnswer({ fixDestination })}
                options={[
                  { value: "active-thread", label: gt("This thread") },
                  { value: "fix-subthread", label: gt("A separate thread") },
                ]}
              />
            </Group>
            <div>
              <SwitchRow
                label={gt("Ask me between rounds")}
                checked={setup.pauseBetweenLoops}
                onChange={(pauseBetweenLoops) => onAnswer({ pauseBetweenLoops })}
              />
              <SwitchRow
                label={gt("Stop if a fix breaks two or more working checks")}
                checked={setup.autoPauseOnRegressions}
                onChange={(autoPauseOnRegressions) => onAnswer({ autoPauseOnRegressions })}
              />
            </div>
          </div>
        ) : null}
      </Group>

      <Group
        title={gt("How thorough")}
        help={gt("Time spent fixing, rebuilding or waiting for you doesn't count.")}
      >
        <Segments
          label={gt("How thorough")}
          value={depth}
          onChange={(next) => {
            setCustomOpen(next === "custom");
            if (next !== "custom") onAnswer(DEPTHS[next]);
          }}
          options={(["quick", "standard", "thorough", "custom"] as const).map((value) => ({
            value,
            label: depthLabel(value, resolve),
          }))}
        />
        {depth === "custom" ? (
          <div className="grid grid-cols-2 gap-3 @md/tester:grid-cols-3">
            <NumberRow
              label={gt("Minutes")}
              value={minutes}
              min={1}
              max={30}
              onChange={(value) => onAnswer({ timeoutMs: Math.round(value * 60_000) })}
            />
            {limits.steps ? (
              <NumberRow
                label={gt("Steps per check")}
                value={setup.stepLimit}
                min={1}
                max={60}
                onChange={(stepLimit) => onAnswer({ stepLimit })}
              />
            ) : null}
            {limits.cost ? (
              <NumberRow
                label={gt("Spending ($)")}
                value={setup.maxCostUsd}
                min={0.05}
                max={25}
                step={0.5}
                onChange={(maxCostUsd) => onAnswer({ maxCostUsd })}
              />
            ) : null}
          </div>
        ) : null}
        {depth === "custom" ? (
          limits.steps ? (
            <p className="text-muted-foreground text-xs">
              {gt("A step is one action, like a click or typing into a box.")}
            </p>
          ) : null
        ) : (
          <p className="text-muted-foreground text-xs">
            {[
              gt("Up to {minutes, plural, one {# minute} other {# minutes}}", { minutes }),
              limits.steps ? gt("{steps} steps per check", { steps: setup.stepLimit }) : null,
              limits.cost ? formatMoney(setup.maxCostUsd) : null,
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
        )}
      </Group>

      <Group title={gt("What it may do")}>
        <Segments
          label={gt("What it may do")}
          value={setup.observationOnly ? "look" : "use"}
          onChange={(value) => onAnswer({ observationOnly: value === "look" })}
          options={[
            { value: "use", label: gt("Use the app normally") },
            { value: "look", label: gt("Look only") },
          ]}
        />
        {setup.observationOnly ? (
          <p className="text-muted-foreground text-xs">
            {gt("Clicks and typing are blocked, so it can only check what's already on screen.")}
          </p>
        ) : null}
        {hasAddress(setup.surfaceKind) ? <Sites setup={setup} onAnswer={onAnswer} /> : null}
      </Group>

      <MoreOptions label={gt("More options")}>
        <SwitchRow
          label={gt("Keep going after a failed check")}
          checked={setup.continueOnError}
          onChange={(continueOnError) => onAnswer({ continueOnError })}
        />
        {tester?.needsModel ? (
          <SwitchRow
            label={gt("Look twice before clicking")}
            help={gt("Slower, but better at small or crowded buttons.")}
            checked={setup.deepLocate}
            onChange={(deepLocate) => onAnswer({ deepLocate })}
          />
        ) : null}
        <SwitchRow
          label={gt("Save screenshots so I can replay the test")}
          checked={setup.saveFrames}
          onChange={(saveFrames) => onAnswer({ saveFrames })}
        />
        <SwitchRow
          label={gt("Offer to save a test after a bug is fixed")}
          checked={setup.promoteFixedToTests}
          onChange={(promoteFixedToTests) => onAnswer({ promoteFixedToTests })}
        />
      </MoreOptions>
    </div>
  );
}

function NumberRow(props: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
}) {
  return (
    <Field label={props.label}>
      {({ id }) => (
        <NumberField
          id={id}
          size="sm"
          value={props.value}
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          onValueChange={(value) => {
            if (value !== null) props.onChange(value);
          }}
        >
          <NumberFieldGroup>
            <NumberFieldDecrement />
            <NumberFieldInput />
            <NumberFieldIncrement />
          </NumberFieldGroup>
        </NumberField>
      )}
    </Field>
  );
}

function Sites(props: {
  readonly setup: TesterSetup;
  readonly onAnswer: (patch: TesterSetupPatch) => void;
}) {
  const gt = useGT();
  const { setup, onAnswer } = props;
  const [draft, setDraft] = useState("");
  const site = parseAddress(draft)?.origin;
  const own = parseAddress(setup.url)?.origin;
  const add = () => {
    if (!site) return;
    onAnswer({ allowedOrigins: [...new Set([...setup.allowedOrigins, site])] });
    setDraft("");
  };
  return (
    <Field
      label={gt("Other sites it may visit")}
      help={gt("It always stays on the app's own address, plus the ones you add here.")}
    >
      {({ id, describedBy }) => (
        <div className="space-y-2">
          {setup.allowedOrigins
            .filter((origin) => origin !== own)
            .map((origin) => (
              <div
                key={origin}
                className="flex items-center justify-between gap-2 text-foreground text-sm"
              >
                <span className="truncate">{origin}</span>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt("Remove {site}", { site: origin })}
                  onClick={() =>
                    onAnswer({
                      allowedOrigins: setup.allowedOrigins.filter((other) => other !== origin),
                    })
                  }
                >
                  <XIcon />
                </Button>
              </div>
            ))}
          <div className="flex gap-2">
            <Input
              id={id}
              size="sm"
              aria-describedby={describedBy}
              value={draft}
              placeholder="login.example.com"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                event.stopPropagation();
                add();
              }}
            />
            <Button size="sm" variant="outline" disabled={!site} onClick={add}>
              {gt("Add site")}
            </Button>
          </div>
        </div>
      )}
    </Field>
  );
}

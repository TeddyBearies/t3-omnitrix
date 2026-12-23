import { useNavigate } from "@tanstack/react-router";
import type {
  EnvironmentId,
  ModelSelection,
  TesterModelCheck,
  TesterSetup,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { CheckIcon, CircleHelpIcon, EyeOffIcon } from "lucide-react";

import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { TraitsPicker } from "~/components/chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { selectsPlanAgent } from "~/modelSelection";
import type { TesterAnswer, TesterSetupPatch } from "~/testerPreferencesStore";
import { Field, MoreOptions, NextUp, SwitchRow } from "../parts";
import { hasAddress, type ModelReason, modelSight } from "./setupFlow.logic";
import type { ModelList, TesterModels } from "./useTesterModels";

export function AiStep(props: {
  readonly environmentId: EnvironmentId;
  readonly setup: TesterSetup;
  readonly models: TesterModels;
  readonly modelChecks: ReadonlyArray<TesterModelCheck>;
  /** Why this model is filled in, or null once the person chose it. */
  readonly reason: ModelReason | null;
  /** The model needs the person now. */
  readonly isNext: boolean;
  readonly isDefault: boolean;
  readonly supportsPrice: boolean;
  readonly onAnswer: (patch: TesterSetupPatch, chosen: ReadonlyArray<TesterAnswer>) => void;
  readonly onChangeDefault: (isDefault: boolean) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { setup, models, onAnswer, environmentId } = props;
  const selection = setup.testerModel;
  const connect = () => void navigate({ to: "/settings/providers", search: { environmentId } });

  if (!selection) {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-sm">
          {gt(
            "Juryrigg uses the AI accounts and API services you've already added to T3. None is ready right now.",
          )}
        </p>
        <NextUp active={props.isNext}>
          <Button size="sm" variant="outline" onClick={connect}>
            {gt("Connect an AI")}
          </Button>
        </NextUp>
      </div>
    );
  }

  const chooseModel = (next: ModelSelection) =>
    onAnswer({ testerModel: next, textOnly: undefined }, ["model"]);
  const reasonText =
    props.reason === "last"
      ? gt("Last used here")
      : props.reason === "default"
        ? gt("Your default")
        : props.reason === "thread"
          ? gt("Same as this thread")
          : null;
  const problem = models.modelProblem(selection);

  return (
    <div className="space-y-5">
      <NextUp active={props.isNext}>
        <div className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            <ModelChoice
              environmentId={environmentId}
              models={models}
              selection={selection}
              needsSight={!hasAddress(setup.surfaceKind)}
              modelChecks={props.modelChecks}
              label={gt("The AI that runs the test")}
              onChange={chooseModel}
            />
            {reasonText ? (
              <span className="text-muted-foreground text-xs">{reasonText}</span>
            ) : null}
          </div>
          {problem ? (
            <p className="text-sm text-warning-foreground">{problem}</p>
          ) : (
            <SightLine
              sight={setup.textOnly ? "text-only" : modelSight(selection, props.modelChecks)}
              textOnly={setup.textOnly === true}
              canGoTextOnly={hasAddress(setup.surfaceKind)}
              onTextOnly={(textOnly) => onAnswer({ textOnly: textOnly || undefined }, [])}
            />
          )}
          <p className="text-muted-foreground text-xs">
            {setup.textOnly
              ? gt("Only page text and buttons are sent, never screenshots.")
              : models.destination(selection)}
          </p>
        </div>
      </NextUp>

      <Button size="sm" variant="outline" onClick={connect}>
        {gt("Connect another account or API service")}
      </Button>

      <MoreOptions
        label={gt("More options")}
        defaultOpen={setup.locatorModel !== undefined || setup.pricePerMillionTokens !== undefined}
      >
        <SwitchRow
          label={gt("Use a second model to find things on screen")}
          help={gt("A faster or cheaper one can do this part.")}
          checked={setup.locatorModel !== undefined}
          onChange={(on) => onAnswer({ locatorModel: on ? selection : undefined }, [])}
        />
        {setup.locatorModel ? (
          <div className="space-y-1.5">
            <ModelChoice
              environmentId={environmentId}
              models={models}
              selection={setup.locatorModel}
              needsSight
              modelChecks={props.modelChecks}
              label={gt("The AI that finds things on screen")}
              onChange={(locatorModel) => onAnswer({ locatorModel }, [])}
            />
            {models.modelProblem(setup.locatorModel) ? (
              <p className="text-sm text-warning-foreground">
                {models.modelProblem(setup.locatorModel)}
              </p>
            ) : null}
          </div>
        ) : null}
        <p className="text-muted-foreground text-sm">
          {gt(
            "These models only test. You pick who fixes the bugs under Rules, or when you send them.",
          )}
        </p>
        {props.supportsPrice ? (
          <Field
            label={gt("Price per million tokens, in dollars (optional)")}
            help={gt(
              "T3 doesn't know what you pay. With a price, Juryrigg can show spending and stop at a limit.",
            )}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="max-w-40"
                type="number"
                min={0.01}
                max={500}
                step="any"
                value={setup.pricePerMillionTokens ?? ""}
                placeholder="3"
                onChange={(event) => {
                  const price = event.target.valueAsNumber;
                  onAnswer(
                    { pricePerMillionTokens: price >= 0.01 && price <= 500 ? price : undefined },
                    [],
                  );
                }}
              />
            )}
          </Field>
        ) : null}
        <SwitchRow
          label={gt("Start with this model in every project")}
          checked={props.isDefault}
          onChange={props.onChangeDefault}
        />
      </MoreOptions>
    </div>
  );
}

function SightLine(props: {
  readonly sight: "sees" | "text-only" | "unknown";
  readonly textOnly: boolean;
  readonly canGoTextOnly: boolean;
  readonly onTextOnly: (textOnly: boolean) => void;
}) {
  const gt = useGT();
  if (props.textOnly) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-foreground text-sm">
        <EyeOffIcon className="size-4 text-warning" aria-hidden />
        <span>{gt("Page text only. It will miss visual problems.")}</span>
        <Button size="xs" variant="outline" onClick={() => props.onTextOnly(false)}>
          {gt("Use screenshots")}
        </Button>
      </div>
    );
  }
  if (props.sight === "sees") {
    return (
      <p className="flex items-center gap-2 text-sm text-success-foreground">
        <CheckIcon className="size-4" aria-hidden />
        {gt("Can see screenshots")}
      </p>
    );
  }
  return (
    <div className="space-y-2 text-foreground text-sm">
      <p className="flex items-start gap-2">
        {props.sight === "unknown" ? (
          <CircleHelpIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <EyeOffIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        )}
        {props.sight === "unknown"
          ? gt("Not checked yet. Juryrigg shows it one tiny picture to find out if it can see.")
          : gt("Can't see screenshots. Choose another model, or test from page text.")}
      </p>
      {props.canGoTextOnly ? (
        <Button size="xs" variant="outline" onClick={() => props.onTextOnly(true)}>
          {gt("Use text only")}
        </Button>
      ) : null}
    </div>
  );
}

/** T3's own model picker, plus the effort levels the chosen model offers. */
export function ModelChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly models: ModelList;
  readonly selection: ModelSelection;
  readonly needsSight?: boolean;
  readonly modelChecks?: ReadonlyArray<TesterModelCheck>;
  readonly label: string;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { models, selection, environmentId } = props;
  const entry = models.entryOf(selection.instanceId);
  return (
    <>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={models.entries}
        modelOptionsByInstance={models.optionsByInstance}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        triggerAriaLabel={props.label}
        getModelDisabledReason={(instanceId, model) =>
          props.needsSight &&
          modelSight({ instanceId, model }, props.modelChecks ?? []) === "text-only"
            ? gt("Can't see screenshots")
            : null
        }
        onOpenProviderSetup={(instanceId) =>
          void navigate({ to: "/settings/providers", search: { environmentId, instanceId } })
        }
        onInstanceModelChange={(instanceId, model) =>
          props.onChange(pickModelSelection(selection, instanceId, model))
        }
      />
      {entry ? (
        <TraitsPicker
          provider={entry.driverKind}
          models={entry.models}
          model={selection.model}
          modelOptions={selection.options}
          allowPromptInjectedEffort={false}
          includePlanAgent={selectsPlanAgent(selection.options)}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onModelOptionsChange={(options) =>
            props.onChange(createModelSelection(selection.instanceId, selection.model, options))
          }
        />
      ) : null}
    </>
  );
}

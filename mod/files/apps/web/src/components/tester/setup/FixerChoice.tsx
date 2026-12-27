import type { EnvironmentId, ModelSelection, TesterFixDestination } from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { Group } from "../parts";
import { ModelChoice } from "./AiStep";
import type { TesterModels } from "./useTesterModels";

/** Which coding agent fixes the bugs. It's this thread's own until the person picks another. */
export function FixerChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly models: TesterModels;
  /** Undefined follows the thread. */
  readonly value: ModelSelection | undefined;
  readonly destination: TesterFixDestination;
  readonly onChange: (value: ModelSelection | undefined) => void;
}) {
  const gt = useGT();
  const { value, onChange } = props;
  const { fixers, threadSelection } = props.models;
  const selection = value ?? threadSelection;
  if (!selection) return null;
  const problem = fixers.modelProblem(selection);
  return (
    <Group title={gt("Who fixes them")}>
      <div className="flex flex-wrap items-center gap-2">
        <ModelChoice
          environmentId={props.environmentId}
          models={fixers}
          selection={selection}
          label={gt("The AI that fixes the bugs")}
          onChange={(next) =>
            onChange(
              threadSelection && modelSelectionsEqual(next, threadSelection) ? undefined : next,
            )
          }
        />
        {!value ? (
          <span className="text-muted-foreground text-xs">{gt("Same as this thread")}</span>
        ) : threadSelection ? (
          <Button size="xs" variant="outline" onClick={() => onChange(undefined)}>
            {gt("Same as this thread")}
          </Button>
        ) : null}
      </div>
      {problem ? (
        <p className="text-sm text-warning-foreground">{problem}</p>
      ) : value && props.destination === "active-thread" ? (
        <p className="text-muted-foreground text-xs">
          {gt(
            "This thread switches to {model} and stays on it. A separate thread leaves it alone.",
            {
              model: fixers.modelName(value),
            },
          )}
        </p>
      ) : null}
    </Group>
  );
}

import {
  createDefaultTesterSetup,
  type EnvironmentId,
  type ModelSelection,
  type TesterModelCheck,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ShieldCheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { JuryriggIcon } from "~/components/tester/Juryrigg";
import { Segments } from "~/components/tester/parts";
import { ModelChoice } from "~/components/tester/setup/AiStep";
import { depthLabel, depthOf, DEPTHS } from "~/components/tester/setup/setupFlow.logic";
import { useTesterModels } from "~/components/tester/setup/useTesterModels";
import { patchTesterSetup, useTesterPreferencesStore } from "~/testerPreferencesStore";

const NO_CHECKS: ReadonlyArray<TesterModelCheck> = [];
const DEPTH_NAMES = ["quick", "standard", "thorough"] as const;

/**
 * Settings → Omnitrix → Features → Juryrigg Tester: what new projects start with, and what stays
 * private. Everything about one project is set up in the panel.
 */
export function OmnitrixTesterSection(props: { readonly environmentId: EnvironmentId | null }) {
  const gt = useGT();
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs text-muted-foreground">
      <div className="flex items-start gap-2">
        <JuryriggIcon className="mt-0.5 size-3.5 shrink-0 text-success" />
        <div className="space-y-1">
          <div className="font-medium text-foreground">
            {gt("Set up tests in the Juryrigg panel")}
          </div>
          <p className="leading-relaxed">
            {gt(
              "Open Juryrigg beside a chat (⌘⌥Y or Ctrl+Alt+Y) and it asks what to test, who should test it, and which AI to use. It works with the AI accounts and API services you've already added to T3. Saved sign-ins belong to each project, under App.",
            )}
          </p>
        </div>
      </div>
      {props.environmentId ? <NewProjectStart environmentId={props.environmentId} /> : null}
      <div className="flex items-start gap-2 border-t border-border/50 pt-2">
        <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-info" />
        <p className="leading-relaxed">
          {gt(
            "Pictures stop while a password or one-time code is on screen. Known passwords, keys and tokens are removed from reports before they're saved or sent to your coding agent. Turning this off stops a running test.",
          )}
        </p>
      </div>
    </div>
  );
}

function NewProjectStart(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const resolve = useMessages();
  const { environmentId } = props;
  const testingModel = useTesterPreferencesStore((store) => store.defaultModels[environmentId]);
  const start = useTesterPreferencesStore((store) => store.newProjectSetups[environmentId]);
  const setDefaultModel = useTesterPreferencesStore((store) => store.setDefaultModel);
  const setNewProjectSetup = useTesterPreferencesStore((store) => store.setNewProjectSetup);
  const models = useTesterModels({
    environmentId,
    projectId: null,
    threadSelection: null,
    savedSelection: testingModel,
    savedLocator: start?.fixModel,
    defaultSelection: undefined,
    modelChecks: NO_CHECKS,
  });
  const recommended = models.recommendedModel?.selection;
  const firstFixer = models.fixers.entries.flatMap((entry): ModelSelection[] => {
    const options = models.fixers.optionsByInstance.get(entry.instanceId) ?? [];
    const model = options.find((option) => option.isDefault) ?? options[0];
    const selection = model ? { instanceId: entry.instanceId, model: model.slug } : null;
    return selection && models.fixers.modelProblem(selection) === null ? [selection] : [];
  })[0];
  const depth = depthOf(patchTesterSetup(createDefaultTesterSetup(""), start ?? {}));

  return (
    <div className="space-y-2 border-t border-border/50 pt-2">
      <div className="font-medium text-foreground">{gt("New projects start with")}</div>
      <ModelRow
        label={gt("Testing AI")}
        unsetLabel={gt("Juryrigg picks")}
        value={testingModel}
        fallback={recommended}
        onChange={(selection) => setDefaultModel(environmentId, selection ?? null)}
        picker={(selection, onChange) => (
          <ModelChoice
            environmentId={environmentId}
            models={models}
            selection={selection}
            label={gt("Testing AI for new projects")}
            onChange={onChange}
          />
        )}
      />
      <ModelRow
        label={gt("Who fixes bugs")}
        unsetLabel={gt("The thread's agent")}
        value={start?.fixModel}
        fallback={firstFixer}
        onChange={(fixModel) => setNewProjectSetup(environmentId, { fixModel })}
        picker={(selection, onChange) => (
          <ModelChoice
            environmentId={environmentId}
            models={models.fixers}
            selection={selection}
            label={gt("Fixing AI for new projects")}
            onChange={onChange}
          />
        )}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-28 shrink-0 text-foreground">{gt("How thorough")}</span>
        <Segments
          label={gt("How thorough")}
          value={depth}
          options={DEPTH_NAMES.map((value) => ({ value, label: depthLabel(value, resolve) }))}
          onChange={(value) => {
            if (value !== "custom") setNewProjectSetup(environmentId, DEPTHS[value]);
          }}
        />
      </div>
    </div>
  );
}

/** A choice that can be left to Juryrigg, or pinned to one model. */
function ModelRow(props: {
  readonly label: string;
  readonly unsetLabel: string;
  readonly value: ModelSelection | undefined;
  /** What picking one starts from. */
  readonly fallback: ModelSelection | undefined;
  readonly onChange: (selection: ModelSelection | undefined) => void;
  readonly picker: (
    selection: ModelSelection,
    onChange: (selection: ModelSelection) => void,
  ) => ReactNode;
}) {
  const gt = useGT();
  const { value, fallback } = props;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-28 shrink-0 text-foreground">{props.label}</span>
      <Segments
        label={props.label}
        value={value ? "one" : "unset"}
        options={[
          { value: "unset", label: props.unsetLabel },
          { value: "one", label: gt("One I pick") },
        ]}
        onChange={(next) => props.onChange(next === "one" ? (value ?? fallback) : undefined)}
      />
      {value ? props.picker(value, props.onChange) : null}
    </div>
  );
}

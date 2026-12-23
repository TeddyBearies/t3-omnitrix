import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ServerProvider,
  TesterModelCheck,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { useGT } from "gt-react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import {
  getCustomModelOptionsByInstance,
  getTextGenerationModelOptionsByInstance,
} from "~/modelSelection";
import { type ProviderInstanceEntry, providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";
import { useTextGenerationTargets } from "~/textGenerators";
import { modelSight, type SetupFacts } from "./setupFlow.logic";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

/** A set of accounts to pick a model from, and what's known about each one. */
function modelList(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  optionsByInstance: ReturnType<typeof getCustomModelOptionsByInstance>,
  gt: ReturnType<typeof useGT>,
) {
  const entryOf = (instanceId: ProviderInstanceId) =>
    entries.find((entry) => entry.instanceId === instanceId) ?? null;
  const modelProblem: SetupFacts["modelProblem"] = (selection) => {
    const entry = entryOf(selection.instanceId);
    if (!entry) return gt("This account isn't connected anymore.");
    if (!entry.enabled) return gt("This account is turned off.");
    if (!entry.isAvailable || entry.status === "error") {
      return entry.snapshot.message ?? gt("This account isn't ready.");
    }
    const known = optionsByInstance.get(selection.instanceId) ?? [];
    return known.length > 0 && !known.some((option) => option.slug === selection.model)
      ? gt("This model is no longer available.")
      : null;
  };
  const modelName: SetupFacts["modelName"] = (selection) =>
    optionsByInstance.get(selection.instanceId)?.find((option) => option.slug === selection.model)
      ?.name ?? selection.model;
  return { entries, optionsByInstance, entryOf, modelProblem, modelName };
}

export type ModelList = ReturnType<typeof modelList>;

/**
 * The models Tester can use, from the same accounts and API services as the rest of T3, and the
 * one to start with. A choice is never replaced here: a saved model that went away stays chosen
 * and gets a reason instead.
 */
export function useTesterModels(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadSelection: ModelSelection | null;
  readonly savedSelection: ModelSelection | undefined;
  readonly savedLocator: ModelSelection | undefined;
  readonly defaultSelection: ModelSelection | undefined;
  readonly modelChecks: ReadonlyArray<TesterModelCheck>;
}) {
  const gt = useGT();
  const { environmentId, savedSelection, defaultSelection, threadSelection, modelChecks } = input;
  const settings = useEnvironmentSettings(environmentId);
  const allProviders = useEnvironmentProviders().get(environmentId) ?? NO_PROVIDERS;
  const targets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: allProviders.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: input.projectId,
    selections: [savedSelection, input.savedLocator, defaultSelection],
  });
  const { entries, providers } = targets;

  const testers = modelList(
    entries,
    getTextGenerationModelOptionsByInstance(settings, providers),
    gt,
  );
  const { optionsByInstance, entryOf, modelProblem } = testers;
  // Fixing a bug means editing the project, which an API service can't do. Coding agents can.
  const fixers = modelList(
    providerInstanceEntriesFor(allProviders, settings, input.projectId),
    getCustomModelOptionsByInstance(settings, allProviders),
    gt,
  );

  const usable = entries.flatMap((entry) => {
    const options = optionsByInstance.get(entry.instanceId) ?? [];
    const preferred = options.find((option) => option.isDefault) ?? options[0];
    if (!preferred) return [];
    const selection: ModelSelection = { instanceId: entry.instanceId, model: preferred.slug };
    return modelProblem(selection) === null ? [selection] : [];
  });
  const candidates = [
    { selection: savedSelection, reason: "last" },
    { selection: defaultSelection, reason: "default" },
    { selection: threadSelection, reason: "thread" },
    {
      selection:
        usable.find((selection) => modelSight(selection, modelChecks) === "sees") ??
        usable.find((selection) => modelSight(selection, modelChecks) === "unknown") ??
        usable[0],
      reason: "first",
    },
  ] as const;
  // The model used here before stays put even when it stopped working, so the person hears of it.
  const recommended =
    candidates.find(
      ({ selection, reason }) =>
        selection && (reason === "last" || modelProblem(selection) === null),
    ) ?? null;

  /** Where a model's requests go, in words. */
  const destination = (selection: ModelSelection) => {
    const service = settings.textGenerators[selection.instanceId];
    if (service) {
      try {
        if (isLoopbackHost(new URL(service.baseUrl).hostname)) {
          return gt("Screenshots and page text stay on this computer.");
        }
      } catch {}
    }
    return gt("Screenshots and page text go to {name}.", {
      name: entryOf(selection.instanceId)?.displayName ?? selection.instanceId,
    });
  };

  return {
    ...testers,
    fixers,
    threadSelection,
    destination,
    recommendedModel:
      recommended?.selection !== undefined && recommended?.selection !== null
        ? { selection: recommended.selection, reason: recommended.reason }
        : null,
  };
}

export type TesterModels = ReturnType<typeof useTesterModels>;

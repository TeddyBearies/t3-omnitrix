import { useAtomValue } from "@effect/atom-react";
import { createProviderImportEnvironmentAtoms } from "@t3tools/client-runtime/state/provider-import";
import type {
  EnvironmentId,
  ProviderImportJobId,
  ProviderImportJobSnapshot,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentServerConfigsAtom } from "./server";

export const providerImportEnvironment =
  createProviderImportEnvironmentAtoms(connectionAtomRuntime);

const EMPTY_JOBS: ReadonlyArray<ProviderImportJobSnapshot> = [];

export const environmentProviderImportJobsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyArray<ProviderImportJobSnapshot> => {
    const config = get(environmentServerConfigsAtom).get(environmentId);
    if (!config || config.environment.capabilities.providerImport !== true) return EMPTY_JOBS;
    const result = get(providerImportEnvironment.jobs({ environmentId, input: {} }));
    return AsyncResult.getOrElse(result, () => EMPTY_JOBS);
  }).pipe(Atom.withLabel(`web-provider-import-jobs:${environmentId}`)),
);

export function useEnvironmentProviderImportJobs(
  environmentId: EnvironmentId,
): ReadonlyArray<ProviderImportJobSnapshot> {
  return useAtomValue(environmentProviderImportJobsAtom(environmentId));
}

export interface ProviderImportDialogRequest {
  readonly environmentId: EnvironmentId;
  readonly instanceIds?: ReadonlyArray<ProviderInstanceId>;
  readonly title?: string;
}

const providerImportDialogState = Atom.make<ProviderImportDialogRequest | null>(null).pipe(
  Atom.withLabel("web-provider-import-dialog"),
);

export const providerImportDialogAtom = providerImportDialogState;

const silencedImportToasts = new Set<ProviderImportJobId>();
const toastSilenceVersion = Atom.make(0).pipe(Atom.withLabel("web-provider-import-toast-silence"));

export const providerImportToastSilenceVersionAtom = toastSilenceVersion;

/** Suppresses duplicate running toast while the user watches progress inline inside ProviderImportFlow. */
export function silenceProviderImportToast(jobId: ProviderImportJobId) {
  silencedImportToasts.add(jobId);
}

export function unsilenceProviderImportToast(jobId: ProviderImportJobId) {
  silencedImportToasts.delete(jobId);
}

export function isProviderImportToastSilenced(jobId: ProviderImportJobId): boolean {
  return silencedImportToasts.has(jobId);
}

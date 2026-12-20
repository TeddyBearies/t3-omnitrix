import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderImportSourceSummary,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { readEnvironmentScope } from "../../state/session";
import { toastManager } from "../ui/toast";

/**
 * Turns on a detected-but-off coding agent so its history can be imported. The import dialog and the
 * Settings import cards share it, so an agent switched on in one place reads the same in the other.
 * It only ever flips `enabled`: an agent is never turned on without an explicit click.
 */
export function useEnableImportSource(environmentId: EnvironmentId, onEnabled?: () => void) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const [enablingInstanceIds, setEnablingInstanceIds] = useState<ReadonlySet<ProviderInstanceId>>(
    () => new Set(),
  );

  const enableSource = async (
    source: Pick<ProviderImportSourceSummary, "instanceId" | "driver" | "displayName">,
  ) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setEnablingInstanceIds((prev) => new Set(prev).add(source.instanceId));
    const existing: ProviderInstanceConfig | undefined =
      settings.providerInstances[source.instanceId];
    const nextInstance: ProviderInstanceConfig = existing
      ? { ...existing, enabled: true }
      : { driver: source.driver, enabled: true, config: {} };
    const result = await persistProviderInstance({
      operation: "upsert",
      instanceId: source.instanceId,
      instance: nextInstance,
    });
    setEnablingInstanceIds((prev) => {
      const next = new Set(prev);
      next.delete(source.instanceId);
      return next;
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not turn on {provider}", { provider: source.displayName }),
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt("Please try again in Settings."),
      });
      return;
    }
    onEnabled?.();
  };

  return { enablingInstanceIds, enableSource };
}

import { AuthSettingsWriteScope, sessionGrantsScope } from "@t3tools/contracts";
import { usageReserveStatus } from "@t3tools/shared/usageLimits";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";

export type UsageReserveReadOnlyReason = "disconnected" | "unsupported" | "permission" | "loading";

/** Why an environment cannot change usage limits, or null when it can. */
export function usageReserveReadOnlyReason(input: {
  readonly settingsLoaded: boolean;
  readonly connected: boolean;
  readonly supported: boolean;
  readonly canWrite: boolean;
}): UsageReserveReadOnlyReason | null {
  if (!input.connected) return "disconnected";
  if (!input.supported) return "unsupported";
  if (!input.settingsLoaded) return "loading";
  return input.canWrite ? null : "permission";
}

export const usageReserveEnvironmentsAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsWithProvidersAtom)].map(
    ([environmentId, presentation]) => {
      const settings = get(serverEnvironment.settingsValueAtom(environmentId));
      const session = AsyncResult.getOrElse(
        get(environmentSession.sessionStateAtom(environmentId)),
        () => null,
      );
      const readOnlyReason = usageReserveReadOnlyReason({
        settingsLoaded: settings != null,
        connected: presentation.connection.phase === "connected",
        supported: presentation.serverConfig?.environment.capabilities.usageReserves === true,
        canWrite: session !== null && sessionGrantsScope(session, AuthSettingsWriteScope),
      });
      return {
        environmentId,
        label: presentation.entry.target.label,
        connected: presentation.connection.phase === "connected",
        providers: presentation.serverConfig?.providers ?? [],
        rules: settings?.usageReserves ?? {},
        readOnlyReason,
        editable: readOnlyReason === null,
      };
    },
  ),
);

export function usageReserveEntries(
  environments: Atom.Type<typeof usageReserveEnvironmentsAtom>,
  now: number,
) {
  return environments.flatMap((environment) =>
    Object.entries(environment.rules).map(([id, rule]) => {
      const provider = environment.providers.find(
        ({ instanceId }) => instanceId === rule.instanceId,
      );
      const evaluated = environment.connected
        ? usageReserveStatus(rule, provider, now)
        : ({ state: "waiting" } as const);
      return {
        environment,
        id,
        rule,
        provider,
        status: evaluated.state,
        remaining: "remaining" in evaluated ? evaluated.remaining : undefined,
      };
    }),
  );
}

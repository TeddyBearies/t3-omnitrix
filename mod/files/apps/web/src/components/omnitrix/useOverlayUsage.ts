import { useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { DesktopOmnitrixQuotaSummary, ProviderDriverKind } from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  usageReserveAccount,
  usageReserveKey,
  usageReserveStatus,
} from "@t3tools/shared/usageLimits";
import { useCallback, useEffect, useMemo, useState } from "react";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { providerLogoDataUrl } from "./providerLogoData";
import { usageReserveEntries, usageReserveEnvironmentsAtom } from "../usage/usageReserveState";

/** Per-provider quota windows and logos for the notch, plus a way to ask for fresh numbers. */
export function useOverlayUsage() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [now, setNow] = useState(() => Date.now());
  const reserveEnvironments = useAtomValue(usageReserveEnvironmentsAtom);
  const usageReserves = useMemo(
    () =>
      usageReserveEntries(reserveEnvironments, now).map(
        ({ environment, id, rule, provider, status }) => ({
          id: JSON.stringify([environment.environmentId, id]),
          label: `${provider?.displayName ?? rule.instanceId} · ${rule.label}`,
          status,
          minimumRemaining: rule.minimumRemaining,
        }),
      ),
    [reserveEnvironments, now],
  );

  // Windows reset while the app sits open, so "now" cannot be fixed at mount.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const usageQuotas = useMemo<DesktopOmnitrixQuotaSummary[]>(
    () =>
      collectLimitPools(collectLimitAccounts(presentations), now).flatMap((pool) =>
        pool.windows.map((window) => {
          const matched = window.members.flatMap(({ account, window: member }) =>
            (account.nativeTargets ?? []).flatMap(({ environmentId, provider }) => {
              const env = reserveEnvironments.find(
                (environment) => environment.environmentId === environmentId,
              );
              const exact = env?.rules[usageReserveKey(provider.instanceId, member)];
              const altCodex =
                !exact &&
                provider.driver === "codex" &&
                (member.id === "primary" || member.id === "secondary")
                  ? env?.rules[
                      usageReserveKey(provider.instanceId, {
                        id: member.id === "primary" ? "secondary" : "primary",
                        kind: member.kind,
                      })
                    ]
                  : undefined;
              const rule = exact ?? altCodex;
              if (!rule || rule.accountIdentity !== usageReserveAccount(provider)) return [];
              return [{ rule, status: usageReserveStatus(rule, provider, now).state }];
            }),
          );
          const reserveStatus = matched.some((m) => m.status === "blocked")
            ? ("blocked" as const)
            : matched.some((m) => m.status === "orphaned")
              ? ("orphaned" as const)
              : matched.length > 0
                ? ("active" as const)
                : undefined;
          return {
            provider: providerClients.get(pool.driver)?.label ?? String(pool.driver),
            logo: providerLogoDataUrl(pool.driver),
            label: window.label,
            remainingPercent: window.remainingPercent,
            resetsAt: window.resets[0] ? new Date(window.resets[0].at).toISOString() : null,
            reserveCount: matched.length,
            ...(window.members.length === 1 && matched.length === 1
              ? { reservePercent: matched[0]!.rule.minimumRemaining }
              : {}),
            ...(reserveStatus ? { reserveStatus } : {}),
          };
        }),
      ),
    [presentations, now, reserveEnvironments],
  );

  const driverByInstance = useMemo(() => {
    const map = new Map<string, ProviderDriverKind>();
    for (const [environmentId, presentation] of presentations) {
      for (const provider of presentation.serverConfig?.providers ?? []) {
        map.set(`${environmentId}::${provider.instanceId}`, provider.driver);
      }
    }
    return map;
  }, [presentations]);

  const providerLogo = useCallback(
    (environmentId: string, instanceId: string) => {
      const driver = driverByInstance.get(`${environmentId}::${instanceId}`);
      return driver ? providerLogoDataUrl(driver) : null;
    },
    [driverByInstance],
  );

  const [usageRefreshing, setUsageRefreshing] = useState(false);
  const [usageRefreshedAt, setUsageRefreshedAt] = useState<string | null>(null);

  /** `manual` is a user click: it skips the 5-minute throttle that automatic refreshes respect. */
  const refreshUsage = useCallback(
    (manual = false) => {
      const runs: Promise<unknown>[] = [];
      for (const [environmentId, presentation] of presentations) {
        if (presentation.connection.phase !== "connected" || presentation.serverConfig === null) {
          continue;
        }
        runs.push(
          refreshUsageLimits(
            environmentId,
            () => refreshProviders({ environmentId, input: {} }),
            !manual,
          ),
        );
      }
      if (!manual || runs.length === 0) {
        setNow(Date.now());
        return;
      }
      setUsageRefreshing(true);
      void Promise.allSettled(runs).then(() => {
        setUsageRefreshing(false);
        setUsageRefreshedAt(new Date().toISOString());
        setNow(Date.now());
      });
    },
    [presentations, refreshProviders],
  );

  return {
    usageQuotas,
    usageReserves,
    providerLogo,
    refreshUsage,
    usageRefreshing,
    usageRefreshedAt,
  };
}

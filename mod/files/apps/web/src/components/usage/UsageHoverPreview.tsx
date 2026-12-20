import { useAtomValue } from "@effect/atom-react";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { barColor } from "./UsageLimits";

export function useLowestQuotaPercent(): number | null {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const [now] = useState(() => Date.now());
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const percents = pools.flatMap((pool) => pool.windows.map((window) => window.remainingPercent));
  return percents.length > 0 ? Math.min(...percents) : null;
}

export function UsageHoverPreview({ onOpenUsage }: { readonly onOpenUsage: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const pooledDrivers = new Set(pools.map((pool) => pool.driver));

  const localHarnesses = [...presentations].flatMap(([environmentId, presentation]) =>
    (presentation.serverConfig?.providers ?? []).flatMap((provider) => {
      if (!provider.enabled || !provider.installed) return [];
      if (pooledDrivers.has(provider.driver)) return [];
      const limits = provider.usageLimits;
      if (limits && limits.unavailable?.reason !== "unsupported") return [];
      const name =
        provider.displayName ?? providerClients.get(provider.driver)?.label ?? provider.driver;
      return [
        {
          key: `${environmentId}:${provider.instanceId}`,
          driver: provider.driver,
          name,
          authenticated: provider.auth.status !== "unauthenticated",
        },
      ];
    }),
  );

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all(
        Array.from(presentations, ([environmentId, presentation]) =>
          presentation.connection.phase === "connected" && presentation.serverConfig !== null
            ? refreshUsageLimits(
                environmentId,
                () => refreshProviders({ environmentId, input: {} }),
                false,
              )
            : undefined,
        ),
      );
      setNow(Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex w-72 flex-col gap-3 text-xs">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
        <button
          type="button"
          onClick={onOpenUsage}
          className="text-left text-xs font-semibold text-foreground hover:underline"
        >
          <T>Usage &amp; model limits</T>
        </button>
        <button
          type="button"
          disabled={refreshing}
          aria-label={gt("Refresh usage limits")}
          onClick={(event) => {
            event.stopPropagation();
            void handleRefresh();
          }}
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          <RefreshCwIcon className={cn("size-3.5", refreshing && "motion-safe:animate-spin")} />
        </button>
      </div>

      {pools.length > 0 ? (
        <div className="flex flex-col gap-3">
          {pools.map((pool) => {
            const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
            const color = barColor(pool.driver);
            return (
              <div key={pool.driver} className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <ProviderInstanceIcon
                    driverKind={pool.driver}
                    displayName={label}
                    className="size-4 shrink-0"
                  />
                  <span className="truncate">{label}</span>
                </div>
                <div className="space-y-1.5 pl-0.5">
                  {pool.windows.map((window) => {
                    const pct = Math.max(0, Math.min(100, Math.round(window.remainingPercent)));
                    const resetsIn = window.resets[0]
                      ? formatResetsIn(
                          {
                            id: window.id,
                            kind: window.kind,
                            label: window.label,
                            usedPercent: 100 - window.remainingPercent,
                            resetsAt: new Date(window.resets[0].at).toISOString(),
                          },
                          now,
                          m,
                        )
                      : null;
                    return (
                      <div key={window.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-muted-foreground">{window.label}</span>
                          <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                            {resetsIn ? (
                              <span className="text-2xs text-muted-foreground/80">{resetsIn}</span>
                            ) : null}
                            <span
                              className={cn(
                                "font-semibold",
                                pct <= 5
                                  ? "text-destructive"
                                  : pct <= 15
                                    ? "text-warning"
                                    : "text-foreground",
                              )}
                            >
                              {pct}%
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor:
                                pct <= 5
                                  ? "var(--destructive)"
                                  : pct <= 15
                                    ? "var(--warning)"
                                    : color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-muted-foreground">
          <T>No subscription quotas reported yet.</T>
        </p>
      )}

      {localHarnesses.length > 0 ? (
        <div className="space-y-1.5 border-t border-border/60 pt-2">
          {localHarnesses.map((harness) => (
            <div key={harness.key} className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <ProviderInstanceIcon
                  driverKind={harness.driver}
                  displayName={harness.name}
                  className="size-3.5 shrink-0"
                />
                <span className="truncate text-muted-foreground">{harness.name}</span>
              </div>
              <span className="shrink-0 text-2xs text-muted-foreground">
                {harness.authenticated ? gt("Active") : gt("Sign in")}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <button
        type="button"
        onClick={onOpenUsage}
        className="w-full rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-center text-2xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <T>Open full usage dashboard</T>
      </button>
    </div>
  );
}

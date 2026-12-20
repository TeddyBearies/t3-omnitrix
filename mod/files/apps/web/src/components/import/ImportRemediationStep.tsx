import { canRunLocalRemediation } from "@t3tools/client-runtime/provider-import";
import type { ProviderImportSourceSummary } from "@t3tools/contracts";
import { AlertTriangleIcon, LockIcon, RefreshCwIcon, ShieldCheckIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";

import { isElectron } from "../../env";
import { ensureLocalApi } from "../../localApi";
import { PermissionChecklist } from "../permissions/PermissionChecklist";
import { Button } from "../ui/button";

export function ImportRemediationStep({
  sources,
  isPrimaryLocalEnvironment,
  environmentLabel,
  busy = false,
  onRecheck,
  onEnableSource,
}: {
  readonly sources: ReadonlyArray<ProviderImportSourceSummary>;
  readonly isPrimaryLocalEnvironment: boolean;
  readonly environmentLabel?: string;
  readonly busy?: boolean;
  readonly onRecheck: () => void;
  readonly onEnableSource?: (source: ProviderImportSourceSummary) => void;
}) {
  const gt = useGT();
  const hostName = environmentLabel?.trim() || gt("the host machine");
  const localActionsAllowed = canRunLocalRemediation({
    isDesktopApp: isElectron,
    isPrimaryLocalEnvironment,
  });

  const actionable = sources.filter(
    (source) =>
      source.remediation !== undefined &&
      (source.remediation.kind === "quit_app" ||
        source.remediation.kind === "full_disk_access" ||
        (source.remediation.kind === "enable_provider" && onEnableSource !== undefined)),
  );
  if (actionable.length === 0) return null;

  return (
    <div className="space-y-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" aria-hidden />
          <T>Action needed for some providers</T>
        </div>
        <Button size="xs" variant="outline" disabled={busy} onClick={onRecheck}>
          <RefreshCwIcon className="size-3" aria-hidden />
          <T>Re-check</T>
        </Button>
      </div>

      <div className="space-y-2">
        {actionable.map((source) => {
          const remediation = source.remediation;
          if (!remediation) return null;

          if (remediation.kind === "full_disk_access") {
            if (localActionsAllowed) {
              return (
                <PermissionChecklist
                  key={source.instanceId}
                  busy={busy}
                  permissions={[
                    {
                      id: `fda-${source.instanceId}`,
                      icon: <ShieldCheckIcon className="size-4 shrink-0 text-muted-foreground" />,
                      title: gt("Full Disk Access for {provider}", {
                        provider: source.displayName,
                      }),
                      description: gt(
                        "Required on macOS to read {provider} history without modifying it.",
                        { provider: source.displayName },
                      ),
                      granted: false,
                      onAllow: () => {
                        void ensureLocalApi().shell.openSystemSettings("full-disk-access");
                      },
                    },
                  ]}
                />
              );
            }
            return (
              <div
                key={source.instanceId}
                className="flex items-start gap-2.5 rounded-md border border-border/70 bg-background/60 px-3 py-2 text-xs text-muted-foreground"
              >
                <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <p>
                  <T>
                    Grant Full Disk Access to the T3 server on <Var>{hostName}</Var> to read{" "}
                    <Var>{source.displayName}</Var> history, then click Re-check.
                  </T>
                </p>
              </div>
            );
          }

          if (remediation.kind === "quit_app") {
            return (
              <div
                key={source.instanceId}
                className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-background/60 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <LockIcon
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <p className="text-muted-foreground">
                    {localActionsAllowed ? (
                      <T>
                        Close <Var>{remediation.appName}</Var> so T3 can read its database safely,
                        then click Re-check.
                      </T>
                    ) : (
                      <T>
                        Close <Var>{remediation.appName}</Var> on <Var>{hostName}</Var> so T3 can
                        read its database safely, then click Re-check.
                      </T>
                    )}
                  </p>
                </div>
              </div>
            );
          }

          return (
            <div
              key={source.instanceId}
              className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-background/60 px-3 py-2 text-xs"
            >
              <span className="min-w-0 flex-1 text-muted-foreground">
                <T>
                  <Var>{source.displayName}</Var> has history on disk but is currently turned off.
                </T>
              </span>
              {onEnableSource ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onEnableSource(source)}
                >
                  <T>Turn on</T>
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

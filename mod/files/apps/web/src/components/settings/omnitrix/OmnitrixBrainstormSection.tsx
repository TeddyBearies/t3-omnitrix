import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  BrowserImportSource,
  EnvironmentId,
  ExternalMcpStatusSnapshot,
} from "@t3tools/contracts";
import {
  CheckCircle2Icon,
  CookieIcon,
  ExternalLinkIcon,
  Link2Icon,
  Loader2Icon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  Unlink2Icon,
  ZapIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  ALL_BRAINSTORM_DEDICATED_PROFILE_IDS,
  BRAINSTORM_DEDICATED_PROFILE_ID,
  useBrainstormStore,
  type BrainstormSessionMode,
} from "../../../brainstormStore";
import { isElectron } from "../../../env";
import { ensureLocalApi } from "../../../localApi";
import { cn } from "../../../lib/utils";
import { primaryEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";

const DRIVER_LABELS: Readonly<Record<string, string>> = {
  antigravity: "Antigravity",
  codex: "Codex",
  claudeAgent: "Claude Code",
  opencode: "OpenCode",
  cursor: "Cursor",
  grok: "Grok",
  kiro: "Kiro",
  pi: "Pi",
  muse: "Muse",
};

function formatProviderLabel(
  driver: string,
  displayName: string | undefined,
  sameDriverCount: number,
): string {
  const base = DRIVER_LABELS[driver] ?? driver;
  if (displayName && displayName.trim().length > 0 && displayName.trim() !== base) {
    return sameDriverCount > 1 ? `${base} · ${displayName.trim()}` : displayName.trim();
  }
  return base;
}

export function OmnitrixBrainstormSection() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  if (!environmentId) {
    return (
      <p className="text-xs text-muted-foreground">
        Connect an environment to configure Brainstorm and MagicPath.
      </p>
    );
  }
  return <BrainstormConnectionEditor environmentId={environmentId} />;
}

function BrainstormConnectionEditor({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const serverProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const sessionMode = useBrainstormStore((state) => state.sessionMode);
  const setSessionMode = useBrainstormStore((state) => state.setSessionMode);
  const clearAllLiveBoards = useBrainstormStore((state) => state.clearAllLiveBoards);

  const listExternalMcp = useAtomCommand(serverEnvironment.externalMcpList, {
    reportFailure: false,
  });
  const startAuthCmd = useAtomCommand(serverEnvironment.externalMcpStartAuth, {
    reportFailure: false,
  });
  const disconnectCmd = useAtomCommand(serverEnvironment.externalMcpDisconnect, {
    reportFailure: false,
  });
  const setAccessCmd = useAtomCommand(serverEnvironment.externalMcpSetProviderAccess, {
    reportFailure: false,
  });
  const testCmd = useAtomCommand(serverEnvironment.externalMcpTest, {
    reportFailure: false,
  });

  const [snapshot, setSnapshot] = useState<ExternalMcpStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [probeMessage, setProbeMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [importSources, setImportSources] = useState<ReadonlyArray<BrowserImportSource>>([]);
  const [selectedImportKey, setSelectedImportKey] = useState<string>("");
  const [importPickerOpen, setImportPickerOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const result = await listExternalMcp({ environmentId, input: {} });
      if (result._tag === "Success") {
        const mp = result.value.providers.find((entry) => entry.id === "magicpath") ?? null;
        setSnapshot(mp);
        setErrorMessage("");
      } else {
        const failure = squashAtomCommandFailure(result);
        setErrorMessage(
          failure instanceof Error ? failure.message : "Could not check MagicPath status.",
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not check MagicPath status.");
    } finally {
      setLoading(false);
    }
  }, [environmentId, listExternalMcp]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads server-owned MagicPath OAuth connection state on mount
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls server status only while browser OAuth callback is pending
  useEffect(() => {
    if (snapshot?.state !== "pending_auth") return;
    const timer = window.setInterval(() => {
      void refresh();
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [refresh, snapshot?.state]);

  const handleStartAuth = async () => {
    setBusy("auth");
    setErrorMessage("");
    setProbeMessage("");
    try {
      const callbackOrigin =
        !isElectron && typeof window !== "undefined" ? window.location.origin : undefined;
      const started = await startAuthCmd({
        environmentId,
        input: {
          id: "magicpath",
          ...(callbackOrigin ? { callbackOrigin } : {}),
        },
      });
      if (started._tag !== "Success") {
        const failure = squashAtomCommandFailure(started);
        setErrorMessage(
          failure instanceof Error ? failure.message : "Could not start MagicPath sign-in.",
        );
        return;
      }
      await ensureLocalApi().shell.openExternal(started.value.authorizationUrl);
      await refresh();
      toastManager.add({
        type: "info",
        title: "Finish MagicPath sign-in in your browser",
        description: "Omnitrix will connect automatically as soon as you approve access.",
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not start MagicPath sign-in.");
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy("disconnect");
    setErrorMessage("");
    setProbeMessage("");
    try {
      const result = await disconnectCmd({ environmentId, input: { id: "magicpath" } });
      if (result._tag !== "Success") {
        const failure = squashAtomCommandFailure(result);
        setErrorMessage(
          failure instanceof Error ? failure.message : "Could not disconnect MagicPath.",
        );
        return;
      }
      setSnapshot(result.value.providers.find((entry) => entry.id === "magicpath") ?? null);
      toastManager.add({
        type: "success",
        title: "Disconnected MagicPath",
        description: "Access token revoked and removed from all coding agents.",
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not disconnect MagicPath.");
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    setBusy("test");
    setErrorMessage("");
    setProbeMessage("");
    try {
      const res = await testCmd({ environmentId, input: { id: "magicpath" } });
      if (res._tag !== "Success") {
        const failure = squashAtomCommandFailure(res);
        setErrorMessage(
          failure instanceof Error ? failure.message : "Could not verify MagicPath.",
        );
      } else if (res.value.ok) {
        setProbeMessage(`Verified live connection — ${res.value.toolCount} MagicPath tools ready.`);
      } else {
        setErrorMessage(res.value.error ?? "MagicPath verification failed.");
      }
      await refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not verify MagicPath.");
    } finally {
      setBusy(null);
    }
  };

  const handleToggleProvider = async (providerInstanceId: string, enabled: boolean) => {
    setBusy(`toggle:${providerInstanceId}`);
    setErrorMessage("");
    try {
      const res = await setAccessCmd({
        environmentId,
        input: {
          id: "magicpath",
          providerInstanceId,
          enabled,
        },
      });
      if (res._tag === "Success") {
        setSnapshot(res.value.providers.find((entry) => entry.id === "magicpath") ?? null);
      } else {
        const failure = squashAtomCommandFailure(res);
        setErrorMessage(
          failure instanceof Error ? failure.message : "Could not update agent access.",
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not update agent access.");
    } finally {
      setBusy(null);
    }
  };

  const handleClearCanvasSession = async () => {
    const bridge = window.desktopBridge?.preview;
    if (!bridge) return;
    setBusy("clear-canvas");
    try {
      for (const profileId of ALL_BRAINSTORM_DEDICATED_PROFILE_IDS) {
        await bridge.clearCookies(environmentId, profileId);
        await bridge.clearCache(environmentId, profileId);
      }
      clearAllLiveBoards();
      toastManager.add({
        type: "success",
        title: "Cleared Brainstorm canvas sessions",
        description: "MagicPath, Local, and Web board partitions were cleared; Browser Preview was left untouched.",
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not clear canvas session.");
    } finally {
      setBusy(null);
    }
  };

  const handleOpenCookieImport = async () => {
    const bridge = window.desktopBridge?.preview;
    if (!bridge) return;
    if (importPickerOpen) {
      setImportPickerOpen(false);
      return;
    }
    setBusy("load-browsers");
    setErrorMessage("");
    try {
      const sources = await bridge.listBrowserImportSources();
      const usable = sources.filter((source) => source.profiles.length > 0);
      setImportSources(usable);
      const first = usable[0];
      const firstProfile = first?.profiles[0];
      if (first && firstProfile) {
        setSelectedImportKey(`${first.id}::${firstProfile.directory}`);
      }
      setImportPickerOpen(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not inspect installed browsers for cookies.",
      );
    } finally {
      setBusy(null);
    }
  };

  const handleImportMagicPathCookies = async () => {
    const bridge = window.desktopBridge?.preview;
    if (!bridge || !selectedImportKey) return;
    const sep = selectedImportKey.indexOf("::");
    if (sep <= 0) return;
    const sourceId = selectedImportKey.slice(0, sep) as BrowserImportSource["id"];
    const sourceProfileDirectory = selectedImportKey.slice(sep + 2);
    setBusy("import-cookies");
    setErrorMessage("");
    try {
      const result = await bridge.importBrowserCookies({
        environmentId,
        sourceId,
        sourceProfileDirectory,
        targetProfileId: BRAINSTORM_DEDICATED_PROFILE_ID,
        allowedDomains: ["magicpath.ai"],
      });
      clearAllLiveBoards();
      setImportPickerOpen(false);
      if (result.imported > 0) {
        toastManager.add({
          type: "success",
          title: `Imported ${result.imported} MagicPath cookies`,
          description: "Only magicpath.ai cookies were copied into your Brainstorm session.",
        });
      } else {
        toastManager.add({
          type: "info",
          title: "No MagicPath cookies found in that profile",
          description: "Sign in to magicpath.ai in your browser first, or sign in directly in Brainstorm.",
        });
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not import MagicPath browser cookies.",
      );
    } finally {
      setBusy(null);
    }
  };

  const mcpCapableProviders = serverProviders.filter(
    (entry) => entry.enabled !== false && entry.driver !== "openDesign",
  );
  const driverCounts = new Map<string, number>();
  for (const entry of mcpCapableProviders) {
    driverCounts.set(entry.driver, (driverCounts.get(entry.driver) ?? 0) + 1);
  }
  const disabledIds = new Set(snapshot?.disabledProviderInstanceIds ?? []);
  const enabledAgentCount = mcpCapableProviders.filter(
    (entry) => !disabledIds.has(entry.instanceId),
  ).length;
  const connected = snapshot?.state === "connected";
  const pendingAuth = snapshot?.state === "pending_auth";

  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-lg border border-border/70 bg-background/60 px-3 py-2">
          <div className="text-[10px] tracking-wide text-muted-foreground uppercase">
            MagicPath MCP
          </div>
          <div
            className={cn(
              "mt-0.5 flex items-center gap-1.5 text-xs font-semibold",
              connected
                ? "text-emerald-600 dark:text-emerald-400"
                : pendingAuth
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-foreground",
            )}
          >
            {loading ? (
              "Checking..."
            ) : connected ? (
              <>
                <CheckCircle2Icon className="size-3.5" />
                Connected
              </>
            ) : pendingAuth ? (
              <>
                <Loader2Icon className="size-3.5 animate-spin" />
                Waiting for browser
              </>
            ) : (
              "Not signed in"
            )}
          </div>
        </div>
        <div className="rounded-lg border border-border/70 bg-background/60 px-3 py-2">
          <div className="text-[10px] tracking-wide text-muted-foreground uppercase">
            Agent Access
          </div>
          <div className="mt-0.5 text-xs font-semibold text-foreground">
            {connected
              ? `${enabledAgentCount} of ${mcpCapableProviders.length} active`
              : "Sign in to link all agents"}
          </div>
        </div>
        <div className="rounded-lg border border-border/70 bg-background/60 px-3 py-2">
          <div className="text-[10px] tracking-wide text-muted-foreground uppercase">
            Canvas Session
          </div>
          <div className="mt-0.5 text-xs font-semibold text-foreground">
            {!isElectron
              ? "External browser"
              : sessionMode === "dedicated"
                ? "Dedicated Brainstorm"
                : "Default Browser Profile"}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-xs font-semibold text-foreground">
              {connected
                ? "MagicPath connected across your coding agents"
                : "One sign-in connects every agent — including Antigravity"}
            </h4>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {connected
                ? "Omnitrix proxies your MagicPath OAuth session per chat turn with zero edits to local CLI config files."
                : "Uses MagicPath OAuth 2.1 with PKCE. No API keys required, and disconnecting revokes your token cleanly."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {!connected ? (
              <Button
                size="xs"
                disabled={busy !== null}
                onClick={() => void handleStartAuth()}
              >
                <Link2Icon className="size-3.5" />
                {busy === "auth"
                  ? "Opening browser..."
                  : pendingAuth
                    ? "Re-open Sign-In"
                    : "Sign in to MagicPath"}
              </Button>
            ) : (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void handleTest()}
                >
                  <ZapIcon className="size-3.5" />
                  {busy === "test" ? "Checking..." : "Test Connection"}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void handleDisconnect()}
                >
                  <Unlink2Icon className="size-3.5" />
                  Disconnect
                </Button>
              </>
            )}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => void refresh()}
              title="Refresh MagicPath status"
            >
              <RefreshCwIcon className="size-3.5" />
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                void ensureLocalApi().shell.openExternal(
                  "https://www.magicpath.ai/documentation/features/external-agents",
                )
              }
            >
              <ExternalLinkIcon className="size-3.5" />
              Docs
            </Button>
          </div>
        </div>
        {probeMessage ? (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <ShieldCheckIcon className="size-3.5 shrink-0" />
            {probeMessage}
          </p>
        ) : null}
        {errorMessage || snapshot?.lastError ? (
          <p className="mt-2 text-[11px] text-destructive" role="alert">
            {errorMessage || snapshot?.lastError}
          </p>
        ) : null}
      </div>

      {mcpCapableProviders.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-foreground">
              Agents receiving MagicPath tools
            </span>
            <span className="text-[10px] text-muted-foreground">
              Applies automatically on new &amp; resumed turns
            </span>
          </div>
          <div className="divide-y divide-border/60 rounded-lg border border-border/70 bg-background/50">
            {mcpCapableProviders.map((entry) => {
              const allowed = !disabledIds.has(entry.instanceId);
              const label = formatProviderLabel(
                entry.driver,
                entry.displayName,
                driverCounts.get(entry.driver) ?? 1,
              );
              return (
                <div
                  key={entry.instanceId}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-foreground">{label}</div>
                    <div className="truncate text-[10px] text-muted-foreground">
                      {entry.driver === "antigravity"
                        ? "Per-session HTTP MCP (keeps title & commit generation intact)"
                        : "Per-session authenticated MCP"}
                    </div>
                  </div>
                  <Switch
                    checked={allowed}
                    disabled={busy === `toggle:${entry.instanceId}`}
                    onCheckedChange={(checked) =>
                      void handleToggleProvider(entry.instanceId, checked)
                    }
                    aria-label={`Allow ${label} to use MagicPath`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {isElectron ? (
        <div className="space-y-2 rounded-lg border border-border/70 bg-background/50 px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-foreground">Canvas browser session</div>
              <p className="text-[10px] text-muted-foreground">
                Keep MagicPath cookies isolated from Browser Preview, or reuse your Default profile.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(["dedicated", "shared"] as const).map((mode: BrainstormSessionMode) => (
                <Button
                  key={mode}
                  size="xs"
                  variant={sessionMode === mode ? "secondary" : "ghost"}
                  onClick={() => setSessionMode(mode)}
                >
                  {mode === "dedicated" ? "Dedicated session" : "Default profile"}
                </Button>
              ))}
              {sessionMode === "dedicated" ? (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void handleOpenCookieImport()}
                  >
                    <CookieIcon className="size-3.5" />
                    {busy === "load-browsers" ? "Scanning..." : "Import login"}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => void handleClearCanvasSession()}
                  >
                    <Trash2Icon className="size-3.5" />
                    Sign out canvas
                  </Button>
                </>
              ) : null}
            </div>
          </div>

          {sessionMode === "dedicated" && importPickerOpen ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
              {importSources.length === 0 ? (
                <span className="text-[11px] text-muted-foreground">
                  No local browser profiles detected for cookie import.
                </span>
              ) : (
                <>
                  <select
                    aria-label="Choose browser profile for MagicPath cookie import"
                    value={selectedImportKey}
                    onChange={(event) => setSelectedImportKey(event.currentTarget.value)}
                    className="h-7 min-w-[200px] flex-1 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground outline-none focus:border-amber-500/60"
                  >
                    {importSources.flatMap((source) =>
                      source.profiles.map((profile) => {
                        const key = `${source.id}::${profile.directory}`;
                        return (
                          <option key={key} value={key}>
                            {source.name} — {profile.name}
                          </option>
                        );
                      }),
                    )}
                  </select>
                  <Button
                    size="xs"
                    disabled={busy !== null || !selectedImportKey}
                    onClick={() => void handleImportMagicPathCookies()}
                  >
                    {busy === "import-cookies" ? "Importing..." : "Copy magicpath.ai cookies"}
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

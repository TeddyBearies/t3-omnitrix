import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ExternalMcpStatusSnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { ensureLocalApi } from "~/localApi";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";

export type MagicPathState = "unknown" | "connected" | "pending" | "signed-out";

/**
 * Whether the AI can draw on MagicPath, for the pop-up's header and tips. Polls only while a
 * sign-in is waiting or the AI is using it, and never creates anything but the OAuth sign-in
 * that the user starts.
 */
export function useMagicPath(environmentId: EnvironmentId, active: boolean) {
  const gt = useGT();
  const list = useAtomCommand(serverEnvironment.externalMcpList, { reportFailure: false });
  const startAuth = useAtomCommand(serverEnvironment.externalMcpStartAuth, {
    reportFailure: false,
  });
  const [snapshot, setSnapshot] = useState<ExternalMcpStatusSnapshot | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useStableCallback(async () => {
    try {
      const result = await list({ environmentId, input: {} });
      if (result._tag === "Success") {
        setSnapshot(result.value.providers.find((entry) => entry.id === "magicpath") ?? null);
      }
    } catch {
      // Status is only a hint; the next poll tries again.
    } finally {
      setChecked(true);
    }
  });

  const waiting = snapshot?.state === "pending_auth";
  const drawing = (snapshot?.activeThreads.length ?? 0) > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the MagicPath connection once the pop-up opens
  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a pending sign-in and the AI drawing
  useEffect(() => {
    if (!active || (!waiting && !drawing)) return;
    const timer = window.setInterval(() => void refresh(), waiting ? 2_000 : 3_000);
    return () => window.clearInterval(timer);
  }, [active, waiting, drawing, refresh]);

  const signIn = async () => {
    setBusy(true);
    try {
      const callbackOrigin =
        !isElectron && typeof window !== "undefined" ? window.location.origin : undefined;
      const started = await startAuth({
        environmentId,
        input: { id: "magicpath", ...(callbackOrigin ? { callbackOrigin } : {}) },
      });
      if (started._tag !== "Success") {
        const failure = squashAtomCommandFailure(started);
        toastManager.add({
          type: "error",
          title: gt("Could not start MagicPath sign-in"),
          description: failure instanceof Error ? failure.message : undefined,
        });
        return;
      }
      await ensureLocalApi().shell.openExternal(started.value.authorizationUrl);
      await refresh();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not start MagicPath sign-in"),
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const state: MagicPathState = !checked
    ? "unknown"
    : snapshot?.state === "connected"
      ? "connected"
      : waiting
        ? "pending"
        : "signed-out";

  return { state, drawing: state === "connected" && drawing, busy, signIn, refresh };
}

import { useAtomValue } from "@effect/atom-react";
import type { DesktopOmnitrixOverlayStatus, EnvironmentId } from "@t3tools/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  applyLocalOmnitrixPatch,
  hydrateOmnitrixFromServerConfig,
  type OmnitrixServerConfigPatch,
  useOmnitrixConfig,
} from "../../../omnitrixConfig";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  patchOmnitrixNotchPrefs,
  useOmnitrixNotchPrefs,
} from "../../omnitrix/notchPreferences";
import {
  patchOmnitrixDialPrefs,
  useOmnitrixDialPrefs,
} from "../../omnitrix/omnitrixDialPreferences";
import type {
  OmnitrixFeatureContext,
  OmnitrixFeaturePatch,
  OmnitrixFeatureState,
} from "./omnitrixFeatures";

export interface OmnitrixSettingsController {
  readonly environmentId: EnvironmentId | null;
  readonly state: OmnitrixFeatureState;
  readonly context: OmnitrixFeatureContext;
  readonly overlayStatus: DesktopOmnitrixOverlayStatus | null;
  readonly saving: boolean;
  readonly apply: (
    patch: OmnitrixFeaturePatch,
    options?: { requireConnection?: boolean },
  ) => Promise<boolean>;
  readonly refreshOverlayStatus: () => Promise<void>;
  readonly recheckRaycast: () => Promise<boolean | null>;
}

/**
 * Reads every Omnitrix store as one state, and saves a registry patch to the right stores: server
 * module switches through the server RPC (with an optimistic local copy), the rest on this device.
 */
export function useOmnitrixSettings(): OmnitrixSettingsController {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const config = useOmnitrixConfig();
  const dial = useOmnitrixDialPrefs();
  const notch = useOmnitrixNotchPrefs();
  const getOmnitrix = useAtomCommand(serverEnvironment.omnitrixConfigGet, {
    reportFailure: false,
  });
  const updateOmnitrix = useAtomCommand(serverEnvironment.omnitrixConfigUpdate, {
    reportFailure: true,
  });

  const [saving, setSaving] = useState(false);
  const [overlayStatus, setOverlayStatus] = useState<DesktopOmnitrixOverlayStatus | null>(null);
  const [raycastInstalled, setRaycastInstalled] = useState(false);
  const desktop = typeof window !== "undefined" && Boolean(window.desktopBridge?.omnitrix);

  const refreshOverlayStatus = useCallback(async () => {
    const bridge = window.desktopBridge?.omnitrix;
    if (!bridge) return;
    try {
      setOverlayStatus(await bridge.getStatus());
    } catch {
      // The overlay manager may still be starting; keep the last status.
    }
  }, []);
  const recheckRaycast = useCallback(async () => {
    if (!environmentId) return null;
    const result = await getOmnitrix({ environmentId, input: {} });
    if (result._tag !== "Success") return null;
    setRaycastInstalled(result.value.helper.raycastInstalled);
    await refreshOverlayStatus();
    return result.value.helper.raycastInstalled;
  }, [environmentId, getOmnitrix, refreshOverlayStatus]);

  useEffect(() => {
    let active = true;
    if (environmentId) {
      void getOmnitrix({ environmentId, input: {} }).then((res) => {
        if (!active || res._tag !== "Success") return;
        hydrateOmnitrixFromServerConfig(environmentId, res.value.config, (migrationPatch) => {
          void updateOmnitrix({ environmentId, input: { patch: migrationPatch } }).then((saved) => {
            if (active && saved._tag === "Success") {
              hydrateOmnitrixFromServerConfig(environmentId, saved.value.config);
            }
          });
        });
        setRaycastInstalled(res.value.helper.raycastInstalled);
      });
    }
    void refreshOverlayStatus();
    return () => {
      active = false;
    };
  }, [environmentId, getOmnitrix, updateOmnitrix, refreshOverlayStatus]);

  const apply = useCallback(
    async (patch: OmnitrixFeaturePatch, options?: { requireConnection?: boolean }) => {
      const combinedPatch: OmnitrixServerConfigPatch = {
        ...(patch.server ?? {}),
        ...(patch.dial ? { dial: patch.dial } : {}),
        ...(patch.notch ? { notch: patch.notch } : {}),
      };
      const hasChanges =
        combinedPatch.preset !== undefined ||
        combinedPatch.modules !== undefined ||
        combinedPatch.dial !== undefined ||
        combinedPatch.notch !== undefined;
      if (!hasChanges) return true;

      if (environmentId) {
        setSaving(true);
        try {
          const res = await updateOmnitrix({ environmentId, input: { patch: combinedPatch } });
          if (res._tag !== "Success") return false;
          hydrateOmnitrixFromServerConfig(environmentId, res.value.config);
        } catch {
          return false;
        } finally {
          setSaving(false);
        }
      } else {
        if (patch.server && options?.requireConnection) return false;
        if (patch.server) applyLocalOmnitrixPatch(patch.server);
        if (patch.dial) patchOmnitrixDialPrefs(patch.dial);
        if (patch.notch) patchOmnitrixNotchPrefs(patch.notch);
      }
      // The desktop re-registers hotkeys and windows after the bridge syncs; give it a beat.
      window.setTimeout(() => void refreshOverlayStatus(), 400);
      return true;
    },
    [environmentId, updateOmnitrix, refreshOverlayStatus],
  );

  const state = useMemo<OmnitrixFeatureState>(
    () => ({ config, dial, notch }),
    [config, dial, notch],
  );
  const context = useMemo<OmnitrixFeatureContext>(
    () => ({
      desktop,
      notchDetected: overlayStatus ? overlayStatus.notchSupported : null,
      raycastInstalled,
    }),
    [desktop, overlayStatus, raycastInstalled],
  );

  return {
    environmentId,
    state,
    context,
    overlayStatus,
    saving,
    apply,
    refreshOverlayStatus,
    recheckRaycast,
  };
}

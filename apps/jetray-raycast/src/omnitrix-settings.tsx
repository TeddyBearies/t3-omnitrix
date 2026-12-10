import { Action, ActionPanel, Color, Icon, List, open, showToast, Toast } from "@raycast/api";
import { useEffect, useState } from "react";
import {
  createDefaultServerConfig,
  OMNITRIX_MODULE_CATALOG,
  type OmnitrixServerConfig,
  type ServerModuleId,
} from "@t3-omnitrix/config";
import { createJetrayClient } from "./client";

export default function OmnitrixSettingsCommand() {
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<OmnitrixServerConfig>(() =>
    createDefaultServerConfig("full"),
  );

  useEffect(() => {
    void (async () => {
      try {
        const remote = await createJetrayClient().getOmnitrixConfig();
        setConfig(remote);
      } catch {
        // Fallback when T3 server hasn't applied Omnitrix Mod Pack yet
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function toggle(id: ServerModuleId) {
    const nextEnabled = !config.modules[id].enabled;
    try {
      const updated = await createJetrayClient().updateOmnitrixConfig({
        modules: { [id]: { enabled: nextEnabled } },
      });
      setConfig(updated);
      await showToast({
        style: Toast.Style.Success,
        title: `${id} ${nextEnabled ? "enabled" : "disabled"}`,
      });
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Could not update T3 Omnitrix setting",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <List isLoading={loading} searchBarPlaceholder="Toggle T3 Omnitrix modules…">
      {OMNITRIX_MODULE_CATALOG.filter((m) => m.scope === "server").map((mod) => {
        const id = mod.id as ServerModuleId;
        const enabled = config.modules[id].enabled;
        return (
          <List.Item
            key={mod.id}
            title={mod.name}
            subtitle={mod.tagline}
            icon={{
              source: enabled ? Icon.CheckCircle : Icon.Circle,
              tintColor: enabled ? Color.Green : Color.SecondaryText,
            }}
            accessories={[{ tag: enabled ? "ON" : "OFF" }]}
            actions={
              <ActionPanel>
                {mod.canDisable && (
                  <Action
                    title={enabled ? "Disable Module" : "Enable Module"}
                    onAction={() => void toggle(id)}
                  />
                )}
                <Action title="Open T3 Omnitrix Hub" onAction={() => open("t3omnitrix://hub")} />
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}

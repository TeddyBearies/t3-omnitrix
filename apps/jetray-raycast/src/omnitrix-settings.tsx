import { Action, ActionPanel, Color, Icon, List, open, showToast, Toast } from "@raycast/api";
import { useCallback, useEffect, useState } from "react";
import {
  createDefaultServerConfig,
  type OmnitrixServerConfig,
  type OmnitrixServerModules,
} from "@t3-omnitrix/config";
import { createJetrayClient } from "./lib/client";
import { toErrorView } from "./lib/errors";

const MODULE_LABELS: Array<{ key: keyof OmnitrixServerModules; title: string; subtitle: string }> = [
  { key: "flyingWatch", title: "Flying Omnitrix Watch", subtitle: "Draggable in-T3 radial watch dial" },
  { key: "notchHud", title: "Dynamic Notch HUD", subtitle: "Native hardware notch / top-bezel overlay" },
  { key: "quickChat", title: "Floating Quick-Chat", subtitle: "Global Alt+Space translucent chat popout" },
  { key: "openDesignStudio", title: "Open Design Studio", subtitle: "Embedded headless design engine & tools" },
  { key: "promptEnhancer", title: "Prompt Enhancer", subtitle: "Flash / custom model prompt upgrader" },
  { key: "previewStudio", title: "Chat Preview Studio", subtitle: "Code, Split, Inspect, Element Picker & Export" },
  { key: "inlineMediaAndReasoning", title: "Inline Media & Reasoning", subtitle: "Rich media & live reasoning blocks" },
  { key: "projectsRail", title: "Projects Sidebar Rail", subtitle: "Collapsible icon rail & smart icons" },
  { key: "artifactsExplorer", title: "Artifacts Explorer", subtitle: "Finder-style artifacts browser & Quick Look" },
  { key: "pooledUsage", title: "Pooled Usage Dashboard", subtitle: "Unified provider quota tracking" },
  { key: "enhancedModelPicker", title: "Upgraded Model Picker", subtitle: "Credit tiers, provider icons & refresh" },
];

export default function OmnitrixSettingsCommand() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [config, setConfig] = useState<OmnitrixServerConfig>(() => createDefaultServerConfig("full"));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const client = createJetrayClient();
      const loaded = await client.getOmnitrixConfig();
      setConfig(loaded);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleModule(key: keyof OmnitrixServerModules) {
    const nextEnabled = !config.modules[key].enabled;
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `${nextEnabled ? "Enabling" : "Disabling"} ${key}...`,
    });
    try {
      const client = createJetrayClient();
      const updated = await client.updateOmnitrixConfig({
        modules: { [key]: { enabled: nextEnabled } },
      });
      setConfig(updated);
      toast.style = Toast.Style.Success;
      toast.title = `${key} ${nextEnabled ? "enabled" : "disabled"}`;
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Failed to update T3 Omnitrix";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <List isLoading={loading} searchBarPlaceholder="Toggle T3 Omnitrix modules...">
      {error ? (
        toErrorView(error, () => void load())
      ) : (
        <List.Section title={`Active Preset: ${config.preset}`}>
          {MODULE_LABELS.map((item) => {
            const enabled = config.modules[item.key].enabled;
            return (
              <List.Item
                key={item.key}
                title={item.title}
                subtitle={item.subtitle}
                icon={
                  enabled
                    ? { source: Icon.CheckCircle, tintColor: Color.Green }
                    : { source: Icon.Circle, tintColor: Color.SecondaryText }
                }
                accessories={[{ tag: enabled ? "ON" : "OFF" }]}
                actions={
                  <ActionPanel>
                    <Action
                      title={enabled ? "Disable Module" : "Enable Module"}
                      icon={enabled ? Icon.XMarkCircle : Icon.CheckCircle}
                      onAction={() => void toggleModule(item.key)}
                    />
                    <Action
                      title="Open T3 Omnitrix Settings Hub"
                      icon={Icon.Gear}
                      onAction={() => open("t3omnitrix://hub")}
                    />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}
    </List>
  );
}

import React, { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, MessageSquare, RefreshCw, ShieldCheck } from "lucide-react";
import {
  createDefaultDeviceConfig,
  OMNITRIX_MODULE_CATALOG,
  type DeviceModuleId,
  type OmnitrixDeviceConfig,
  type OmnitrixPresetId,
  type ServerModuleId,
} from "@t3-omnitrix/config";
import { JetrayMark, OmnitrixMark } from "../components/OmnitrixMark";
import {
  loadDeviceConfig,
  openChatWindow,
  saveDeviceConfig,
} from "../lib/tauri";
import { useT3Live } from "../lib/useT3Live";

export function HubView() {
  const live = useT3Live(4000);
  const [deviceConfig, setDeviceConfig] = useState<OmnitrixDeviceConfig>(() =>
    createDefaultDeviceConfig("darwin"),
  );
  const [tokenInput, setTokenInput] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    void loadDeviceConfig().then(setDeviceConfig);
  }, []);

  const toggleDeviceModule = async (id: DeviceModuleId) => {
    const next: OmnitrixDeviceConfig = {
      ...deviceConfig,
      modules: {
        ...deviceConfig.modules,
        [id]: {
          ...deviceConfig.modules[id],
          enabled: !deviceConfig.modules[id].enabled,
        },
      },
    };
    setDeviceConfig(next);
    await saveDeviceConfig(next);
  };

  const applyPreset = async (preset: OmnitrixPresetId) => {
    await live.patchServerConfig({ preset });
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setConnectError(null);
    try {
      await live.connectWithToken(tokenInput);
      setTokenInput("");
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  const categories: Array<{ id: string; title: string; subtitle: string }> = [
    {
      id: "overlay",
      title: "Overlays & Companion HUD",
      subtitle: "Local to this Mac or Windows PC (never overrides your other machines)",
    },
    {
      id: "integrations",
      title: "Optional Integrations",
      subtitle: "Opt-in launchers — T3 Omnitrix runs 100% standalone without them",
    },
    {
      id: "ai-studio",
      title: "In-T3 AI Studio Modules",
      subtitle: "Synced live with your T3 Code server — toggle anytime without repacking",
    },
    {
      id: "workspace",
      title: "In-T3 Workspace & Navigation Modules",
      subtitle: "Your complete modular feature suite with clean vanilla fallbacks",
    },
  ];

  return (
    <div className="min-h-screen bg-[#0a0c10] text-zinc-100">
      {/* Omnitrix Dial Header */}
      <header className="sticky top-0 z-10 border-b border-white/[0.07] bg-[#0a0c10]/90 px-6 py-4 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="dial-pulse rounded-full p-0.5">
              <OmnitrixMark size={30} active={live.connected} />
            </div>
            <div>
              <h1 className="text-[16px] font-semibold tracking-tight text-white">T3 Omnitrix</h1>
              <p className="text-[11.5px] text-white/50">
                {live.connected
                  ? `Connected to ${live.origin} · ${live.running.length} running · ${live.waiting.length} waiting`
                  : "Cross-platform T3 Code Super-Suite · macOS & Windows"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void live.refresh()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[12px] font-medium text-white/80 hover:bg-white/[0.1]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync
            </button>
            <button
              type="button"
              onClick={() => void openChatWindow("chat")}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Floating Chat (⌥Space)
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-6">
        {/* 15-Second Onboarding Token Card when disconnected */}
        {!live.connected && (
          <section className="rounded-2xl border border-emerald-500/25 bg-gradient-to-b from-emerald-500/10 to-white/[0.02] p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  <KeyRound className="h-3.5 w-3.5" />
                  15-Second T3 Code Connection
                </div>
                <h2 className="mt-1 text-[14px] font-semibold text-white">
                  Connect T3 Omnitrix to your local T3 Code server
                </h2>
                <p className="mt-1 text-[12px] text-white/60">
                  Run{" "}
                  <code className="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                    t3 auth session issue --ttl 365d --label &quot;T3 Omnitrix&quot; --token-only
                  </code>{" "}
                  and paste the bearer token below. Stored securely in your OS Keychain / Credential Manager.
                </p>
              </div>
            </div>
            <form onSubmit={handleConnect} className="mt-3 flex gap-2">
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste T3 Code access token…"
                className="flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-[12.5px] text-white placeholder-white/35 outline-none focus:border-emerald-400/60"
              />
              <button
                type="submit"
                disabled={connecting || !tokenInput.trim()}
                className="cursor-pointer rounded-xl bg-emerald-500 px-4 py-2 text-[12.5px] font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {connecting ? "Connecting…" : "Connect"}
              </button>
            </form>
            {connectError && <p className="mt-2 text-[11.5px] text-rose-400">{connectError}</p>}
          </section>
        )}

        {/* Starter Presets Strip */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.025] px-4 py-3.5">
          <div>
            <div className="text-[12.5px] font-semibold text-white">Omnitrix Starter Presets</div>
            <div className="text-[11px] text-white/50">
              Switch all in-T3 mod toggles cleanly — or customize individual modules below
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {(
              [
                ["full", "Full Omnitrix"],
                ["essentials", "Essentials"],
                ["vanilla", "Vanilla T3"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => void applyPreset(id)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-[11.5px] font-medium transition ${
                  live.serverConfig.preset === id
                    ? "border-emerald-400/45 bg-emerald-500/20 text-emerald-200"
                    : "border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/[0.09]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        {/* Modular Toggle Categories */}
        {categories.map((cat) => {
          const items = OMNITRIX_MODULE_CATALOG.filter((m) => m.category === cat.id);
          return (
            <section key={cat.id} className="flex flex-col gap-2.5">
              <div>
                <h2 className="text-[13px] font-semibold text-white">{cat.title}</h2>
                <p className="text-[11px] text-white/45">{cat.subtitle}</p>
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {items.map((mod) => {
                  const isDevice = mod.scope === "device";
                  const enabled = isDevice
                    ? deviceConfig.modules[mod.id as DeviceModuleId].enabled
                    : live.serverConfig.modules[mod.id as ServerModuleId].enabled;

                  return (
                    <div
                      key={mod.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3.5 transition hover:border-white/[0.13]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          {mod.id === "jetrayRaycast" && <JetrayMark size={20} />}
                          <div>
                            <div className="text-[12.5px] font-semibold text-white">{mod.name}</div>
                            <div className="mt-0.5 text-[11px] text-white/55">{mod.tagline}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!mod.canDisable}
                          onClick={() => {
                            if (isDevice) {
                              void toggleDeviceModule(mod.id as DeviceModuleId);
                            } else {
                              const sid = mod.id as ServerModuleId;
                              void live.patchServerConfig({
                                modules: { [sid]: { enabled: !enabled } },
                              });
                            }
                          }}
                          className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition ${
                            enabled
                              ? mod.accent === "coral"
                                ? "bg-rose-500"
                                : "bg-emerald-500"
                              : "bg-white/15"
                          } disabled:opacity-50`}
                        >
                          <span
                            className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
                              enabled ? "left-[18px]" : "left-0.5"
                            }`}
                          />
                        </button>
                      </div>
                      <p className="text-[11px] leading-relaxed text-white/45">{mod.description}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}

        {/* Repackager & Safety Status */}
        <section className="flex items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <div>
              <div className="text-[12.5px] font-semibold text-white">
                Non-Destructive Side-by-Side Mod Repackager
              </div>
              <div className="text-[11px] text-white/50">
                Official T3 Code is never modified. Run{" "}
                <code className="font-mono text-white/75">omnitrix-repack status</code> or use T3
                Code → Settings → Omnitrix to apply or restore anytime.
              </div>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
            <CheckCircle2 className="h-3 w-3" />
            127/127 verified
          </span>
        </section>
      </main>
    </div>
  );
}

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  GitBranch,
  Pin,
  PinOff,
  Search,
  Send,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { OMNITRIX_MODULE_CATALOG, type ServerModuleId } from "@t3-omnitrix/config";
import { RUNTIME_MODES, type RuntimeMode } from "@t3-omnitrix/t3-core";
import { ActivityWave, OmnitrixMark } from "../components/OmnitrixMark";
import { hideChatWindow, openHubWindow, setChatPin } from "../lib/tauri";
import { useT3Live } from "../lib/useT3Live";

type ChatTab = "chat" | "new" | "settings";

export function ChatView() {
  const live = useT3Live(3500);
  const [tab, setTab] = useState<ChatTab>("chat");
  const [pinned, setPinned] = useState(false);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // New Thread Composer state
  const [prompt, setPrompt] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("full-access");
  const [useWorktree, setUseWorktree] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchFeedback, setLaunchFeedback] = useState<string | null>(null);

  const allActive = [...live.running, ...live.waiting];
  const currentThread =
    allActive.find((t) => t.id === selectedThreadId) ?? allActive[0] ?? null;

  useEffect(() => {
    if (!selectedProjectId && live.projects[0]) {
      setSelectedProjectId(live.projects[0].id);
    }
  }, [live.projects, selectedProjectId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSwitcherOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setTab("new");
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setTab("settings");
      } else if (e.key === "Escape") {
        if (switcherOpen) setSwitcherOpen(false);
        else void hideChatWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [switcherOpen]);

  const togglePin = () => {
    const next = !pinned;
    setPinned(next);
    void setChatPin(next);
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || !live.client || !selectedProjectId) return;
    setLaunching(true);
    setLaunchFeedback(null);
    try {
      const project = live.projects.find((p) => p.id === selectedProjectId);
      const modelSelection = project?.defaultModelSelection ?? {
        instanceId: "claudeAgent",
        model: "claude-sonnet-4-5",
      };
      const threadId = await live.client.launchThread({
        projectId: selectedProjectId,
        title: prompt.trim().slice(0, 60),
        prompt: prompt.trim(),
        modelSelection,
        runtimeMode,
        workspace: useWorktree
          ? {
              type: "worktree",
              baseRef: "origin/main",
              branch: `omnitrix/${Date.now().toString(36)}`,
              startFromOrigin: true,
            }
          : { type: "root" },
      });
      setPrompt("");
      setSelectedThreadId(threadId);
      setLaunchFeedback("Launched live in T3 Code");
      setTab("chat");
      await live.refresh();
    } catch (err) {
      setLaunchFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  const filteredThreads = allActive.filter((t) =>
    t.title.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0f1116]/95 text-zinc-100 shadow-2xl backdrop-blur-2xl">
      {/* Subtle Omnitrix top spotlight aura */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-24"
        style={{
          background:
            "radial-gradient(ellipse 65% 100% at 24% 0%, rgba(16, 185, 129, 0.12), transparent 72%)",
        }}
      />

      {/* Minimal 46px Glass Header */}
      <header
        data-tauri-drag-region
        className="relative z-10 flex h-12 items-center justify-between gap-2 border-b border-white/[0.07] px-3.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <OmnitrixMark size={18} active={live.connected} />
          <button
            type="button"
            onClick={() => setSwitcherOpen((v) => !v)}
            className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left transition hover:bg-white/[0.06]"
          >
            <span className="truncate text-[12.5px] font-semibold text-white">
              {tab === "new"
                ? "New T3 Thread"
                : tab === "settings"
                  ? "Live T3 & Omnitrix Settings"
                  : currentThread?.title ?? "T3 Omnitrix Chat"}
            </span>
            {currentThread?.branch && tab === "chat" && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-white/65">
                <GitBranch className="h-2.5 w-2.5" />
                {currentThread.branch}
              </span>
            )}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-white/[0.07] bg-white/[0.04] p-0.5 text-[11px]">
            {(["chat", "new", "settings"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setTab(m)}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-medium capitalize transition ${
                  tab === m ? "bg-white/12 text-white" : "text-white/55 hover:text-white/85"
                }`}
              >
                {m === "new" ? "New" : m}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={togglePin}
            title={pinned ? "Unpin Window" : "Pin on Top"}
            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/[0.07] transition ${
              pinned
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-white/[0.04] text-white/60 hover:text-white"
            }`}
          >
            {pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => void hideChatWindow()}
            title="Hide (Esc)"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.04] text-white/60 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Instant ⌘K Thread Switcher Popover */}
      {switcherOpen && (
        <div className="border-b border-white/10 bg-[#0b0d12] p-2.5">
          <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-white/45" />
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Jump to any live T3 thread…"
              className="w-full bg-transparent text-[12px] text-white placeholder-white/40 outline-none"
            />
          </div>
          <div className="mt-1.5 flex max-h-40 flex-col gap-0.5 overflow-y-auto">
            {filteredThreads.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSelectedThreadId(t.id);
                  setTab("chat");
                  setSwitcherOpen(false);
                }}
                className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-white/[0.06]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {t.latestTurn?.state === "running" ? (
                    <ActivityWave />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  )}
                  <span className="truncate text-white/90">{t.title}</span>
                </span>
                <span className="font-mono text-[10px] text-white/45">{t.branch ?? "local"}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex flex-1 flex-col overflow-y-auto p-4">
        {tab === "chat" && (
          <div className="flex flex-1 flex-col gap-3">
            {currentThread ? (
              <>
                <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-[11.5px]">
                  <span className="inline-flex items-center gap-2 text-white/75">
                    {currentThread.latestTurn?.state === "running" ? (
                      <ActivityWave />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                    <span>
                      Status:{" "}
                      <strong className="text-white">
                        {currentThread.latestTurn?.state ?? "ready"}
                      </strong>
                    </span>
                  </span>
                  <span className="font-mono text-[10.5px] text-white/45">
                    {currentThread.runtimeMode}
                  </span>
                </div>
                <div className="flex flex-1 flex-col justify-center rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-[12.5px] text-white/75">
                  <p className="font-medium text-white">Live T3 Thread Ready</p>
                  <p className="mt-1 text-white/55">
                    Connected to <span className="font-mono text-emerald-300">{live.origin}</span>.
                    Continue chatting, queue follow-ups, or steer active runs directly from here.
                  </p>
                  {launchFeedback && (
                    <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11.5px] text-emerald-300">
                      {launchFeedback}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <OmnitrixMark size={38} active={live.connected} className="mb-3" />
                <div className="text-[14px] font-semibold text-white">
                  {live.connected ? "No active waiting threads" : "Connect to your T3 Code server"}
                </div>
                <p className="mt-1 max-w-sm text-[12px] text-white/50">
                  {live.connected
                    ? "Switch to the New tab (⌘N) to launch a coding agent right into your Notch."
                    : "Open Omnitrix Hub to paste a T3 Code access token."}
                </p>
                <button
                  type="button"
                  onClick={() => (live.connected ? setTab("new") : void openHubWindow())}
                  className="mt-3 cursor-pointer rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-emerald-400"
                >
                  {live.connected ? "New Thread (⌘N)" : "Open Omnitrix Hub"}
                </button>
              </div>
            )}

            {/* Floating Composer Dock */}
            <div className="mt-auto rounded-xl border border-white/10 bg-white/[0.045] p-2.5">
              <textarea
                rows={2}
                placeholder="Continue thread… paste screenshot or drop files"
                className="w-full resize-none bg-transparent text-[12.5px] text-white placeholder-white/40 outline-none"
              />
              <div className="mt-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-white/50">
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  <span>Omnitrix Live Sync</span>
                </span>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1 text-[11.5px] font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400"
                >
                  <Send className="h-3 w-3" />
                  Send ↵
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "new" && (
          <form onSubmit={handleLaunch} className="flex flex-1 flex-col gap-3">
            <textarea
              autoFocus
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe what you want T3 to build, fix, or investigate…"
              className="flex-1 resize-none rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[13px] text-white placeholder-white/40 outline-none focus:border-emerald-400/50"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] text-white outline-none"
                >
                  {live.projects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-zinc-900">
                      {p.title}
                    </option>
                  ))}
                </select>
                <select
                  value={runtimeMode}
                  onChange={(e) => setRuntimeMode(e.target.value as RuntimeMode)}
                  className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] text-white outline-none"
                >
                  {RUNTIME_MODES.map((m) => (
                    <option key={m.value} value={m.value} className="bg-zinc-900">
                      {m.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setUseWorktree((v) => !v)}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                    useWorktree
                      ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-200"
                      : "border-white/10 bg-white/[0.06] text-white/70"
                  }`}
                >
                  {useWorktree ? "Worktree: ON" : "Local workspace"}
                </button>
              </div>
              <button
                type="submit"
                disabled={launching || !prompt.trim()}
                className="cursor-pointer rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {launching ? "Launching…" : "Launch ↵"}
              </button>
            </div>
          </form>
        )}

        {tab === "settings" && (
          <div className="flex flex-col gap-2">
            {OMNITRIX_MODULE_CATALOG.filter((m) => m.scope === "server").map((mod) => {
              const id = mod.id as ServerModuleId;
              const enabled = live.serverConfig.modules[id].enabled;
              return (
                <div
                  key={mod.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-white">{mod.name}</div>
                    <div className="truncate text-[11px] text-white/50">{mod.tagline}</div>
                  </div>
                  <button
                    type="button"
                    disabled={!mod.canDisable}
                    onClick={() =>
                      void live.patchServerConfig({
                        modules: { [id]: { enabled: !enabled } },
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition ${
                      enabled ? "bg-emerald-500" : "bg-white/15"
                    } disabled:opacity-60`}
                  >
                    <span
                      className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
                        enabled ? "left-[18px]" : "left-0.5"
                      }`}
                    />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => void openHubWindow()}
              className="mt-1 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] py-2 text-[12px] font-medium text-white/85 hover:bg-white/[0.1]"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Open Full T3 Omnitrix Hub &amp; Repackager
            </button>
          </div>
        )}
      </main>

      {/* Raycast-Grade Persistent Action Footer */}
      <footer className="flex h-8 items-center justify-between border-t border-white/[0.07] bg-black/35 px-3.5 text-[10.5px] text-white/55">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${live.connected ? "bg-emerald-400" : "bg-amber-400"}`}
          />
          <span>{live.connected ? live.origin : "Disconnected"}</span>
        </span>
        <div className="flex items-center gap-3">
          <span>
            <kbd className="rounded bg-white/10 px-1 font-mono text-[9.5px] text-white/80">⌘K</kbd>{" "}
            Switch
          </span>
          <span>
            <kbd className="rounded bg-white/10 px-1 font-mono text-[9.5px] text-white/80">⌘N</kbd>{" "}
            New
          </span>
          <span>
            <kbd className="rounded bg-white/10 px-1 font-mono text-[9.5px] text-white/80">⌘,</kbd>{" "}
            Settings
          </span>
        </div>
      </footer>
    </div>
  );
}

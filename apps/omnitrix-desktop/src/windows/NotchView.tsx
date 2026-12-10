import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Plus, Upload } from "lucide-react";
import { ActivityWave, OmnitrixMark } from "../components/OmnitrixMark";
import {
  getNotchGeometry,
  openChatWindow,
  openHubWindow,
  setNotchBounds,
  setNotchIgnoreCursor,
  type NotchGeometry,
} from "../lib/tauri";
import { useT3Live } from "../lib/useT3Live";

type NotchMode = "compact" | "peek" | "expanded" | "drop";

export function NotchView() {
  const live = useT3Live(3000);
  const [geom, setGeom] = useState<NotchGeometry | null>(null);
  const [mode, setMode] = useState<NotchMode>("compact");
  const [quickReply, setQuickReply] = useState("");
  const dwellRef = useRef<number | null>(null);
  const leaveRef = useRef<number | null>(null);

  useEffect(() => {
    void getNotchGeometry().then(setGeom);
  }, []);

  const isMacNotch = geom ? geom.platform === "darwin" && geom.hasHardwareNotch : true;

  // Dynamically resize & re-center the native notch window so transparent regions
  // never intercept clicks on macOS menu bar items or app windows underneath.
  useEffect(() => {
    if (mode === "compact") {
      void setNotchBounds(isMacNotch ? 286 : 172, isMacNotch ? 36 : 44);
    } else if (mode === "peek") {
      void setNotchBounds(454, 60);
    } else if (mode === "drop") {
      void setNotchBounds(410, 140);
    } else {
      void setNotchBounds(474, 340);
    }
  }, [mode, isMacNotch]);
  const hasDecision = live.waiting.some((t) => (t.pendingRequestCount ?? 0) > 0);
  const heroThread = live.waiting[0] ?? live.running[0] ?? null;

  const handleEnter = () => {
    if (leaveRef.current) window.clearTimeout(leaveRef.current);
    void setNotchIgnoreCursor(false);
    if (mode === "compact") {
      dwellRef.current = window.setTimeout(() => setMode("expanded"), 180);
    }
  };

  const handleLeave = () => {
    if (dwellRef.current) window.clearTimeout(dwellRef.current);
    leaveRef.current = window.setTimeout(() => {
      setMode("compact");
    }, 220);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setMode("drop");
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setMode("compact");
    void openChatWindow("new");
  };

  const projectName = (projectId: string) =>
    live.projects.find((p) => p.id === projectId)?.title ?? "workspace";

  return (
    <div
      className="flex w-full justify-center"
      style={{ paddingTop: isMacNotch ? 0 : 6 }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div
        className="flex items-start justify-center"
        style={{
          filter: "drop-shadow(0 20px 36px rgba(0, 0, 0, 0.78))",
        }}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
      >
        {isMacNotch && (
          <svg width="16" height="16" viewBox="0 0 16 16" className="-mr-px shrink-0 fill-black">
            <path d="M0,0 L16,0 L16,16 C16,7.16 8.84,0 0,0 Z" />
          </svg>
        )}

        <div
          className={isMacNotch ? "omnitrix-notch-island" : "omnitrix-win-pill"}
          style={{
            width:
              mode === "compact"
                ? isMacNotch
                  ? 250
                  : 158
                : mode === "peek"
                  ? 416
                  : mode === "drop"
                    ? 372
                    : 438,
            minHeight: mode === "compact" ? 32 : undefined,
          }}
        >
          {/* Subtle Omnitrix emerald / volt-gold top ambient aura */}
          {mode !== "compact" && (
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-20"
              style={{
                background: hasDecision
                  ? "radial-gradient(ellipse 68% 100% at 50% 0%, rgba(251, 191, 36, 0.16), transparent 74%)"
                  : "radial-gradient(ellipse 68% 100% at 50% 0%, rgba(16, 185, 129, 0.16), transparent 74%)",
              }}
            />
          )}

          {mode === "compact" && (
            <button
              type="button"
              onClick={() => setMode("expanded")}
              className="flex h-8 w-full cursor-pointer items-center justify-between px-3 text-[11.5px] font-semibold tabular-nums text-white/90"
            >
              <span className="inline-flex items-center gap-1.5">
                {live.running.length > 0 ? (
                  <>
                    <ActivityWave />
                    <span>{live.running.length}</span>
                  </>
                ) : (
                  <OmnitrixMark size={15} active={live.connected} />
                )}
              </span>

              {isMacNotch && <span className="h-full w-[116px]" />}

              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-[7px] w-[7px] rounded-full ${
                    hasDecision
                      ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]"
                      : live.waiting.length > 0
                        ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                        : "bg-zinc-600"
                  }`}
                />
                <span>{live.waiting.length}</span>
              </span>
            </button>
          )}

          {mode === "expanded" && (
            <div className="relative px-3.5 pb-3 pt-1.5">
              {/* Symmetrical camera-straddling header */}
              <div
                className={`mb-2.5 grid items-center ${
                  isMacNotch ? "h-6 grid-cols-[1fr_104px_1fr]" : "h-6 grid-cols-[1fr_auto]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void openHubWindow()}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-white/75 hover:text-white"
                >
                  <OmnitrixMark size={15} active={live.connected} />
                  <span className="truncate font-medium">
                    {live.connected ? "T3 Omnitrix" : "Connect T3"}
                  </span>
                </button>
                {isMacNotch && <div />}
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => void openChatWindow("new")}
                    title="New T3 Thread"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-white/[0.07] text-white/80 hover:bg-white/[0.14] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void openChatWindow("chat", heroThread?.id)}
                    title="Pop Out Floating Chat"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-white/[0.07] text-white/80 hover:bg-white/[0.14] hover:text-white"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Hero Card */}
              {heroThread ? (
                <div
                  className={`mb-2 rounded-xl border px-3 py-2.5 ${
                    (heroThread.pendingRequestCount ?? 0) > 0
                      ? "border-amber-400/25 bg-gradient-to-b from-amber-400/10 to-white/[0.03]"
                      : "border-emerald-400/25 bg-gradient-to-b from-emerald-400/10 to-white/[0.03]"
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold uppercase tracking-wider ${
                        (heroThread.pendingRequestCount ?? 0) > 0
                          ? "text-amber-300"
                          : "text-emerald-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          (heroThread.pendingRequestCount ?? 0) > 0
                            ? "bg-amber-400"
                            : "bg-emerald-400"
                        }`}
                      />
                      {(heroThread.pendingRequestCount ?? 0) > 0
                        ? "Needs your decision"
                        : heroThread.latestTurn?.state === "running"
                          ? "Running now"
                          : "Ready for you"}
                    </span>
                    <span className="text-white/45">{projectName(heroThread.projectId)}</span>
                  </div>
                  <div className="mt-1 truncate text-[12.5px] font-semibold text-white">
                    {heroThread.title}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openChatWindow("chat", heroThread.id)}
                      className="cursor-pointer rounded-md border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                    >
                      Continue Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => void openHubWindow()}
                      className="cursor-pointer rounded-md border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] text-white/80 hover:bg-white/[0.12]"
                    >
                      Omnitrix Hub
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mb-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-center">
                  <div className="text-[12px] font-medium text-white/85">
                    {live.connected ? "All threads settled" : "Connect to T3 Code"}
                  </div>
                  <div className="mt-0.5 text-[11px] text-white/45">
                    {live.connected
                      ? "Press ⌥Space to launch a new coding session"
                      : "Open Omnitrix Hub to paste your local T3 access token"}
                  </div>
                </div>
              )}

              {/* Compact Borderless Queue */}
              <div className="flex flex-col gap-0.5">
                {[...live.running, ...live.waiting]
                  .filter((t) => t.id !== heroThread?.id)
                  .slice(0, 3)
                  .map((thread) => (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => void openChatWindow("chat", thread.id)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {thread.latestTurn?.state === "running" ? (
                          <ActivityWave />
                        ) : (
                          <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-emerald-400" />
                        )}
                        <span className="truncate text-[12px] font-medium text-white/90">
                          {thread.title}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] text-white/45">
                        {projectName(thread.projectId)}
                      </span>
                    </button>
                  ))}
              </div>

              {/* Docked Quick Reply */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!quickReply.trim()) return;
                  setQuickReply("");
                  void openChatWindow("chat", heroThread?.id);
                }}
                className="mt-2 flex items-center gap-2 rounded-lg bg-white/[0.06] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
              >
                <input
                  value={quickReply}
                  onChange={(e) => setQuickReply(e.target.value)}
                  placeholder={
                    heroThread
                      ? `Quick reply to "${heroThread.title}"…`
                      : "Quick prompt T3 Omnitrix…"
                  }
                  className="w-full bg-transparent text-[11.5px] text-white placeholder-white/40 outline-none"
                />
                <kbd className="rounded border border-white/10 bg-white/10 px-1.5 py-0.5 font-mono text-[9.5px] text-white/75">
                  ↵
                </kbd>
              </form>
            </div>
          )}

          {mode === "drop" && (
            <div className="p-4">
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-emerald-400/60 bg-emerald-500/10 py-5 text-center">
                <Upload className="h-5 w-5 text-emerald-300" />
                <div className="mt-1.5 text-[12.5px] font-semibold text-emerald-200">
                  Drop files or screenshots to prompt T3
                </div>
                <div className="mt-0.5 text-[11px] text-white/50">
                  Opens Floating Launcher with files attached
                </div>
              </div>
            </div>
          )}
        </div>

        {isMacNotch && (
          <svg width="16" height="16" viewBox="0 0 16 16" className="-ml-px shrink-0 fill-black">
            <path d="M0,0 L16,0 C7.16,0 0,7.16 0,16 Z" />
          </svg>
        )}
      </div>
    </div>
  );
}

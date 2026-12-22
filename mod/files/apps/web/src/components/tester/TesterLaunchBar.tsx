import type {
  ResolvedRunCapabilities,
  TesterAuthProfile,
  TesterHandoffMode,
  TesterProviderId,
  TesterRun,
  TesterRunMode,
  TesterRunProfile,
  TesterSetup,
  TesterSuggestion,
  TesterSurfaceKind,
  TesterTargetDescriptor,
  TesterViewportPreset,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  BookmarkIcon,
  ChevronDownIcon,
  FlaskConicalIcon,
  Globe2Icon,
  KeyRoundIcon,
  LaptopIcon,
  Maximize2Icon,
  Minimize2Icon,
  PauseIcon,
  PlayIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

function formatElapsed(startedAt: number, finishedAt: number | null, now: number): string {
  const sec = Math.max(0, Math.floor(((finishedAt ?? now) - startedAt) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface TesterLaunchBarProps {
  readonly setup: TesterSetup;
  readonly activeRun: TesterRun | null;
  readonly capabilities: ResolvedRunCapabilities | null;
  readonly targets: ReadonlyArray<TesterTargetDescriptor>;
  readonly suggestions: ReadonlyArray<TesterSuggestion>;
  readonly profiles: ReadonlyArray<TesterRunProfile>;
  readonly authProfiles: ReadonlyArray<TesterAuthProfile>;
  readonly isRunning: boolean;
  readonly isPaused: boolean;
  readonly busy: boolean;
  readonly focused: boolean;
  readonly onPatchSetup: (patch: Partial<TesterSetup>) => void;
  readonly onReplaceSetup: (setup: TesterSetup) => void;
  readonly onStart: () => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly onToggleFocus: () => void;
  readonly onSaveProfile: (name: string) => void;
  readonly onDeleteProfile: (name: string) => void;
  readonly onBeginManualLogin: () => void;
  readonly onDeleteAuthProfile: (id: string) => void;
}

const PROVIDER_OPTIONS: ReadonlyArray<{
  readonly id: TesterProviderId;
  readonly label: string;
  readonly scope: string;
}> = [
  {
    id: "omnitrix-vision",
    label: "Vision AI (Native)",
    scope: "Live stream, visual+semantic grounding, oracle diagnostics & human takeover.",
  },
  {
    id: "combined",
    label: "Combined Sweep (AI + Playwright)",
    scope: "Runs Vision AI exploration plus workspace Playwright specs in one ticket board.",
  },
  {
    id: "playwright",
    label: "Playwright Suite",
    scope: "Executes workspace Playwright specs (Workspace config or Watch live mode).",
  },
  {
    id: "maestro-ad",
    label: "Maestro Mobile (v2)",
    scope: "Runs resumable Maestro YAML flows on booted iOS/Android devices.",
  },
  {
    id: "mcp-tester",
    label: "MCP Testing Agent (v3)",
    scope: "Connects an external MCP testing server (e.g. playwright-mcp).",
  },
  {
    id: "stagehand",
    label: "Stagehand (v3)",
    scope: "Uses workspace @browserbasehq/stagehand automation scripts.",
  },
  {
    id: "cloud-firebase",
    label: "Firebase App Testing (v3)",
    scope: "Imports or runs Firebase App Distribution AI testing results.",
  },
  {
    id: "cloud-journeys",
    label: "Android Journeys (v3)",
    scope: "Runs Google Android Studio Journeys Gradle tasks.",
  },
];

export function TesterLaunchBar(props: TesterLaunchBarProps) {
  const gt = useGT();
  const {
    setup,
    activeRun,
    capabilities,
    targets,
    suggestions,
    profiles,
    authProfiles,
    isRunning,
    isPaused,
    busy,
    focused,
  } = props;

  const [openDrawer, setOpenDrawer] = useState<null | "policy" | "settings" | "profiles">(null);
  const [showCriteria, setShowCriteria] = useState(
    Boolean(setup.hint.trim() || setup.successCriteria.trim() || setup.expectedText.trim()),
  );
  const [profileName, setProfileName] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  const webTargets = targets.filter((t) => t.kind === "web" || t.kind === "mobile-web");
  const desktopTargets = targets.filter(
    (t) => t.kind === "electron" || t.kind === "tauri" || t.kind === "desktop",
  );
  const deviceTargets = targets.filter((t) => t.kind === "ios" || t.kind === "android");

  const handoffLabel =
    setup.handoffMode === "review"
      ? gt("Review")
      : setup.handoffMode === "auto-confirmed"
        ? gt("Auto (Confirmed)")
        : gt("Auto (All)");

  const applySuggestion = (s: TesterSuggestion) => {
    props.onPatchSetup({
      goal: s.goal,
      hint: s.hint,
      successCriteria: s.successCriteria,
      runMode: s.runMode,
      viewport: s.viewport,
      provider: s.source === "workspace-suite" ? "playwright" : "omnitrix-vision",
    });
  };

  const handleSelectTarget = (value: string) => {
    const found = targets.find((t) => t.id === value);
    if (found) {
      props.onPatchSetup({
        surfaceKind: found.kind,
        url: found.urlOrRef,
        targetId: found.id,
        ...(found.deviceHostId ? { deviceHostId: found.deviceHostId } : {}),
        ...(found.deviceId ? { deviceId: found.deviceId } : {}),
        viewport: found.kind === "mobile-web" ? "mobile-web" : setup.viewport,
      });
    }
  };

  const activeProviderMeta =
    PROVIDER_OPTIONS.find((p) => p.id === setup.provider) ?? PROVIDER_OPTIONS[0]!;

  return (
    <header className="shrink-0 border-b border-border/80 bg-card/80">
      {/* Row 1: Primary Launch Bar */}
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2">
        <div className="flex items-center gap-1.5 pr-1">
          <FlaskConicalIcon className="size-3.5 text-emerald-500" />
          <span className="text-xs font-semibold tracking-tight text-foreground">
            {gt("Tester")}
          </span>
        </div>

        {/* Target selector + manual URL */}
        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-border/80 bg-background px-1.5 py-0.5">
          {setup.surfaceKind === "ios" ||
          setup.surfaceKind === "android" ||
          setup.surfaceKind === "mobile-web" ? (
            <SmartphoneIcon className="size-3 shrink-0 text-muted-foreground" />
          ) : setup.surfaceKind === "electron" ||
            setup.surfaceKind === "tauri" ||
            setup.surfaceKind === "desktop" ? (
            <LaptopIcon className="size-3 shrink-0 text-muted-foreground" />
          ) : (
            <Globe2Icon className="size-3 shrink-0 text-muted-foreground" />
          )}

          {targets.length > 0 ? (
            <select
              aria-label={gt("Detected target")}
              value={setup.targetId ?? ""}
              disabled={isRunning}
              onChange={(e) => handleSelectTarget(e.target.value)}
              className="max-w-36 truncate bg-transparent text-[11px] font-medium text-muted-foreground outline-none hover:text-foreground"
            >
              <option value="">{gt("Custom URL")}</option>
              {webTargets.length > 0 ? (
                <optgroup label={gt("Web")}>
                  {webTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {desktopTargets.length > 0 ? (
                <optgroup label={gt("Desktop apps")}>
                  {desktopTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {deviceTargets.length > 0 ? (
                <optgroup label={gt("Devices")}>
                  {deviceTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          ) : null}

          <input
            type="text"
            aria-label={gt("Target URL or device")}
            value={setup.url}
            disabled={isRunning}
            onChange={(e) => props.onPatchSetup({ url: e.target.value, targetId: undefined })}
            placeholder="http://localhost:3000"
            className="min-w-28 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/60 outline-none"
          />
        </div>

        {/* Review / Auto Policy trigger */}
        <Button
          size="xs"
          variant={openDrawer === "policy" ? "secondary" : "outline"}
          aria-expanded={openDrawer === "policy"}
          onClick={() => setOpenDrawer(openDrawer === "policy" ? null : "policy")}
          className="h-7 gap-1 px-2 text-[11px]"
        >
          <span>{handoffLabel}</span>
          {setup.maxLoops > 1 ? (
            <span className="rounded bg-muted px-1 font-mono text-[10px]">
              {setup.maxLoops}×
            </span>
          ) : null}
          <ChevronDownIcon className="size-3 opacity-60" />
        </Button>

        {/* Run Settings trigger */}
        <Button
          size="xs"
          variant={openDrawer === "settings" ? "secondary" : "outline"}
          aria-expanded={openDrawer === "settings"}
          onClick={() => setOpenDrawer(openDrawer === "settings" ? null : "settings")}
          className="h-7 gap-1 px-2 text-[11px]"
        >
          <SlidersHorizontalIcon className="size-3" />
          <span className="hidden sm:inline">{gt("Run settings")}</span>
        </Button>

        {/* Named Profiles trigger */}
        <Button
          size="xs"
          variant={openDrawer === "profiles" ? "secondary" : "ghost"}
          aria-expanded={openDrawer === "profiles"}
          aria-label={gt("Run profiles")}
          onClick={() => setOpenDrawer(openDrawer === "profiles" ? null : "profiles")}
          className="h-7 px-1.5 text-[11px]"
        >
          <BookmarkIcon className="size-3.5" />
          {profiles.length > 0 ? (
            <span className="ml-0.5 text-[10px] text-muted-foreground">{profiles.length}</span>
          ) : null}
        </Button>

        {/* Primary Run / Stop */}
        {!isRunning ? (
          <Button
            size="xs"
            variant="default"
            disabled={busy || capabilities?.ready === false}
            onClick={props.onStart}
            className="h-7 gap-1 bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
          >
            <PlayIcon className="size-3 fill-current" />
            {gt("Run")}
          </Button>
        ) : (
          <div className="flex items-center gap-1">
            {activeRun?.capabilities.controls.includes("pause") ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={isPaused ? props.onResume : props.onPause}
                className="h-7 gap-1 px-2 text-[11px]"
              >
                {isPaused ? <PlayIcon className="size-3" /> : <PauseIcon className="size-3" />}
                {isPaused ? gt("Resume") : gt("Pause")}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={props.onStop}
              className="h-7 gap-1 px-2 text-[11px]"
            >
              <SquareIcon className="size-2.5 fill-current" />
              {gt("Stop")}
            </Button>
          </div>
        )}

        {/* Focus mode toggle */}
        <Button
          size="xs"
          variant="ghost"
          aria-label={focused ? gt("Exit Focus mode") : gt("Full-Stage Focus")}
          title={focused ? gt("Exit Focus mode") : gt("Full-Stage Focus")}
          onClick={props.onToggleFocus}
          className="h-7 w-7 p-0"
        >
          {focused ? (
            <Minimize2Icon className="size-3.5" />
          ) : (
            <Maximize2Icon className="size-3.5" />
          )}
        </Button>
      </div>

      {/* Row 2: Goal composer (collapses cleanly to goal summary while running) */}
      {!isRunning ? (
        <div className="space-y-1.5 border-t border-border/50 px-2.5 py-2">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              aria-label={gt("Test goal")}
              value={setup.goal}
              onChange={(e) => props.onPatchSetup({ goal: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  props.onStart();
                }
              }}
              placeholder={gt(
                "Describe what to test, or pick a diff-suggested scenario below… (⌘↵ to run)",
              )}
              className="h-7 flex-1 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-ring"
            />
            <button
              type="button"
              onClick={() => setShowCriteria((v) => !v)}
              className="shrink-0 rounded-md border border-border/70 px-2 py-1 text-[10.5px] font-medium text-muted-foreground hover:text-foreground"
            >
              {showCriteria ? gt("Hide criteria") : gt("+ Hint / Criteria")}
            </button>
          </div>

          {showCriteria ? (
            <div className="grid gap-1.5 sm:grid-cols-3">
              <input
                type="text"
                aria-label={gt("Optional hint for AI")}
                value={setup.hint}
                onChange={(e) => props.onPatchSetup({ hint: e.target.value })}
                placeholder={gt("Optional hint (e.g. click Coupon tab first)")}
                className="h-7 rounded-md border border-border/70 bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground/60 outline-none"
              />
              <input
                type="text"
                aria-label={gt("Success criteria")}
                value={setup.successCriteria}
                onChange={(e) => props.onPatchSetup({ successCriteria: e.target.value })}
                placeholder={gt("Success criteria (e.g. Discount applied, no 500s)")}
                className="h-7 rounded-md border border-border/70 bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground/60 outline-none"
              />
              <input
                type="text"
                aria-label={gt("Expected visible text")}
                value={setup.expectedText}
                onChange={(e) => props.onPatchSetup({ expectedText: e.target.value })}
                placeholder={gt("Expected visible text (optional)")}
                className="h-7 rounded-md border border-border/70 bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground/60 outline-none"
              />
            </div>
          ) : null}

          {/* Diff-aware clickable suggestion chips */}
          {suggestions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-0.5 flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                <SparklesIcon className="size-3 text-emerald-500" />
                {gt("Suggested:")}
              </span>
              {suggestions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => applySuggestion(s)}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
                    setup.goal === s.goal && setup.runMode === s.runMode
                      ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-400"
                      : "border-border/70 bg-background/80 text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  {s.title}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Preflight readiness / setup reason banner (always honest about capabilities) */}
      {capabilities && (!capabilities.ready || capabilities.setupReason) ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 border-t px-2.5 py-1.5 text-[11px]",
            !capabilities.ready
              ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
              : "border-border/60 bg-muted/30 text-muted-foreground",
          )}
        >
          <span>
            <strong className="font-semibold">{capabilities.providerLabel}:</strong>{" "}
            {capabilities.setupReason}
            {capabilities.setupAction ? ` ${capabilities.setupAction}` : ""}
          </span>
        </div>
      ) : null}

      {/* Vercel-style persistent run status strip */}
      {activeRun ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/25 px-2.5 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "size-2 shrink-0 rounded-full",
                activeRun.phase === "running" ||
                  activeRun.phase === "preflight" ||
                  activeRun.phase === "fixing" ||
                  activeRun.phase === "waiting_rebuild"
                  ? "bg-amber-500"
                  : activeRun.phase === "paused_human"
                    ? "bg-rose-500"
                    : activeRun.outcome === "passed" || activeRun.outcome === "no_findings"
                      ? "bg-emerald-500"
                      : activeRun.outcome === "findings"
                        ? "bg-rose-500"
                        : "bg-muted-foreground",
              )}
            />
            <span className="font-semibold capitalize text-foreground">
              {activeRun.phase.replace("_", " ")}
            </span>
            <span className="font-mono text-muted-foreground">
              {formatElapsed(activeRun.startedAt, activeRun.finishedAt, now)}
            </span>
            {activeRun.knownStepTotal ? (
              <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-foreground">
                {activeRun.completedStepCount} / {activeRun.knownStepTotal}
              </span>
            ) : null}
            <span className="truncate text-muted-foreground">{activeRun.phaseDetail}</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px] text-muted-foreground">
            <span>{activeRun.capabilities.providerLabel}</span>
            {activeRun.totalCostUsd > 0 ? (
              <span>${activeRun.totalCostUsd.toFixed(3)}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Expandable Policy Popover */}
      {openDrawer === "policy" ? (
        <div className="grid gap-3 border-t border-border/80 bg-background/95 p-3 text-xs sm:grid-cols-2">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {gt("Handoff policy")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["review", gt("Review tickets")],
                  ["auto-confirmed", gt("Auto-fix (Confirmed)")],
                  ["auto-all", gt("Auto-fix (All)")],
                ] as ReadonlyArray<[TesterHandoffMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => props.onPatchSetup({ handoffMode: mode })}
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px] font-medium",
                    setup.handoffMode === mode
                      ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-400"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] text-muted-foreground">{gt("Loops:")}</span>
              {[1, 2, 3, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => props.onPatchSetup({ maxLoops: n })}
                  className={cn(
                    "rounded border px-2 py-0.5 font-mono text-[11px]",
                    setup.maxLoops === n
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] text-muted-foreground" htmlFor="tester-batch-cap">
                {gt("Batch cap / loop:")}
              </label>
              <select
                id="tester-batch-cap"
                value={setup.batchCapPerLoop}
                onChange={(e) => props.onPatchSetup({ batchCapPerLoop: Number(e.target.value) })}
                className="rounded border border-border bg-card px-1.5 py-0.5 text-[11px]"
              >
                {[2, 4, 6, 8].map((cap) => (
                  <option key={cap} value={cap}>
                    {cap}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {gt("Fix destination & guardrails")}
            </div>
            <div className="flex gap-1.5">
              {(
                [
                  ["active-thread", gt("Active thread")],
                  ["fix-subthread", gt("Dedicated fix sub-thread")],
                ] as const
              ).map(([dest, label]) => (
                <button
                  key={dest}
                  type="button"
                  onClick={() => props.onPatchSetup({ fixDestination: dest })}
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px]",
                    setup.fixDestination === dest
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-foreground">
              <input
                type="checkbox"
                checked={setup.pauseBetweenLoops}
                onChange={(e) => props.onPatchSetup({ pauseBetweenLoops: e.target.checked })}
              />
              {gt("Pause between loops for review")}
            </label>
            <label className="flex items-center gap-2 text-[11px] text-foreground">
              <input
                type="checkbox"
                checked={setup.autoPauseOnRegressions}
                onChange={(e) => props.onPatchSetup({ autoPauseOnRegressions: e.target.checked })}
              />
              {gt("Auto-halt on regression spike (≥2)")}
            </label>
            <label className="flex items-center gap-2 text-[11px] text-foreground">
              <input
                type="checkbox"
                checked={setup.promoteFixedToTests}
                onChange={(e) => props.onPatchSetup({ promoteFixedToTests: e.target.checked })}
              />
              {gt("Offer regression export when green")}
            </label>
          </div>
        </div>
      ) : null}

      {/* Expandable Run Settings Popover */}
      {openDrawer === "settings" ? (
        <div className="grid gap-3 border-t border-border/80 bg-background/95 p-3 text-xs sm:grid-cols-2">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {gt("Engine & Surface")}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-0.5">
                <span className="text-[10.5px] text-muted-foreground">{gt("Provider")}</span>
                <select
                  value={setup.provider}
                  onChange={(e) =>
                    props.onPatchSetup({ provider: e.target.value as TesterProviderId })
                  }
                  className="w-full rounded border border-border bg-card px-2 py-1 text-[11px]"
                >
                  {PROVIDER_OPTIONS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-0.5">
                <span className="text-[10.5px] text-muted-foreground">{gt("Surface")}</span>
                <select
                  value={setup.surfaceKind}
                  onChange={(e) =>
                    props.onPatchSetup({ surfaceKind: e.target.value as TesterSurfaceKind })
                  }
                  className="w-full rounded border border-border bg-card px-2 py-1 text-[11px]"
                >
                  <option value="web">{gt("Desktop Web")}</option>
                  <option value="mobile-web">{gt("Mobile Web (390×844)")}</option>
                  <option value="electron">{gt("Electron (CDP)")}</option>
                  <option value="tauri">{gt("Tauri App")}</option>
                  <option value="ios">{gt("iOS Simulator")}</option>
                  <option value="android">{gt("Android Emulator")}</option>
                  <option value="desktop">{gt("Native Desktop")}</option>
                </select>
              </label>
            </div>
            <p className="text-[10.5px] text-muted-foreground">{activeProviderMeta.scope}</p>

            {/* Playwright Mode toggle */}
            {setup.provider === "playwright" || setup.provider === "combined" ? (
              <div className="flex items-center gap-1.5">
                <span className="text-[10.5px] text-muted-foreground">{gt("Playwright mode:")}</span>
                {(
                  [
                    ["workspace", gt("Workspace")],
                    ["watch-live", gt("Watch live")],
                  ] as const
                ).map(([pwMode, label]) => (
                  <button
                    key={pwMode}
                    type="button"
                    onClick={() => props.onPatchSetup({ playwrightMode: pwMode })}
                    className={cn(
                      "rounded border px-2 py-0.5 text-[10.5px]",
                      setup.playwrightMode === pwMode
                        ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-400"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Viewport + Run Mode */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <span className="text-[10.5px] text-muted-foreground">{gt("Viewport:")}</span>
                {(["desktop", "mobile-web", "both"] as ReadonlyArray<TesterViewportPreset>).map(
                  (vp) => (
                    <button
                      key={vp}
                      type="button"
                      onClick={() => props.onPatchSetup({ viewport: vp })}
                      className={cn(
                        "rounded border px-1.5 py-0.5 text-[10.5px]",
                        setup.viewport === vp
                          ? "border-primary bg-primary/15 text-foreground"
                          : "border-border text-muted-foreground",
                      )}
                    >
                      {vp === "desktop" ? "1280" : vp === "mobile-web" ? "390" : gt("Both")}
                    </button>
                  ),
                )}
              </div>

              <select
                aria-label={gt("Run mode")}
                value={setup.runMode}
                onChange={(e) => props.onPatchSetup({ runMode: e.target.value as TesterRunMode })}
                className="rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px]"
              >
                <option value="diff-sweep">{gt("Diff-guided sweep")}</option>
                <option value="goal">{gt("Goal check")}</option>
                <option value="exploratory">{gt("Exploratory bug hunt")}</option>
                <option value="regression-suite">{gt("Regression suite")}</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {gt("Auth profile, limits & safety")}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <KeyRoundIcon className="size-3 text-muted-foreground" />
              <select
                aria-label={gt("Auth profile")}
                value={setup.authProfileId ?? ""}
                onChange={(e) => props.onPatchSetup({ authProfileId: e.target.value || null })}
                className="flex-1 rounded border border-border bg-card px-2 py-1 text-[11px]"
              >
                <option value="">{gt("Guest (Clean session)")}</option>
                {authProfiles.map((ap) => (
                  <option key={ap.id} value={ap.id}>
                    {ap.name} ({ap.origin})
                  </option>
                ))}
              </select>
              {setup.authProfileId ? (
                <button
                  type="button"
                  aria-label={gt("Delete auth profile")}
                  title={gt("Delete saved auth profile")}
                  onClick={() => {
                    const id = setup.authProfileId!;
                    props.onPatchSetup({ authProfileId: null });
                    props.onDeleteAuthProfile(id);
                  }}
                  className="rounded border border-border/70 p-1 text-muted-foreground hover:text-rose-400"
                >
                  <Trash2Icon className="size-3" />
                </button>
              ) : null}
              <Button size="xs" variant="outline" onClick={props.onBeginManualLogin}>
                {gt("Log in manually…")}
              </Button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="space-y-0.5">
                <span className="text-[10px] text-muted-foreground">{gt("Max steps")}</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={setup.stepLimit}
                  onChange={(e) =>
                    props.onPatchSetup({
                      stepLimit: Math.min(60, Math.max(1, Number(e.target.value) || 25)),
                    })
                  }
                  className="w-full rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-muted-foreground">{gt("Cost cap ($)")}</span>
                <input
                  type="number"
                  step="0.25"
                  min={0.1}
                  max={25}
                  value={setup.maxCostUsd}
                  onChange={(e) =>
                    props.onPatchSetup({
                      maxCostUsd: Math.min(25, Math.max(0.1, Number(e.target.value) || 2)),
                    })
                  }
                  className="w-full rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-muted-foreground">{gt("Spec filter")}</span>
                <input
                  type="text"
                  value={setup.specFilter}
                  onChange={(e) => props.onPatchSetup({ specFilter: e.target.value })}
                  placeholder="checkout.spec"
                  className="w-full rounded border border-border bg-card px-1.5 py-0.5 text-[11px]"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-3 pt-0.5">
              <label className="flex items-center gap-1.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={setup.continueOnError}
                  onChange={(e) => props.onPatchSetup({ continueOnError: e.target.checked })}
                />
                {gt("Continue on error")}
              </label>
              <label className="flex items-center gap-1.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={setup.deepLocate}
                  onChange={(e) => props.onPatchSetup({ deepLocate: e.target.checked })}
                />
                {gt("2-stage Deep Locate")}
              </label>
              <label className="flex items-center gap-1.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={setup.observationOnly}
                  onChange={(e) => props.onPatchSetup({ observationOnly: e.target.checked })}
                />
                {gt("Observation only")}
              </label>
            </div>
          </div>
        </div>
      ) : null}

      {/* Named Project Run Profiles drawer */}
      {openDrawer === "profiles" ? (
        <div className="space-y-2 border-t border-border/80 bg-background/95 p-3 text-xs">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder={gt("Save current setup as profile (e.g. Checkout Mobile Sweep)")}
              className="h-7 flex-1 rounded border border-border bg-card px-2 text-xs outline-none"
            />
            <Button
              size="xs"
              variant="outline"
              disabled={!profileName.trim()}
              onClick={() => {
                props.onSaveProfile(profileName.trim());
                setProfileName("");
              }}
            >
              {gt("Save profile")}
            </Button>
          </div>

          {profiles.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              {gt("No saved run profiles for this project yet.")}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {profiles.map((p) => (
                <div
                  key={p.name}
                  className="flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() => {
                      props.onReplaceSetup(p.setup);
                      setOpenDrawer(null);
                    }}
                    className="text-[11px] font-medium text-foreground hover:text-emerald-400"
                  >
                    {p.name}
                  </button>
                  <button
                    type="button"
                    aria-label={gt("Delete profile")}
                    onClick={() => props.onDeleteProfile(p.name)}
                    className="text-muted-foreground hover:text-rose-400"
                  >
                    <Trash2Icon className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </header>
  );
}

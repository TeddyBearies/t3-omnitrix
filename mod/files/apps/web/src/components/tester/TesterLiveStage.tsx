import type {
  ScopedThreadRef,
  TesterEvidenceResult,
  TesterRun,
  TesterStep,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  EyeIcon,
  EyeOffIcon,
  HandIcon,
  LayersIcon,
  PlayIcon,
  RadioIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ServerBrowserSurface, type ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export interface TesterLiveStageProps {
  readonly threadRef: ScopedThreadRef;
  readonly run: TesterRun | null;
  readonly selectedStep: TesterStep | null;
  readonly evidence: TesterEvidenceResult | null;
  readonly visible: boolean;
  readonly showOverlays: boolean;
  readonly manualLoginTabId: string | null;
  readonly onToggleOverlays: () => void;
  readonly onSelectStep: (seq: number) => void;
  readonly onJumpToLive: () => void;
  readonly onTakeControl: () => void;
  readonly onHandBack: (hint: string) => void;
  readonly onSelectPopupTab: (tabId: string) => void;
  readonly onPopupDetected?: (tabId: string) => void;
  readonly onSaveManualLogin: (name: string) => void;
}

/**
 * Stage-first live viewport & XSS-safe replay canvas:
 * - Live mode mounts T3's native `<ServerBrowserSurface />` directly (ack-paced WS stream,
 *   built-in `SessionControl`, `AgentCursorMark`, popup events).
 * - Percentage-scaled Midscene `Blackboard` SVG overlays render Teal Search Area +
 *   Orange Target Element boxes + semantic locator pill in logical coordinates.
 * - Replay mode scrubs safe JPEG/WebP Before/After frames + Playwright-style hover filmstrip.
 */
export function TesterLiveStage(props: TesterLiveStageProps) {
  const gt = useGT();
  const { run, selectedStep, evidence, showOverlays, manualLoginTabId } = props;
  const [frameSide, setFrameSide] = useState<"before" | "after">("after");
  const [hintText, setHintText] = useState("");
  const [authName, setAuthName] = useState("Admin");
  const [hoverStepSeq, setHoverStepSeq] = useState<number | null>(null);
  const browserHandleRef = useRef<ServerBrowserHandle | null>(null);
  const prevControllerRef = useRef<string | null>(null);

  const isLiveStreamActive = Boolean(
    manualLoginTabId ||
      (run &&
        (run.activeTabId || run.tabId) &&
        (run.phase === "running" || run.phase === "paused_human" || run.phase === "preflight")),
  );
  const viewingReplay = Boolean(selectedStep && !manualLoginTabId);
  const liveTabId = manualLoginTabId ?? run?.activeTabId ?? run?.tabId ?? null;

  const activeFrameBase64 = useMemo(() => {
    if (!evidence) return null;
    if (frameSide === "before") return evidence.beforeBase64 ?? evidence.afterBase64;
    return evidence.afterBase64 ?? evidence.beforeBase64;
  }, [evidence, frameSide]);

  // Overlay step: either explicitly selected replay step or latest step while live
  const overlayStep = selectedStep ?? run?.steps.at(-1) ?? null;
  const logicalSize = overlayStep?.logicalSize ?? { width: 1280, height: 800 };

  const filmstripSteps = useMemo(
    () => (run?.steps ?? []).filter((s) => s.hasAfterFrame || s.hasBeforeFrame || s.phase === "act" || s.phase === "assert"),
    [run?.steps],
  );

  useEffect(() => {
    setHoverStepSeq(null);
  }, [run?.id]);

  const toPct = (val: number, total: number) => `${Math.max(0, Math.min(100, (val / Math.max(1, total)) * 100))}%`;

  const captionStep =
    (hoverStepSeq !== null ? run?.steps.find((s) => s.seq === hoverStepSeq) : null) ??
    selectedStep ??
    run?.steps.at(-1) ??
    null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Stage Top Chrome: Target + Viewport + Popups + Live/Replay Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-card/50 px-2.5 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-foreground">
            {manualLoginTabId
              ? gt("Manual Login Capture")
              : run
                ? `${run.capabilities.targetLabel} · ${run.setup.surfaceKind} · ${logicalSize.width}×${logicalSize.height}`
                : gt("Ready to test")}
          </span>

          {/* Multi-tab popup strip */}
          {run && run.popupTabIds.length > 0 && run.tabId ? (
            <div className="flex items-center gap-1">
              {[run.tabId, ...run.popupTabIds].map((tid, idx) => (
                <button
                  key={tid}
                  type="button"
                  onClick={() => props.onSelectPopupTab(tid)}
                  className={cn(
                    "rounded px-1.5 py-0.5 text-[10px] font-medium",
                    (run.activeTabId ?? run.tabId) === tid
                      ? "bg-primary/20 text-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  {idx === 0 ? gt("Main tab") : `${gt("Popup")} ${idx}`}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Vision overlay toggle */}
          <button
            type="button"
            onClick={props.onToggleOverlays}
            aria-pressed={showOverlays}
            className="flex items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground"
            title={gt("Toggle visual grounding overlays")}
          >
            {showOverlays ? <EyeIcon className="size-3" /> : <EyeOffIcon className="size-3" />}
            <span>{gt("Markers")}</span>
          </button>

          {/* Before / After toggle in replay mode */}
          {viewingReplay && evidence?.beforeBase64 && evidence?.afterBase64 ? (
            <div className="flex overflow-hidden rounded border border-border/70">
              {(["before", "after"] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setFrameSide(side)}
                  className={cn(
                    "px-1.5 py-0.5 text-[10.5px]",
                    frameSide === side
                      ? "bg-secondary font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {side === "before" ? gt("Before") : gt("After")}
                </button>
              ))}
            </div>
          ) : null}

          {/* Jump to Live pill when inspecting past step during active stream */}
          {viewingReplay && isLiveStreamActive ? (
            <Button
              size="xs"
              variant="outline"
              onClick={props.onJumpToLive}
              className="h-6 gap-1 border-emerald-500/40 bg-emerald-500/10 px-2 text-[10.5px] text-emerald-400"
            >
              <RadioIcon className="size-3" />
              {gt("Jump to Live")}
            </Button>
          ) : isLiveStreamActive ? (
            <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              {gt("LIVE")}
            </span>
          ) : null}
        </div>
      </div>

      {/* Manual Login Banner */}
      {manualLoginTabId ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs">
          <span className="text-sky-200">
            {gt("Sign in directly on the live canvas below. Credentials stay in T3 and never go to an LLM.")}
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={authName}
              onChange={(e) => setAuthName(e.target.value)}
              placeholder={gt("Profile name")}
              className="h-7 w-32 rounded border border-border bg-background px-2 text-xs text-foreground"
            />
            <Button
              size="xs"
              variant="default"
              disabled={!authName.trim()}
              onClick={() => props.onSaveManualLogin(authName.trim())}
            >
              {gt("Save Session")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Takeover / Sensitive Capture Paused Banner */}
      {run?.takeover ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-amber-200">
            {run.takeover.capturePaused ? (
              <ShieldAlertIcon className="size-4 shrink-0 text-amber-400" />
            ) : (
              <HandIcon className="size-4 shrink-0 text-amber-400" />
            )}
            <div>
              <div className="font-semibold">
                {run.takeover.capturePaused
                  ? gt("Capture paused — sensitive input")
                  : gt("You have control")}
              </div>
              <div className="text-[11px] opacity-90">{run.takeover.message}</div>
            </div>
          </div>

          {run.takeover.reason !== "agent_approval" ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={hintText}
                onChange={(e) => setHintText(e.target.value)}
                placeholder={gt("Optional hint for agent…")}
                className="h-7 w-44 rounded border border-border bg-background px-2 text-[11px] text-foreground"
              />
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  browserHandleRef.current?.releaseControl();
                  props.onHandBack(hintText);
                  setHintText("");
                }}
                className="bg-emerald-600 text-white hover:bg-emerald-500"
              >
                <PlayIcon className="mr-1 size-3 fill-current" />
                {gt("Hand Back")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Main Canvas Area */}
      <div className="relative flex min-h-56 flex-1 items-center justify-center overflow-hidden bg-zinc-950/90 p-2">
        {!viewingReplay && isLiveStreamActive && liveTabId ? (
          <div
            className="relative flex h-full w-full items-center justify-center"
            style={{
              maxWidth: run?.setup.surfaceKind === "mobile-web" ? 420 : "100%",
            }}
          >
            <ServerBrowserSurface
              ref={browserHandleRef}
              environmentId={props.threadRef.environmentId}
              threadId={props.threadRef.threadId}
              tabId={liveTabId}
              visible={props.visible}
              followSize={false}
              controlPosition="bottom"
              onPopup={(popupTabId) => props.onPopupDetected?.(popupTabId)}
              onControl={(ctrl) => {
                const nextController = ctrl?.controller ?? null;
                const prevController = prevControllerRef.current;
                prevControllerRef.current = nextController;
                if (nextController === "you" && !run?.takeover && !manualLoginTabId) {
                  props.onTakeControl();
                } else if (
                  prevController === "you" &&
                  nextController !== "you" &&
                  run?.takeover &&
                  run.takeover.reason === "user_requested" &&
                  !manualLoginTabId
                ) {
                  props.onHandBack("");
                }
              }}
              className="h-full w-full rounded-md border border-border/70"
            />
            {showOverlays && overlayStep && (overlayStep.searchAreaRect || overlayStep.targetRect) ? (
              <VisionGroundOverlay
                step={overlayStep}
                logicalSize={logicalSize}
                toPct={toPct}
              />
            ) : null}
          </div>
        ) : viewingReplay && activeFrameBase64 ? (
          <div
            className="relative max-h-full max-w-full overflow-hidden rounded-md border border-border/70 bg-black"
            style={{ aspectRatio: `${logicalSize.width} / ${logicalSize.height}` }}
          >
            <img
              src={`data:${evidence?.mime ?? "image/jpeg"};base64,${activeFrameBase64}`}
              alt={selectedStep?.title ?? gt("Captured test step")}
              className="block h-full w-full object-contain"
            />
            {showOverlays && selectedStep ? (
              <VisionGroundOverlay
                step={selectedStep}
                logicalSize={logicalSize}
                toPct={toPct}
              />
            ) : null}
          </div>
        ) : run ? (
          <div className="flex max-w-md flex-col items-center gap-2 rounded-xl border border-border/70 bg-card/60 p-5 text-center">
            <LayersIcon className="size-6 text-muted-foreground" />
            <div className="text-xs font-semibold text-foreground">
              {selectedStep
                ? selectedStep.capturePausedReason
                  ? gt("Frame omitted — capture paused for sensitive input")
                  : `${gt("Step")} #${selectedStep.seq}: ${selectedStep.title}`
                : run.capabilities.mediaMode === "artifacts"
                  ? gt("Running in artifact mode — select any step or ticket to inspect evidence")
                  : gt("Waiting for first live frame…")}
            </div>
            {selectedStep?.actionSummary ? (
              <p className="text-[11px] text-muted-foreground">{selectedStep.actionSummary}</p>
            ) : null}
          </div>
        ) : (
          <div className="flex max-w-sm flex-col items-center gap-2 text-center">
            <div className="rounded-full border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-400">
              <PlayIcon className="size-5" />
            </div>
            <div className="text-sm font-semibold text-foreground">
              {gt("Watch Omnitrix test your app")}
            </div>
            <p className="text-xs text-muted-foreground">
              {gt(
                "Pick a suggested scenario or click Run. Watch the live app, take control anytime, and turn failures into verified fixes.",
              )}
            </p>
          </div>
        )}
      </div>

      {/* Midscene-inspired high-contrast caption bar + Take Control + Filmstrip Scrubber */}
      <div className="shrink-0 border-t border-border/80 bg-zinc-950 px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex min-w-0 items-center gap-2">
            {captionStep ? (
              <>
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-400">
                  {captionStep.phase}
                </span>
                <span className="truncate font-medium text-zinc-100">{captionStep.title}</span>
                {captionStep.semanticLocator?.playwrightLocator ? (
                  <span className="hidden truncate rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 lg:inline">
                    {captionStep.semanticLocator.playwrightLocator}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-zinc-500">{gt("No step selected")}</span>
            )}
          </div>

          {isLiveStreamActive && !manualLoginTabId && !run?.takeover ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                browserHandleRef.current?.takeControl();
                props.onTakeControl();
              }}
              className="h-6 shrink-0 gap-1 border-zinc-700 bg-zinc-900 px-2 text-[10.5px] text-zinc-100 hover:bg-zinc-800"
            >
              <HandIcon className="size-3 text-amber-400" />
              {gt("Take Control")}
            </Button>
          ) : null}
        </div>

        {/* Playwright-style hover filmstrip timeline */}
        {filmstripSteps.length > 0 ? (
          <div
            className="mt-1.5 flex items-center gap-1 overflow-x-auto pb-0.5"
            role="listbox"
            aria-label={gt("Step filmstrip timeline")}
          >
            {filmstripSteps.map((step) => {
              const selected = selectedStep?.seq === step.seq;
              return (
                <button
                  key={step.stepId}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setHoverStepSeq(step.seq)}
                  onMouseLeave={() => setHoverStepSeq(null)}
                  onClick={() => props.onSelectStep(step.seq)}
                  className={cn(
                    "flex h-5 min-w-7 shrink-0 items-center justify-center rounded border px-1.5 font-mono text-[10px] transition-colors",
                    selected
                      ? "border-emerald-400 bg-emerald-500/20 font-semibold text-emerald-200"
                      : step.status === "failed"
                        ? "border-rose-500/50 bg-rose-500/15 text-rose-300 hover:border-rose-400"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200",
                  )}
                  title={`#${step.seq} · ${step.title}`}
                >
                  {step.seq}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Percentage-scaled Midscene `Blackboard` overlay layer rendering:
 * - Teal (`#028391`) Search Area box (2-stage deep locate)
 * - Orange (`#fd5907`) Target element box + center click indicator
 */
function VisionGroundOverlay(props: {
  readonly step: TesterStep;
  readonly logicalSize: { readonly width: number; readonly height: number };
  readonly toPct: (v: number, total: number) => string;
}) {
  const { step, logicalSize, toPct } = props;
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true">
      {step.searchAreaRect ? (
        <div
          className="absolute rounded border-2 border-[#028391] bg-[#028391]/10"
          style={{
            left: toPct(step.searchAreaRect.left, logicalSize.width),
            top: toPct(step.searchAreaRect.top, logicalSize.height),
            width: toPct(step.searchAreaRect.width, logicalSize.width),
            height: toPct(step.searchAreaRect.height, logicalSize.height),
          }}
        >
          <span className="absolute -top-4 left-0 rounded bg-[#028391] px-1 text-[9px] font-semibold text-white">
            Search Area
          </span>
        </div>
      ) : null}

      {step.targetRect ? (
        <div
          className="absolute rounded border-2 border-[#fd5907] bg-[#fd5907]/15 shadow-sm"
          style={{
            left: toPct(step.targetRect.left, logicalSize.width),
            top: toPct(step.targetRect.top, logicalSize.height),
            width: toPct(step.targetRect.width, logicalSize.width),
            height: toPct(step.targetRect.height, logicalSize.height),
          }}
        >
          {step.hitBy ? (
            <span className="absolute -top-4 left-0 rounded bg-[#fd5907] px-1 font-mono text-[9px] font-semibold uppercase text-white">
              {step.hitBy}
            </span>
          ) : null}
        </div>
      ) : null}

      {step.logicalPoint ? (
        <span
          className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#fd5907] shadow"
          style={{
            left: toPct(step.logicalPoint.x, logicalSize.width),
            top: toPct(step.logicalPoint.y, logicalSize.height),
          }}
        />
      ) : null}
    </div>
  );
}

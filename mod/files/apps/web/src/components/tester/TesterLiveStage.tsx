import type {
  ScopedThreadRef,
  TesterEvidenceResult,
  TesterRun,
  TesterStep,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { ServerBrowserSurface, type ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import { Button } from "~/components/ui/button";
import { useTesterMemory } from "~/state/testerMemory";
import { DeviceStreamView } from "~/components/device/DeviceStreamView";
import { AgentPointer } from "./AgentPointer";
import { JuryriggDial } from "./Juryrigg";
import { Segments } from "./parts";
import { checkProgress, isRunActive, liveTabId } from "./testerRun.logic";

export interface TesterLiveStageProps {
  readonly threadRef: ScopedThreadRef;
  readonly browserRef: RefObject<ServerBrowserHandle | null>;
  readonly run: TesterRun;
  readonly selectedStep: TesterStep | null;
  readonly evidence: TesterEvidenceResult | null;
  readonly visible: boolean;
  readonly showOverlays: boolean;
  readonly onToggleOverlays: () => void;
  readonly onBackToLive: () => void;
  readonly wantsControl: boolean;
  readonly onControlAnswered: () => void;
  readonly onTakeControl: () => void;
  readonly onReleaseControl: () => void;
  readonly onSelectTab: (tabId: string) => void;
}

const DEFAULT_SIZE = { width: 1280, height: 800 } as const;

/**
 * The app being tested: live while the run has a browser tab, a saved picture when an earlier
 * step is open, and plain progress for testers that have nothing live to show.
 */
export function TesterLiveStage(props: TesterLiveStageProps) {
  const gt = useGT();
  const { browserRef, run, selectedStep, evidence, showOverlays } = props;
  const [side, setSide] = useState<"before" | "after">("after");
  const controllerRef = useRef<string | null>(null);

  const tabId = liveTabId(run);
  const live = tabId !== null;
  const shownStep = selectedStep ?? run.steps.at(-1) ?? null;
  // The bar above already names the check being run, so its opening step isn't repeated here.
  const pointing = run.phase === "running" || run.activity?.kind === "help";
  const activity = !selectedStep && pointing ? (run.activity ?? null) : null;
  const caption = activity?.label ?? shownStep?.title ?? run.phaseDetail;
  const captionIsNews =
    selectedStep !== null || activity !== null || caption !== checkProgress(run).current?.title;
  const { wantsControl } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks the connected browser for control when a shortcut was pressed.
  useEffect(() => {
    if (wantsControl) browserRef.current?.takeControl();
  }, [wantsControl, browserRef]);
  const size = shownStep?.logicalSize ?? DEFAULT_SIZE;
  const tabs = run.tabId ? [run.tabId, ...run.popupTabIds] : [];
  const picture =
    side === "before"
      ? (evidence?.beforeBase64 ?? evidence?.afterBase64)
      : (evidence?.afterBase64 ?? evidence?.beforeBase64);
  // Phones have no browser tab: T3's own device viewer shows them.
  const { surfaceKind, deviceId, deviceHostId } = run.setup;
  const phone =
    !selectedStep &&
    isRunActive(run) &&
    (surfaceKind === "ios" || surfaceKind === "android") &&
    deviceId &&
    deviceHostId
      ? { platform: surfaceKind, deviceId, hostId: deviceHostId }
      : null;
  const memory = useTesterMemory(scopedThreadKey(props.threadRef));
  const pictured =
    !selectedStep && isRunActive(run) && memory.picture?.runId === run.id
      ? memory.picture.data
      : null;
  const hasMarkers = Boolean(
    shownStep?.targetRect ?? shownStep?.searchAreaRect ?? shownStep?.logicalPoint,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-52 flex-1 items-center justify-center overflow-hidden bg-muted/40 p-2">
        {selectedStep && picture ? (
          <div
            className="relative max-h-full max-w-full overflow-hidden rounded-md border border-border"
            style={{ aspectRatio: `${size.width} / ${size.height}` }}
          >
            <img
              src={`data:${evidence?.mime ?? "image/jpeg"};base64,${picture}`}
              alt={selectedStep.title}
              className="block size-full object-contain"
            />
            {showOverlays ? <StepMarkers step={selectedStep} size={size} /> : null}
          </div>
        ) : !selectedStep && live ? (
          <div className="relative flex size-full items-center justify-center">
            <ServerBrowserSurface
              ref={browserRef}
              environmentId={props.threadRef.environmentId}
              threadId={props.threadRef.threadId}
              tabId={tabId}
              visible={props.visible}
              followSize={false}
              controlPosition="bottom"
              onPopup={props.onSelectTab}
              onControl={(control) => {
                const before = controllerRef.current;
                const now = control?.controller ?? null;
                controllerRef.current = now;
                // The browser may only have connected after the shortcut was pressed.
                if (props.wantsControl) {
                  if (now === "you") props.onControlAnswered();
                  else browserRef.current?.takeControl();
                }
                if (now === "you" && before !== "you") props.onTakeControl();
                else if (before === "you" && now !== "you") props.onReleaseControl();
              }}
              className="size-full rounded-md border border-border"
              overlay={
                <>
                  {showOverlays && shownStep?.status === "running" ? (
                    <StepMarkers step={shownStep} size={size} />
                  ) : null}
                  {activity ? <AgentPointer activity={activity} /> : null}
                </>
              }
            />
          </div>
        ) : phone ? (
          <div className="relative size-full">
            <DeviceStreamView
              environmentId={props.threadRef.environmentId}
              platform={phone.platform}
              deviceId={phone.deviceId}
              hostId={phone.hostId}
              visible={props.visible}
              viewId="tester"
            />
          </div>
        ) : pictured ? (
          <img
            // A desktop window arrives as PNG, a browser picture as JPEG.
            src={`data:image/${pictured.startsWith("iVBOR") ? "png" : "jpeg"};base64,${pictured}`}
            alt={gt("The app being tested")}
            className="max-h-full max-w-full rounded-md border border-border object-contain"
          />
        ) : (
          <RunProgress run={run} selectedStep={selectedStep} />
        )}
      </div>

      {/* Without a step or a live tab, the stage above already says all there is to say. */}
      {shownStep || live ? (
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-border border-t px-3 py-1.5">
          <p className="min-w-0 flex-1 truncate text-foreground text-sm">
            {captionIsNews ? caption : gt("Starting this check")}
          </p>
          {tabs.length > 1 ? (
            <Segments
              label={gt("Open tabs")}
              value={tabId ?? ""}
              onChange={props.onSelectTab}
              options={tabs.map((id, index) => ({
                value: id,
                label: index === 0 ? gt("Main tab") : gt("Tab {number}", { number: index + 1 }),
              }))}
            />
          ) : null}
          {selectedStep && evidence?.beforeBase64 && evidence.afterBase64 ? (
            <Segments
              label={gt("Picture")}
              value={side}
              onChange={setSide}
              options={[
                { value: "before", label: gt("Before") },
                { value: "after", label: gt("After") },
              ]}
            />
          ) : null}
          {hasMarkers && (live || (selectedStep && picture)) ? (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-pressed={showOverlays}
              aria-label={gt("Show where it looked and clicked")}
              onClick={props.onToggleOverlays}
            >
              {showOverlays ? <EyeIcon /> : <EyeOffIcon />}
            </Button>
          ) : null}
          {selectedStep && isRunActive(run) ? (
            <Button size="sm" variant="outline" onClick={props.onBackToLive}>
              {gt("Back to live")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RunProgress(props: { readonly run: TesterRun; readonly selectedStep: TesterStep | null }) {
  const gt = useGT();
  const { run, selectedStep } = props;
  const failed = run.steps.filter((step) => step.status === "failed").length;
  if (selectedStep) {
    return (
      <div className="max-w-sm space-y-1 text-center">
        <p className="font-medium text-foreground text-sm">
          {selectedStep.capturePausedReason
            ? gt("No picture: a password was visible")
            : gt("No picture for this step")}
        </p>
        <p className="text-muted-foreground text-sm">{selectedStep.actionSummary}</p>
      </div>
    );
  }
  return (
    <div className="max-w-sm space-y-2 text-center" role="status">
      {isRunActive(run) ? (
        <JuryriggDial
          state={run.phase === "paused_human" ? "attention" : "running"}
          className="mb-1 size-16"
        />
      ) : null}
      <p className="font-medium text-foreground text-sm">
        {run.knownStepTotal
          ? gt("{done} of {total} done", {
              done: run.completedStepCount,
              total: run.knownStepTotal,
            })
          : isRunActive(run)
            ? run.phaseDetail || gt("Waiting for the first picture…")
            : gt("Open a step to see its picture.")}
      </p>
      {run.capabilities.mediaMode !== "live" ? (
        <p className="text-muted-foreground text-sm">
          {failed > 0
            ? gt("{count} failed so far. {tester} has no live view.", {
                count: failed,
                tester: run.capabilities.providerLabel,
              })
            : run.setup.provider === "playwright" &&
                (run.setup.providerOptions.playwrightMode ?? run.setup.playwrightMode) !==
                  "watch-live"
              ? gt("To watch the test browser, choose One at a time under Tester.")
              : gt("{tester} has no live view, so progress shows here.", {
                  tester: run.capabilities.providerLabel,
                })}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Marks what a step looked at and clicked. An SVG with the app's own size lines up with a picture
 * that is scaled to fit, whatever the panel's shape.
 */
function StepMarkers(props: {
  readonly step: TesterStep;
  readonly size: { readonly width: number; readonly height: number };
}) {
  const { step, size } = props;
  const area = step.searchAreaRect;
  const target = step.targetRect;
  const point = step.logicalPoint;
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${size.width} ${size.height}`}
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 size-full"
    >
      {area ? (
        <rect
          x={area.left}
          y={area.top}
          width={area.width}
          height={area.height}
          rx={4}
          fill="none"
          className="stroke-info"
          strokeWidth={2}
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
      {target ? (
        <rect
          x={target.left}
          y={target.top}
          width={target.width}
          height={target.height}
          rx={4}
          className="fill-warning/15 stroke-warning"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
      {point ? (
        <circle
          cx={point.x}
          cy={point.y}
          r={size.width / 160}
          className="fill-warning stroke-white"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
    </svg>
  );
}

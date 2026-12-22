import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FlaskConicalIcon } from "lucide-react";
import { Toggle } from "~/components/ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { useTesterBadgeSummary } from "~/state/testerAtoms";

/**
 * Thread toolbar button for Omnitrix Tester.
 * Renders nothing when `appTester` is disabled in Omnitrix settings, and shows a
 * steady semantic status dot (amber running · coral bugs/needs input · emerald clean).
 */
export function TesterHeaderButton(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly open: boolean;
  readonly shortcutLabel?: string | null;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const config = useOmnitrixConfig();
  const summary = useTesterBadgeSummary(props.threadRef);

  if (!config.modules.appTester.enabled || !props.threadRef) {
    return null;
  }

  const dotClass = summary?.needsHumanInput || (summary?.openConfirmedCount ?? 0) > 0
    ? "bg-rose-500"
    : summary?.isRunning
      ? "bg-amber-500"
      : summary?.isClean
        ? "bg-emerald-500"
        : null;

  const tooltip = props.shortcutLabel
    ? gt("Toggle App Tester ({shortcut})", { shortcut: props.shortcutLabel })
    : gt("Toggle App Tester");

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="relative flex shrink-0" />}>
        <Toggle
          className="relative shrink-0 [-webkit-app-region:no-drag]"
          pressed={props.open}
          onPressedChange={props.onToggle}
          aria-label={gt("Toggle App Tester")}
          variant="ghost"
          size="sm"
        >
          <FlaskConicalIcon className="size-4" />
          {dotClass ? (
            <span
              className={cn(
                "pointer-events-none absolute right-1 top-1 size-1.5 rounded-full",
                dotClass,
              )}
              aria-hidden="true"
            />
          ) : null}
        </Toggle>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <div className="flex items-center gap-1.5">
          <span>{tooltip}</span>
          {summary && summary.openConfirmedCount > 0 ? (
            <span className="rounded bg-rose-500/20 px-1 font-mono text-[10px] text-rose-300">
              {summary.openConfirmedCount}
            </span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Toggle } from "~/components/ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { useTesterBadgeSummary } from "~/state/testerAtoms";
import { JuryriggIcon } from "./Juryrigg";

/**
 * Thread toolbar button for Juryrigg, the app tester.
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

  const bugs = summary?.openConfirmedCount ?? 0;
  // The dot's colour and its words come from one place, so the colour is never the only cue.
  const status = summary?.needsHumanInput
    ? { dot: "bg-destructive", text: gt("Needs you") }
    : bugs > 0
      ? {
          dot: "bg-destructive",
          text: gt("{count, plural, one {# bug} other {# bugs}} to review", { count: bugs }),
        }
      : summary?.isRunning
        ? { dot: "bg-warning", text: gt("Testing your app") }
        : summary?.isClean
          ? { dot: "bg-success", text: gt("Last test passed") }
          : null;

  const tooltip = props.shortcutLabel
    ? gt("Toggle Juryrigg Tester ({shortcut})", { shortcut: props.shortcutLabel })
    : gt("Toggle Juryrigg Tester");

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="relative flex shrink-0" />}>
        <Toggle
          className="relative shrink-0 [-webkit-app-region:no-drag]"
          pressed={props.open}
          onPressedChange={props.onToggle}
          aria-label={
            status
              ? gt("Toggle Juryrigg Tester. {status}", { status: status.text })
              : gt("Toggle Juryrigg Tester")
          }
          variant="ghost"
          size="sm"
        >
          <JuryriggIcon className="size-4" />
          {status ? (
            <span
              className={cn(
                "pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full",
                status.dot,
              )}
              aria-hidden="true"
            />
          ) : null}
        </Toggle>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <p>{tooltip}</p>
        {status ? <p className="text-muted-foreground">{status.text}</p> : null}
      </TooltipPopup>
    </Tooltip>
  );
}

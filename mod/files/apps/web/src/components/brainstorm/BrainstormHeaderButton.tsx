import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BrainCircuitIcon } from "lucide-react";

import { Toggle } from "~/components/ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useOmnitrixConfig } from "~/omnitrixConfig";

import { toggleBrainstormForThread, useBrainstormPopupStore } from "./brainstormPopupStore";

/**
 * The Brainstorm button among the chat's top-right controls. Opens the board for the chat on
 * screen. Renders nothing while Brainstorm is turned off.
 */
export function BrainstormHeaderButton(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly shortcutLabel?: string | null;
}) {
  const gt = useGT();
  const enabled = useOmnitrixConfig().modules.brainstorm.enabled;
  const open = useBrainstormPopupStore((state) => state.target !== null);
  const { threadRef } = props;

  if (!enabled || !threadRef) return null;

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="flex shrink-0" />}>
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={open}
          onPressedChange={() => toggleBrainstormForThread(threadRef)}
          aria-label={gt("Toggle Brainstorm")}
          variant="ghost"
          size="sm"
        >
          <BrainCircuitIcon className="size-4" />
        </Toggle>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        {props.shortcutLabel
          ? gt("Brainstorm ({shortcut})", { shortcut: props.shortcutLabel })
          : gt("Brainstorm")}
      </TooltipPopup>
    </Tooltip>
  );
}

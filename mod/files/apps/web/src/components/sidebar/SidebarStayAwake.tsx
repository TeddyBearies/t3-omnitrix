import { useGT } from "gt-react";
import { CoffeeIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { StayAwakeControls, useStayAwake } from "../stayAwake/StayAwakeControls";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

function SidebarStayAwakeButton() {
  const gt = useGT();
  const { status, act, busy } = useStayAwake();
  if (status === null || status.platform === null) return null;
  return (
    <SidebarMenuItem className="shrink-0">
      <Popover>
        <PopoverTrigger
          render={
            <SidebarMenuButton
              aria-label={status.awake ? gt("Stay Awake: on") : gt("Stay Awake")}
              size="icon"
              className="relative"
            >
              <CoffeeIcon className={cn(status.awake && "text-success!")} />
              {status.paused !== null ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2 ring-sidebar"
                />
              ) : null}
            </SidebarMenuButton>
          }
        />
        <PopoverPopup side="top" align="start" sideOffset={6}>
          <div className="w-64">
            <StayAwakeControls status={status} act={act} busy={busy} />
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

/** The quick control in the sidebar, shown while the feature is on. */
export function SidebarStayAwake() {
  const enabled = useOmnitrixConfig().modules.stayAwake.enabled;
  return enabled ? <SidebarStayAwakeButton /> : null;
}

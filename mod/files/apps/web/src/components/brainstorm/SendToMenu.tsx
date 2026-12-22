import type { ThreadId } from "@t3tools/contracts";
import type { ReactElement, ReactNode } from "react";

import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";

/** Another board things can go to: the project's (null) or a chat's. */
export interface SendTarget {
  readonly threadId: ThreadId | null;
  readonly title: string;
}

export function SendToMenu({
  targets,
  copyLabel,
  moveLabel,
  onSend,
  trigger,
  children,
}: {
  readonly targets: ReadonlyArray<SendTarget>;
  readonly copyLabel: string;
  /** Left out when nothing can be moved, only copied. */
  readonly moveLabel: string | undefined;
  readonly onSend: (target: SendTarget, keep: boolean) => void;
  readonly trigger: ReactElement;
  readonly children: ReactNode;
}) {
  return (
    <Menu>
      <MenuTrigger render={trigger}>{children}</MenuTrigger>
      <MenuPopup align="start" className="max-h-96 max-w-80">
        {targets.map((target, index) => (
          <MenuGroup key={target.threadId ?? "project"}>
            {index > 0 ? <MenuSeparator /> : null}
            <MenuGroupLabel>
              <span className="block truncate">{target.title}</span>
            </MenuGroupLabel>
            <MenuItem onClick={() => onSend(target, true)}>{copyLabel}</MenuItem>
            {moveLabel === undefined ? null : (
              <MenuItem onClick={() => onSend(target, false)}>{moveLabel}</MenuItem>
            )}
          </MenuGroup>
        ))}
      </MenuPopup>
    </Menu>
  );
}

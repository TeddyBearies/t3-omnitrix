import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { briefIsEmpty } from "@t3tools/shared/brainstormBoard";
import { useGT } from "gt-react";
import { BrainCircuitIcon, XIcon } from "lucide-react";

import { useBrainstormStore } from "~/brainstormStore";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useOmnitrixConfig } from "~/omnitrixConfig";

import { useBrainstormData } from "./useBrainstormData";
import { useBrainstormScope } from "./useBrainstormScope";

interface ChipProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadRef: ScopedThreadRef;
}

/** Above the composer: shows that the next message carries a canvas, and lets it be dropped. */
export function BrainstormComposerChip(props: ChipProps) {
  const enabled = useOmnitrixConfig().modules.brainstorm.enabled;
  return enabled ? <ConnectedCanvasChip {...props} /> : null;
}

function ConnectedCanvasChip({ environmentId, projectId, threadRef }: ChipProps) {
  const gt = useGT();
  const scope = useBrainstormScope({ environmentId, projectId, threadRef });
  const boards = useBrainstormStore((state) => state.boardsByProjectKey);
  const data = useBrainstormData(environmentId, projectId);
  const own = scope.chatKey ? boards[scope.chatKey] : undefined;
  const work =
    scope.chatKey !== null && scope.threadId !== null ? data.workOf(scope.threadId) : null;
  const ownBrief = work !== null && !briefIsEmpty(work.brief);
  const hasOwn = ownBrief || (own?.boards.length ?? 0) > 0;
  const hasProject =
    data.design.magicpath !== null ||
    !briefIsEmpty(data.design.brief) ||
    (boards[scope.projectKey]?.boards.length ?? 0) > 0;
  // Mirrors what the server adds to the turn.
  const connected =
    scope.isProjectThread ||
    (scope.attached && (hasOwn || hasProject)) ||
    (ownBrief && own?.attached !== false);
  if (!connected) return null;
  const label = hasOwn ? gt("Brainstorm: this chat") : gt("Brainstorm: project board");

  return (
    <div className="mx-auto mb-1 flex w-full max-w-3xl px-1">
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border/70 bg-card px-2 py-0.5 text-2xs text-muted-foreground">
        <BrainCircuitIcon aria-hidden className="size-3 text-warning" />
        {label}
        {scope.chatKey ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="ml-0.5 rounded-full hover:text-foreground"
                  aria-label={gt("Disconnect Brainstorm from this chat")}
                  onClick={() =>
                    useBrainstormStore.getState().setAttached(scope.chatKey!, false, scope.title)
                  }
                />
              }
            >
              <XIcon className="size-3" />
            </TooltipTrigger>
            <TooltipPopup>{gt("Stop telling the AI about this board")}</TooltipPopup>
          </Tooltip>
        ) : null}
      </span>
    </div>
  );
}

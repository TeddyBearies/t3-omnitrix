import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { ZapIcon } from "lucide-react";

import { Button } from "~/components/ui/button";

import { openBrainstorm } from "./brainstormPopupStore";

/** Brainstorm used to open here. It is a pop-up board now; this only leads to it. */
export function BrainstormSurface({
  threadRef,
  environmentId,
  projectId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center">
      <ZapIcon aria-hidden className="size-6 text-warning" />
      <p className="max-w-56 text-xs text-muted-foreground">
        <T>Brainstorm is a pop-up board now, with everything in one place.</T>
      </p>
      <Button
        size="sm"
        onClick={() => openBrainstorm({ environmentId, projectId, threadId: threadRef.threadId })}
      >
        <T>Open the board</T>
      </Button>
    </div>
  );
}

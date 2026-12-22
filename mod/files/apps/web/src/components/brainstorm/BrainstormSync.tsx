import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { useBrainstormStore, type BrainstormProjectTarget } from "~/brainstormStore";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";
import { createCanvasSync } from "./brainstormScopes";

/**
 * Keeps each watched project's canvases in step with its server. Mounted at the app root,
 * beside the board webviews, so a board keeps saving after its panel closes.
 */
export function BrainstormSync() {
  const enabled = useOmnitrixConfig().modules.brainstorm.enabled;
  const watched = useBrainstormStore((state) => state.watchedProjects);
  if (!enabled) return null;
  return Object.entries(watched).map(([projectKey, target]) => (
    <ProjectCanvasSync key={projectKey} projectKey={projectKey} target={target} />
  ));
}

function ProjectCanvasSync({
  projectKey,
  target,
}: {
  readonly projectKey: string;
  readonly target: BrainstormProjectTarget;
}) {
  const { environmentId, projectId } = target;
  const snapshot = useEnvironmentQuery(
    serverEnvironment.brainstormCanvases({ environmentId, input: { projectId } }),
  ).data;
  const save = useAtomCommand(serverEnvironment.brainstormSaveCanvas, { reportFailure: false });
  const sync = useRef<ReturnType<typeof createCanvasSync> | null>(null);
  const latest = useRef(snapshot);
  const gt = useGT();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns one sync session, with its timers, for this project
  useEffect(() => {
    let reported = false;
    const session = createCanvasSync({
      projectKey,
      read: () => useBrainstormStore.getState(),
      apply: (canvases, projectThreadId) =>
        useBrainstormStore.getState().applySavedCanvases(projectKey, canvases, projectThreadId),
      save: async (threadId, canvas) => {
        const result = await save({ environmentId, input: { projectId, threadId, canvas } });
        if (result._tag === "Success") return true;
        if (!reported) {
          reported = true;
          const failure = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: gt("Could not save the Brainstorm canvas"),
            description: failure instanceof Error ? failure.message : undefined,
          });
        }
        return false;
      },
    });
    const unsubscribe = useBrainstormStore.subscribe((state, previous) => {
      if (state.boardsByProjectKey !== previous.boardsByProjectKey) session.localChanged();
    });
    sync.current = session;
    // A replaced session starts from the snapshot already in hand.
    if (latest.current) session.receive(latest.current);
    return () => {
      unsubscribe();
      session.close();
      sync.current = null;
    };
  }, [environmentId, gt, projectId, projectKey, save]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies each canvas snapshot the server streams
  useEffect(() => {
    latest.current = snapshot;
    if (snapshot) sync.current?.receive(snapshot);
  }, [snapshot]);

  return null;
}

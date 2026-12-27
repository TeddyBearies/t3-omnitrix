import type { BrainstormDesign, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { EMPTY_BRIEF } from "@t3tools/shared/brainstormBoard";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";

const EMPTY_DESIGN: BrainstormDesign = {
  magicpath: null,
  quota: null,
  brief: EMPTY_BRIEF,
  canvases: [],
};

/** A project's briefs and MagicPath connection, live from its server. */
export function useBrainstormData(environmentId: EnvironmentId, projectId: ProjectId) {
  const query = useEnvironmentQuery(
    serverEnvironment.brainstormCanvases({ environmentId, input: { projectId } }),
  );
  const design = query.data?.design ?? EMPTY_DESIGN;
  const workOf = (threadId: ThreadId) =>
    design.canvases.find((work) => work.chats.includes(threadId)) ?? null;

  return {
    loaded: query.data !== null,
    error: query.error,
    projectThreadId: query.data?.projectThreadId ?? null,
    design,
    workOf,
  };
}

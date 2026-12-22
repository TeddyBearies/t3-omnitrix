import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { readLocalApi } from "../../localApi";
import { filesystemEnvironment } from "../../state/filesystem";
import { projectEnvironment } from "../../state/projects";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { checkoutFolderState } from "./checkoutFolderStatus.logic";

/**
 * Says so when a checkout's folder is gone and, on this computer, lets the user
 * point the project at the folder's new location. Chats and settings stay put.
 */
export function CheckoutFolderStatus(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  workspaceRoot: string;
  canPick: boolean;
}) {
  const gt = useGT();
  const metadataAtom = filesystemEnvironment.getMetadata({
    environmentId: props.environmentId,
    input: { paths: [props.workspaceRoot] },
  });
  const metadata = useAtomValue(metadataAtom);
  const refreshMetadata = useAtomRefresh(metadataAtom);
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "project folder relink",
  });
  const [pickingFolder, setPickingFolder] = useState(false);
  const state = checkoutFolderState(
    AsyncResult.isSuccess(metadata)
      ? { status: "done", entry: metadata.value.entries[0] }
      : AsyncResult.isFailure(metadata)
        ? { status: "failed" }
        : { status: "pending" },
  );

  if (state !== "missing") return null;

  const locateFolder = async () => {
    const api = readLocalApi();
    if (!api) return;
    setPickingFolder(true);
    try {
      const picked = await api.dialogs.pickFolder();
      if (!picked) return;
      const result = await updateProject({
        environmentId: props.environmentId,
        input: { projectId: props.projectId, workspaceRoot: picked },
      });
      if (result._tag === "Success") refreshMetadata();
    } finally {
      setPickingFolder(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-destructive-foreground">
      <span>{gt("Folder not found. It may have moved or been deleted.")}</span>
      {props.canPick ? (
        <Button size="xs" variant="outline" disabled={pickingFolder} onClick={locateFolder}>
          {gt("Locate folder…")}
        </Button>
      ) : null}
      <Button size="xs" variant="ghost" onClick={refreshMetadata}>
        {gt("Check again")}
      </Button>
    </div>
  );
}

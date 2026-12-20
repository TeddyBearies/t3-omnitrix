import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { providerImportDialogAtom } from "../../state/providerImport";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ProviderImportFlow } from "./ProviderImportFlow";

function ProviderImportDialog({
  open,
  environmentId,
  instanceIds,
  title,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly instanceIds?: ReadonlyArray<ProviderInstanceId>;
  readonly title?: string;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  // Settings can point at another device's environment, where "this computer" would be wrong.
  const isPrimaryLocal = usePrimaryEnvironmentId() === environmentId;
  const handleNewThread = useNewThreadHandler();
  const handleOpenProject = (projectId: ProjectId) => {
    void handleNewThread(scopeProjectRef(environmentId, projectId));
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title ?? gt("Import from coding agents")}</DialogTitle>
          <DialogDescription>
            {isPrimaryLocal ? (
              <T>
                Bring projects, chats, and skills from the coding agents on this computer into T3.
              </T>
            ) : (
              <T>
                Bring projects, chats, and skills from the coding agents on that device into T3.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {open ? (
            <ProviderImportFlow
              environmentId={environmentId}
              surface="settings"
              {...(instanceIds === undefined ? {} : { initialInstanceIds: instanceIds })}
              onContinueInBackground={() => onOpenChange(false)}
              onOpenProject={handleOpenProject}
            />
          ) : null}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** Global host mounted in __root.tsx so Command Palette and other surfaces can open the import dialog. */
export function ProviderImportDialogHost() {
  const request = useAtomValue(providerImportDialogAtom);
  const setRequest = useAtomSet(providerImportDialogAtom);
  if (request === null) return null;
  return (
    <ProviderImportDialog
      open
      environmentId={request.environmentId}
      {...(request.instanceIds === undefined ? {} : { instanceIds: request.instanceIds })}
      {...(request.title === undefined ? {} : { title: request.title })}
      onOpenChange={(open) => {
        if (!open) setRequest(null);
      }}
    />
  );
}

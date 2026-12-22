import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { hasUnifiedProviderImportCapability } from "@t3tools/client-runtime/provider-import";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { DownloadIcon } from "lucide-react";

import { providerImportDialogAtom } from "../../state/providerImport";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";

/** The sidebar's way into Import while there are no projects yet. */
export function SidebarImportChatsButton({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openImportDialog = useAtomSet(providerImportDialogAtom);
  if (!hasUnifiedProviderImportCapability(serverConfig) || !canOperate) return null;
  return (
    <button
      type="button"
      onClick={() => openImportDialog({ environmentId })}
      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
    >
      <DownloadIcon className="-mx-0.5 size-3" />
      <T>Import chats</T>
    </button>
  );
}

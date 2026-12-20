import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { DownloadIcon } from "lucide-react";

import { providerImportDialogAtom } from "../../state/providerImport";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";

/**
 * A quiet line that opens the shared import dialog. Surfaces that already talk about coding agents
 * (Open Design's agent list, for one) use it to point at import without owning any of it. Renders
 * nothing when the server cannot import or the user cannot start one.
 */
export function ImportChatsPrompt({
  environmentId,
  message,
}: {
  readonly environmentId: EnvironmentId;
  /** Already translated by the caller, since the wording depends on the surface. */
  readonly message: string;
}) {
  const gt = useGT();
  const openImportDialog = useAtomSet(providerImportDialogAtom);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const supportsProviderImport = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.providerImport === true,
  );
  if (!supportsProviderImport || !canOperate) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 px-3 py-2">
      <p className="text-xs text-muted-foreground">{message}</p>
      <Button size="xs" variant="outline" onClick={() => openImportDialog({ environmentId })}>
        <DownloadIcon className="size-3.5" aria-hidden />
        {gt("Import chats")}
      </Button>
    </div>
  );
}

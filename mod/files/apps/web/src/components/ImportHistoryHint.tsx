import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { hasUnifiedProviderImportCapability } from "@t3tools/client-runtime/provider-import";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";

import { providerImportDialogAtom, providerImportEnvironment } from "../state/providerImport";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useThreadShells } from "../state/entities";
import { Button } from "./ui/button";
import { summarizeImportHistory } from "./importHistoryHint.logic";

/**
 * A quiet line for someone with no chats yet whose coding agents already have
 * history. It reads the same scan as the Import dialog and never starts one.
 */
export function ImportHistoryHint({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const threads = useThreadShells();
  if (!hasUnifiedProviderImportCapability(serverConfig) || !canOperate || threads.length > 0) {
    return null;
  }
  return <ImportHistoryHintLine environmentId={environmentId} />;
}

function ImportHistoryHintLine({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const openImportDialog = useAtomSet(providerImportDialogAtom);
  const scan = useAtomValue(
    providerImportEnvironment.scan({
      environmentId,
      input: { includeDetectedDisabled: true, includeLiveProbe: false, windowDays: 30 },
    }),
  );
  const hint = AsyncResult.isSuccess(scan) ? summarizeImportHistory(scan.value.sources) : null;
  if (hint === null) return null;
  return (
    <div className="mt-6 flex flex-col items-center gap-2 text-sm text-muted-foreground">
      <p>
        {gt("Found {count} chats from {agents}.", {
          count: hint.chatCount,
          agents: hint.agentNames.join(", "),
        })}
      </p>
      <Button size="sm" variant="outline" onClick={() => openImportDialog({ environmentId })}>
        {gt("Import chats…")}
      </Button>
    </div>
  );
}

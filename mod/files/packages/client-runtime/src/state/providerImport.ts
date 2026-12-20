import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";

export function createProviderImportEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const commandScheduler = createAtomCommandScheduler();
  return {
    scan: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:provider-import:scan",
      tag: WS_METHODS.providerImportScan,
      staleTimeMs: 30_000,
      idleTtlMs: 5 * 60_000,
    }),
    /** One-shot scan for post-add provider checks where no view keeps the query mounted. */
    scanOnce: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:provider-import:scan-once",
      tag: WS_METHODS.providerImportScan,
    }),
    listProjectChats: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:provider-import:list-project-chats",
      tag: WS_METHODS.providerImportListProjectChats,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:provider-import:start",
      tag: WS_METHODS.providerImportStart,
      scheduler: commandScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId }) => environmentId,
      },
    }),
    cancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:provider-import:cancel",
      tag: WS_METHODS.providerImportCancel,
      scheduler: commandScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId }) => environmentId,
      },
    }),
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:provider-import:undo",
      tag: WS_METHODS.providerImportUndo,
      scheduler: commandScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId }) => environmentId,
      },
    }),
    jobs: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:provider-import:jobs",
      tag: WS_METHODS.subscribeProviderImports,
    }),
  };
}

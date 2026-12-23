import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, TesterNotice, TesterNotices } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { useOmnitrixConfig } from "../omnitrixConfig";
import { previewEnvironment } from "./preview";

const NONE: ReadonlyArray<TesterNotice> = [];
const NO_STREAM = Atom.make(AsyncResult.initial<TesterNotices, never>());

/** Every thread's test in this environment: asking, running, waiting on you, or just done. */
export function useTesterNotices(environmentId: EnvironmentId | null): ReadonlyArray<TesterNotice> {
  const enabled = useOmnitrixConfig().modules.appTester.enabled;
  const result = useAtomValue(
    enabled && environmentId
      ? previewEnvironment.testerNotices({ environmentId, input: {} })
      : NO_STREAM,
  );
  return AsyncResult.isSuccess(result) ? result.value.notices : NONE;
}

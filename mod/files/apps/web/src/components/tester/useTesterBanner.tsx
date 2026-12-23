import type { ScopedThreadRef, TesterNotice } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useRightPanelStore } from "../../rightPanelStore";
import { previewEnvironment } from "../../state/preview";
import { useTesterNotices } from "../../state/testerNotices";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { JuryriggIcon } from "./Juryrigg";

/**
 * What the thread says about its test without the panel open: the yes or no an agent's test needs,
 * that one is running, or that it is waiting for you.
 */
export function useTesterBanner(
  threadRef: ScopedThreadRef | null | undefined,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const notices = useTesterNotices(threadRef?.environmentId ?? null);
  const answer = useAtomCommand(previewEnvironment.testerCommand);
  const notice = notices.find((candidate) => candidate.threadId === threadRef?.threadId);
  if (!threadRef || !notice || notice.kind === "done") return null;
  // A test you started yourself is on screen in its panel already.
  if (notice.kind === "running" && !notice.startedByAgent) return null;

  const open = () => useRightPanelStore.getState().open(threadRef, "tester");
  const reply = (requestId: string, allow: boolean) =>
    void answer({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        action: { _tag: "answerAgent", requestId, allow },
      },
    });
  const cost = (billing: TesterNotice["billing"]) =>
    billing === "paid"
      ? gt("This costs money on your API account.")
      : billing === "unknown"
        ? gt("This may cost money on your account.")
        : billing === "plan"
          ? gt("Uses your plan's limits.")
          : "";
  const icon = <JuryriggIcon aria-hidden />;

  if (notice.kind === "ask") {
    const requestId = notice.requestId;
    if (!requestId) return null;
    return {
      id: `tester-ask:${requestId}`,
      variant: "warning",
      icon,
      title: gt("Your agent wants to run a test. {cost}", { cost: cost(notice.billing) }),
      description: notice.detail,
      actions: (
        <>
          <Button size="xs" variant="ghost" onClick={() => reply(requestId, false)}>
            {gt("Don't run")}
          </Button>
          <Button size="xs" onClick={() => reply(requestId, true)}>
            {gt("Run")}
          </Button>
        </>
      ),
    };
  }

  const waiting = notice.kind === "needs-you";
  return {
    id: `tester-${notice.kind}`,
    variant: waiting ? "warning" : "info",
    icon,
    title: waiting
      ? gt("Juryrigg needs you")
      : notice.checksTotal
        ? gt("Juryrigg is testing, {done} of {total} checks done", {
            done: notice.checksDone,
            total: notice.checksTotal,
          })
        : gt("Juryrigg is testing"),
    description: waiting
      ? notice.detail
      : gt("Started by your agent. {cost}", { cost: cost(notice.billing) }),
    actions: (
      <Button size="xs" variant="ghost" onClick={open}>
        {waiting ? gt("Open") : gt("Watch")}
      </Button>
    ),
  };
}

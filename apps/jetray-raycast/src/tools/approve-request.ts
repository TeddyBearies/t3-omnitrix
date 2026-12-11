import { createJetrayClient } from "../lib/client";

type Input = {
  /** Thread ID containing the pending approval request. */
  threadId: string;
  /** Pending runtime request ID. */
  requestId: string;
  /** Decision: accept, acceptForSession, or decline. */
  decision: "accept" | "acceptForSession" | "decline";
};

export default async function approveRequestTool(input: Input) {
  const client = createJetrayClient();
  await client.respondToApproval({
    threadId: input.threadId,
    requestId: input.requestId,
    decision: input.decision,
  });
  return {
    ok: true,
    threadId: input.threadId,
    requestId: input.requestId,
    decision: input.decision,
  };
}

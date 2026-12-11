import { createJetrayClient } from "../lib/client";

type Input = {
  /** Thread ID whose active run should be stopped. */
  threadId: string;
};

export default async function stopThreadTool(input: Input) {
  const client = createJetrayClient();
  await client.stopThread(input.threadId);
  return { ok: true, threadId: input.threadId };
}

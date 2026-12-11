import { createJetrayClient } from "../lib/client";

type Input = {
  /** Thread ID to summarize. */
  threadId: string;
};

export default async function getThreadSummaryTool(input: Input) {
  const client = createJetrayClient();
  const proj = await client.getThreadProjection(input.threadId);
  const messages = (proj.turnItems ?? [])
    .filter((i) => i.type === "user_message" || i.type === "assistant_message")
    .slice(-6)
    .map((i) => ({
      role: i.type === "user_message" ? "user" : "assistant",
      text: (i.text ?? "").slice(0, 500),
    }));
  return {
    threadId: proj.thread.id,
    title: proj.thread.title,
    status: proj.thread.status ?? proj.thread.latestTurn?.state ?? "idle",
    branch: proj.thread.branch,
    pendingRequests: proj.pendingRequests ?? [],
    recentMessages: messages,
  };
}

import { readShotBytes, toCapturedShot } from "../lib/capture";
import { createJetrayClient } from "../lib/client";

type Input = {
  /** The target T3 Code thread ID. */
  threadId: string;
  /** The follow-up message text to send. */
  message: string;
  /** Optional absolute file paths to attach to the reply. */
  attachmentPaths?: string[];
};

export default async function replyToThreadTool(input: Input) {
  const client = createJetrayClient();
  const files = (input.attachmentPaths ?? [])
    .map((p) => toCapturedShot(p, false))
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map(readShotBytes);

  if (files.length > 0) {
    await client.replyToThreadWithFiles({ threadId: input.threadId, text: input.message }, files);
  } else {
    await client.replyToThread({ threadId: input.threadId, text: input.message });
  }
  return {
    ok: true,
    threadId: input.threadId,
    attachedCount: files.length,
    deepLink: `t3omnitrix://thread/${encodeURIComponent(input.threadId)}`,
  };
}

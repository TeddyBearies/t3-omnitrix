import { Action, ActionPanel, Form, Icon, open, showToast, Toast } from "@raycast/api";
import { useState } from "react";
import { readShotBytes, toCapturedShot } from "./lib/capture";
import { createJetrayClient } from "./lib/client";
import { useThreads } from "./lib/useT3Data";

export default function ReplyThreadCommand() {
  const { loading, waiting, running, projects } = useThreads();
  const threads = [...waiting, ...running];
  const [threadId, setThreadId] = useState("");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  const projectName = (id: string) => projects.find((p) => p.id === id)?.title ?? "Workspace";

  async function handleSubmit() {
    const targetId = threadId || threads[0]?.id;
    if (!targetId || (!message.trim() && files.length === 0)) {
      await showToast({ style: Toast.Style.Failure, title: "Pick a thread and enter a message" });
      return;
    }
    setSending(true);
    const toast = await showToast({ style: Toast.Style.Animated, title: "Sending reply..." });
    try {
      const client = createJetrayClient();
      const shots = files
        .map((fp) => toCapturedShot(fp, false))
        .filter((s): s is NonNullable<typeof s> => s !== null);
      if (shots.length > 0) {
        await client.replyToThreadWithFiles(
          { threadId: targetId, text: message.trim() || "Attached files." },
          shots.map(readShotBytes),
        );
      } else {
        await client.replyToThread({ threadId: targetId, text: message.trim() });
      }
      toast.style = Toast.Style.Success;
      toast.title = "Reply sent";
      await open(`t3omnitrix://thread/${encodeURIComponent(targetId)}`);
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Reply failed";
      toast.message = err instanceof Error ? err.message : String(err);
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      isLoading={loading || sending}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Send Reply" icon={Icon.ArrowRightCircle} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Dropdown
        id="thread"
        title="Thread"
        value={threadId || threads[0]?.id || ""}
        onChange={setThreadId}
      >
        {threads.map((t) => (
          <Form.Dropdown.Item
            key={t.id}
            value={t.id}
            title={`${(t.pendingRequestCount ?? 0) > 0 ? "🟡 " : ""}${t.title} (${projectName(t.projectId)})`}
          />
        ))}
      </Form.Dropdown>
      <Form.TextArea
        id="message"
        title="Reply"
        value={message}
        onChange={setMessage}
        placeholder="Type your follow-up..."
        autoFocus
      />
      <Form.FilePicker
        id="files"
        title="Attachments"
        value={files}
        onChange={setFiles}
        allowMultipleSelection
      />
    </Form>
  );
}

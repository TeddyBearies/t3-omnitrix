import {
  Action,
  ActionPanel,
  Color,
  Form,
  Icon,
  List,
  open,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { type Thread, type ThreadProjection } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "./lib/client";
import { toErrorView } from "./lib/errors";
import { useThreads } from "./lib/useT3Data";

function InlineReplyForm({ thread, onReplied }: { readonly thread: Thread; readonly onReplied: () => void }) {
  const { pop } = useNavigation();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  async function handleSubmit() {
    if (!text.trim()) return;
    setSending(true);
    const toast = await showToast({ style: Toast.Style.Animated, title: "Sending reply..." });
    try {
      const client = createJetrayClient();
      await client.replyToThread({ threadId: thread.id, text: text.trim() });
      toast.style = Toast.Style.Success;
      toast.title = "Reply sent";
      onReplied();
      pop();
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
      isLoading={sending}
      navigationTitle={`Reply: ${thread.title}`}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Send Reply" icon={Icon.ArrowRightCircle} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.TextArea id="reply" title="Message" value={text} onChange={setText} autoFocus />
    </Form>
  );
}

export default function TriageThreadsCommand() {
  const { push } = useNavigation();
  const { loading, error, waiting, running, projects, refresh } = useThreads({ pollMs: 12_000 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [projection, setProjection] = useState<ThreadProjection | null>(null);

  useEffect(() => {
    if (!selectedId) {
      setProjection(null);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const client = createJetrayClient();
        const proj = await client.getThreadProjection(selectedId);
        if (active) setProjection(proj);
      } catch {
        if (active) setProjection(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedId]);

  const projectTitle = (id: string) => projects.find((p) => p.id === id)?.title ?? "Workspace";

  async function handleApprove(thread: Thread, decision: "accept" | "decline") {
    const reqId =
      thread.pendingRuntimeRequest?.id ??
      projection?.pendingRequests?.[0]?.requestId ??
      projection?.pendingRequests?.[0]?.id;
    if (!reqId) {
      await showToast({
        style: Toast.Style.Failure,
        title: "No pending approval ID found",
        message: "Open the thread in T3 Omnitrix to answer directly.",
      });
      return;
    }
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: decision === "accept" ? "Approving request..." : "Declining request...",
    });
    try {
      const client = createJetrayClient();
      await client.respondToApproval({ threadId: thread.id, requestId: reqId, decision });
      toast.style = Toast.Style.Success;
      toast.title = decision === "accept" ? "Approved" : "Declined";
      await refresh();
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Action failed";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleStop(thread: Thread) {
    const toast = await showToast({ style: Toast.Style.Animated, title: "Stopping run..." });
    try {
      const client = createJetrayClient();
      await client.stopThread(thread.id);
      toast.style = Toast.Style.Success;
      toast.title = "Run stopped";
      await refresh();
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Stop failed";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleArchive(thread: Thread) {
    const toast = await showToast({ style: Toast.Style.Animated, title: "Archiving thread..." });
    try {
      const client = createJetrayClient();
      await client.archiveThread(thread.id);
      toast.style = Toast.Style.Success;
      toast.title = "Thread archived";
      await refresh();
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Archive failed";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  const buildDetailMarkdown = (thread: Thread) => {
    const lines: string[] = [`### ${thread.title}`, ""];
    const items = projection?.thread.id === thread.id ? (projection.turnItems ?? []) : [];
    const messages = items.filter((it) => it.type === "assistant_message" || it.type === "user_message");
    const last = messages.at(-1);
    if (last?.text) {
      lines.push(`**${last.type === "user_message" ? "You" : "Agent"}:**`, "", last.text.slice(0, 900));
    } else {
      lines.push("*Open in T3 Omnitrix or send a reply below.*");
    }
    return lines.join("\n");
  };

  const renderRow = (thread: Thread, isRunning: boolean) => {
    const needsDecision = (thread.pendingRequestCount ?? 0) > 0;
    return (
      <List.Item
        key={thread.id}
        id={thread.id}
        title={thread.title}
        subtitle={projectTitle(thread.projectId)}
        icon={
          needsDecision
            ? { source: Icon.ExclamationMark, tintColor: Color.Yellow }
            : isRunning
              ? { source: Icon.CircleProgress, tintColor: Color.Blue }
              : { source: Icon.CheckCircle, tintColor: Color.Green }
        }
        accessories={[
          ...(thread.branch ? [{ tag: thread.branch }] : []),
          { date: new Date(thread.updatedAt) },
        ]}
        detail={
          <List.Item.Detail
            markdown={buildDetailMarkdown(thread)}
            metadata={
              <List.Item.Detail.Metadata>
                <List.Item.Detail.Metadata.Label title="Project" text={projectTitle(thread.projectId)} />
                <List.Item.Detail.Metadata.Label
                  title="Status"
                  text={needsDecision ? "Waiting on you" : isRunning ? "Running" : "Idle"}
                />
                {thread.branch ? (
                  <List.Item.Detail.Metadata.Label title="Branch" text={thread.branch} />
                ) : null}
                <List.Item.Detail.Metadata.Label title="Mode" text={`${thread.interactionMode} · ${thread.runtimeMode}`} />
              </List.Item.Detail.Metadata>
            }
          />
        }
        actions={
          <ActionPanel>
            <ActionPanel.Section title="Act Now">
              {needsDecision ? (
                <>
                  <Action
                    title="Approve Pending Request"
                    icon={{ source: Icon.CheckCircle, tintColor: Color.Green }}
                    onAction={() => void handleApprove(thread, "accept")}
                  />
                  <Action
                    title="Deny Pending Request"
                    icon={{ source: Icon.XMarkCircle, tintColor: Color.Red }}
                    onAction={() => void handleApprove(thread, "decline")}
                  />
                </>
              ) : null}
              <Action
                title="Reply to Thread"
                icon={Icon.ArrowRightCircle}
                shortcut={{ modifiers: ["cmd"], key: "r" }}
                onAction={() =>
                  push(<InlineReplyForm thread={thread} onReplied={() => void refresh()} />)
                }
              />
              <Action
                title="Open in T3 Omnitrix"
                icon={Icon.Window}
                onAction={() => open(`t3omnitrix://thread/${encodeURIComponent(thread.id)}`)}
              />
              <Action
                title="Pop Out in Floating Quick Chat"
                icon={Icon.Message}
                shortcut={{ modifiers: ["cmd", "shift"], key: "o" }}
                onAction={() =>
                  open(`t3omnitrix://thread/${encodeURIComponent(thread.id)}?mode=quickchat`)
                }
              />
            </ActionPanel.Section>

            <ActionPanel.Section title="Lifecycle">
              {isRunning ? (
                <Action
                  title="Stop Run"
                  icon={Icon.Stop}
                  style={Action.Style.Destructive}
                  shortcut={{ modifiers: ["cmd"], key: "." }}
                  onAction={() => void handleStop(thread)}
                />
              ) : null}
              <Action
                title="Archive Thread"
                icon={Icon.Tray}
                shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
                onAction={() => void handleArchive(thread)}
              />
              <Action.CopyToClipboard
                title="Copy Thread Deep Link"
                content={`t3omnitrix://thread/${encodeURIComponent(thread.id)}`}
              />
              <Action
                title="Refresh Threads"
                icon={Icon.ArrowClockwise}
                shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
                onAction={() => void refresh()}
              />
              <Action
                title="Open T3 Omnitrix Hub"
                icon={Icon.Gear}
                shortcut={{ modifiers: ["cmd"], key: "," }}
                onAction={() => open("t3omnitrix://hub")}
              />
            </ActionPanel.Section>
          </ActionPanel>
        }
      />
    );
  };

  return (
    <List
      isLoading={loading}
      isShowingDetail
      onSelectionChange={setSelectedId}
      searchBarPlaceholder="Triage, approve, reply, or stop T3 threads..."
    >
      {error ? (
        toErrorView(error, () => void refresh())
      ) : (
        <>
          <List.Section title="Needs You" subtitle={String(waiting.length)}>
            {waiting.map((t) => renderRow(t, false))}
          </List.Section>
          <List.Section title="Running Now" subtitle={String(running.length)}>
            {running.map((t) => renderRow(t, true))}
          </List.Section>
        </>
      )}
    </List>
  );
}

import { Action, ActionPanel, Color, Icon, List, open } from "@raycast/api";
import { useEffect, useState } from "react";
import {
  liveProjects,
  runningThreads,
  waitingThreads,
  type Project,
  type Thread,
} from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "./client";

export default function TriageThreadsCommand() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Thread[]>([]);
  const [running, setRunning] = useState<Thread[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const client = createJetrayClient();
        const shell = await client.getShell();
        if (!active) return;
        setWaiting(waitingThreads(shell));
        setRunning(runningThreads(shell));
        setProjects(liveProjects(shell));
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const projectTitle = (id: string) => projects.find((p) => p.id === id)?.title ?? "Workspace";

  const renderRow = (thread: Thread, isRunning: boolean) => {
    const needsDecision = (thread.pendingRequestCount ?? 0) > 0;
    return (
      <List.Item
        key={thread.id}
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
        actions={
          <ActionPanel>
            <Action
              title="Pop Out in T3 Omnitrix Floating Chat"
              icon={Icon.Window}
              onAction={() => open(`t3omnitrix://thread/${encodeURIComponent(thread.id)}`)}
            />
            <Action
              title="Open New Thread in T3 Omnitrix"
              icon={Icon.Plus}
              shortcut={{ modifiers: ["cmd"], key: "n" }}
              onAction={() => open("t3omnitrix://new")}
            />
            <Action
              title="Open T3 Omnitrix Hub"
              icon={Icon.Gear}
              shortcut={{ modifiers: ["cmd"], key: "," }}
              onAction={() => open("t3omnitrix://hub")}
            />
          </ActionPanel>
        }
      />
    );
  };

  return (
    <List isLoading={loading} searchBarPlaceholder="Search T3 threads with Jetray…">
      {error ? (
        <List.EmptyView title="Could not connect to T3 Code" description={error} icon={Icon.Warning} />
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

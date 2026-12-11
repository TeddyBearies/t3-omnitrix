import { Action, ActionPanel, Color, Icon, List, open } from "@raycast/api";
import { useCallback, useEffect, useState } from "react";
import type { PullRequestListEntry } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "./lib/client";
import { toErrorView } from "./lib/errors";

export default function PullRequestsCommand() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [prs, setPrs] = useState<PullRequestListEntry[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const client = createJetrayClient();
      const entries = await client.listPullRequests();
      setPrs(entries);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <List isLoading={loading} searchBarPlaceholder="Filter open pull requests...">
      {error ? (
        toErrorView(error, () => void load())
      ) : prs.length === 0 ? (
        <List.EmptyView
          title="No open pull requests found"
          description="Open T3 Omnitrix to view or connect repositories."
          icon={Icon.CodeBlock}
          actions={
            <ActionPanel>
              <Action title="Refresh" icon={Icon.ArrowClockwise} onAction={() => void load()} />
              <Action title="Open T3 Omnitrix" icon={Icon.Window} onAction={() => open("t3omnitrix://hub")} />
            </ActionPanel>
          }
        />
      ) : (
        prs.map((pr) => {
          const ci = pr.checksState ?? "none";
          const ciIcon =
            ci === "passing"
              ? { source: Icon.CheckCircle, tintColor: Color.Green }
              : ci === "failing"
                ? { source: Icon.XMarkCircle, tintColor: Color.Red }
                : ci === "pending"
                  ? { source: Icon.CircleProgress, tintColor: Color.Yellow }
                  : { source: Icon.CodeBlock, tintColor: Color.SecondaryText };
          return (
            <List.Item
              key={`${pr.repository}#${pr.number}`}
              title={`#${pr.number} ${pr.title}`}
              subtitle={pr.repository}
              icon={ciIcon}
              accessories={[
                ...(pr.reviewDecision ? [{ tag: pr.reviewDecision }] : []),
                ...(pr.updatedAt ? [{ date: new Date(pr.updatedAt) }] : []),
              ]}
              actions={
                <ActionPanel>
                  <Action.OpenInBrowser title="Open Pull Request" url={pr.url} />
                  <Action.CopyToClipboard title="Copy PR URL" content={pr.url} />
                  <Action title="Refresh" icon={Icon.ArrowClockwise} onAction={() => void load()} />
                </ActionPanel>
              }
            />
          );
        })
      )}
    </List>
  );
}

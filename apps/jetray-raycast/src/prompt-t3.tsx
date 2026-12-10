import { Action, ActionPanel, Form, open, showToast, Toast } from "@raycast/api";
import { useEffect, useState } from "react";
import { liveProjects, RUNTIME_MODES, type Project, type RuntimeMode } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "./client";

export default function PromptT3Command() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const shell = await createJetrayClient().getShell();
        setProjects(liveProjects(shell));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function handleSubmit(values: {
    prompt: string;
    projectId: string;
    runtimeMode: RuntimeMode;
    useWorktree: boolean;
  }) {
    if (!values.prompt.trim()) {
      await showToast({ style: Toast.Style.Failure, title: "Enter a prompt first" });
      return;
    }
    const toast = await showToast({ style: Toast.Style.Animated, title: "Launching via Jetray…" });
    try {
      const client = createJetrayClient();
      const project = projects.find((p) => p.id === values.projectId);
      const threadId = await client.launchThread({
        projectId: values.projectId,
        title: values.prompt.trim().slice(0, 60),
        prompt: values.prompt.trim(),
        modelSelection: project?.defaultModelSelection ?? {
          instanceId: "claudeAgent",
          model: "claude-sonnet-4-5",
        },
        runtimeMode: values.runtimeMode,
        workspace: values.useWorktree
          ? {
              type: "worktree",
              baseRef: "origin/main",
              branch: `jetray/${Date.now().toString(36)}`,
              startFromOrigin: true,
            }
          : { type: "root" },
      });
      toast.style = Toast.Style.Success;
      toast.title = "Thread launched";
      await open(`t3omnitrix://thread/${encodeURIComponent(threadId)}`);
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Launch failed";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <Form
      isLoading={loading}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Launch T3 Thread" onSubmit={handleSubmit} />
          <Action title="Pop Out Omnitrix Launcher" onAction={() => open("t3omnitrix://new")} />
        </ActionPanel>
      }
    >
      <Form.TextArea id="prompt" title="Prompt" placeholder="What should T3 build or fix?" />
      <Form.Dropdown id="projectId" title="Project">
        {projects.map((p) => (
          <Form.Dropdown.Item key={p.id} value={p.id} title={p.title} />
        ))}
      </Form.Dropdown>
      <Form.Dropdown id="runtimeMode" title="Permissions" defaultValue="full-access">
        {RUNTIME_MODES.map((m) => (
          <Form.Dropdown.Item key={m.value} value={m.value} title={m.label} />
        ))}
      </Form.Dropdown>
      <Form.Checkbox id="useWorktree" label="Branch into a fresh Git worktree" defaultValue={false} />
    </Form>
  );
}

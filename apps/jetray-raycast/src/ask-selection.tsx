import {
  Action,
  ActionPanel,
  Clipboard,
  Form,
  getSelectedText,
  Icon,
  open,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { createJetrayClient } from "./lib/client";
import { readJetrayMemory, updateJetrayMemory } from "./lib/prefs";
import { useThreads } from "./lib/useT3Data";

export default function AskSelectionCommand() {
  const { loading, projects } = useThreads();
  const [projectId, setProjectId] = useState("");
  const [question, setQuestion] = useState("Explain this and spot any bugs:");
  const [snippet, setSnippet] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const selected = (await getSelectedText()).trim();
        if (selected) {
          setSnippet(selected);
          return;
        }
      } catch {
        // Fallback to clipboard text
      }
      const clip = (await Clipboard.readText())?.trim();
      if (clip) setSnippet(clip);
    })();
  }, []);

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      void readJetrayMemory().then((mem) => {
        setProjectId(projects.find((p) => p.id === mem.lastProjectId)?.id ?? projects[0]!.id);
      });
    }
  }, [projects, projectId]);

  async function handleSubmit() {
    if (!projectId || (!question.trim() && !snippet.trim())) {
      await showToast({ style: Toast.Style.Failure, title: "Need a project and question" });
      return;
    }
    setSending(true);
    const toast = await showToast({ style: Toast.Style.Animated, title: "Starting thread..." });
    try {
      const client = createJetrayClient();
      const project = projects.find((p) => p.id === projectId);
      const mem = await readJetrayMemory();
      const fullPrompt = snippet.trim()
        ? `${question.trim()}\n\n\`\`\`\n${snippet.trim()}\n\`\`\``
        : question.trim();
      const threadId = await client.launchThread({
        projectId,
        title: question.trim().slice(0, 56) || "Ask about selection",
        prompt: fullPrompt,
        modelSelection: project?.defaultModelSelection ??
          mem.lastModel ?? { instanceId: "claudeAgent", model: "claude-sonnet-4-5" },
        runtimeMode: mem.lastRuntimeMode ?? "auto",
        workspace: { type: "root" },
      });
      await updateJetrayMemory({ lastProjectId: projectId });
      toast.style = Toast.Style.Success;
      toast.title = "Thread started";
      await open(`t3omnitrix://thread/${encodeURIComponent(threadId)}`);
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Launch failed";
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
          <Action.SubmitForm title="Ask T3 Code" icon={Icon.Stars} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Dropdown id="project" title="Project" value={projectId} onChange={setProjectId}>
        {projects.map((p) => (
          <Form.Dropdown.Item key={p.id} value={p.id} title={p.title} />
        ))}
      </Form.Dropdown>
      <Form.TextField id="question" title="Question" value={question} onChange={setQuestion} autoFocus />
      <Form.TextArea
        id="snippet"
        title="Captured Selection"
        value={snippet}
        onChange={setSnippet}
        placeholder="Selected text or clipboard content..."
      />
    </Form>
  );
}

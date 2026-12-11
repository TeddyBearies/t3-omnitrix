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
import { RUNTIME_MODES, type ModelSelection, type RuntimeMode } from "@t3-omnitrix/t3-core";
import { readShotBytes, toCapturedShot } from "./lib/capture";
import { createJetrayClient } from "./lib/client";
import { readJetrayMemory, updateJetrayMemory } from "./lib/prefs";
import { useThreads } from "./lib/useT3Data";

export default function PromptT3Command() {
  const { loading, projects, catalogModels } = useThreads({ loadCatalog: true });
  const [projectId, setProjectId] = useState("");
  const [modelKey, setModelKey] = useState("");
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("auto");
  const [planMode, setPlanMode] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Hydrate remembered defaults + selected text / clipboard context
  useEffect(() => {
    void (async () => {
      const mem = await readJetrayMemory();
      if (mem.lastRuntimeMode) setRuntimeMode(mem.lastRuntimeMode);
      if (mem.lastInteractionMode === "plan") setPlanMode(true);
      try {
        const selected = (await getSelectedText()).trim();
        if (selected) {
          setPrompt(`\n\n\`\`\`\n${selected.slice(0, 2000)}\n\`\`\``);
          return;
        }
      } catch {
        // No selection in frontmost app
      }
      try {
        const clip = (await Clipboard.readText())?.trim();
        if (clip && clip.length < 600 && clip.includes("\n")) {
          setPrompt(`\n\n\`\`\`\n${clip}\n\`\`\``);
        }
      } catch {
        // Ignore clipboard errors
      }
    })();
  }, []);

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      void readJetrayMemory().then((mem) => {
        const match = projects.find((p) => p.id === mem.lastProjectId);
        setProjectId(match?.id ?? projects[0]!.id);
      });
    }
  }, [projects, projectId]);

  useEffect(() => {
    if (!modelKey && catalogModels.length > 0) {
      void readJetrayMemory().then((mem) => {
        const saved = mem.lastModel
          ? catalogModels.find(
              (m) =>
                m.selection.instanceId === mem.lastModel?.instanceId &&
                m.selection.model === mem.lastModel?.model,
            )
          : undefined;
        setModelKey(saved?.key ?? catalogModels[0]!.key);
      });
    }
  }, [catalogModels, modelKey]);

  async function launch(inWorktree: boolean) {
    if (!projectId || !prompt.trim()) {
      await showToast({ style: Toast.Style.Failure, title: "Project and prompt are required" });
      return;
    }
    setSubmitting(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: inWorktree ? "Launching worktree thread..." : "Launching T3 thread...",
    });
    try {
      const client = createJetrayClient();
      const project = projects.find((p) => p.id === projectId);
      const pickedCatalog = catalogModels.find((m) => m.key === modelKey);
      const modelSelection: ModelSelection = pickedCatalog?.selection ??
        project?.defaultModelSelection ?? { instanceId: "claudeAgent", model: "claude-sonnet-4-5" };
      const title = prompt.trim().replace(/\s+/g, " ").slice(0, 60);

      const shots = attachments
        .map((fp) => toCapturedShot(fp, false))
        .filter((s): s is NonNullable<typeof s> => s !== null);
      const files = shots.map(readShotBytes);

      const workspace = inWorktree
        ? {
            type: "worktree" as const,
            baseRef: "main",
            branch: `jetray/${Date.now().toString(36)}`,
            startFromOrigin: false,
          }
        : { type: "root" as const };

      const threadId =
        files.length > 0
          ? await client.launchThreadWithFiles(
              {
                projectId,
                title,
                prompt: prompt.trim(),
                modelSelection,
                runtimeMode,
                interactionMode: planMode ? "plan" : "default",
                workspace,
              },
              files,
            )
          : await client.launchThread({
              projectId,
              title,
              prompt: prompt.trim(),
              modelSelection,
              runtimeMode,
              interactionMode: planMode ? "plan" : "default",
              workspace,
            });

      await updateJetrayMemory({
        lastProjectId: projectId,
        lastModel: modelSelection,
        lastRuntimeMode: runtimeMode,
        lastInteractionMode: planMode ? "plan" : "default",
      });

      toast.style = Toast.Style.Success;
      toast.title = "Thread launched";
      await open(`t3omnitrix://thread/${encodeURIComponent(threadId)}`);
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Launch failed";
      toast.message = err instanceof Error ? err.message : String(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Form
      isLoading={loading || submitting}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Launch Thread (⌘↵)"
            icon={Icon.Rocket}
            onSubmit={() => void launch(false)}
          />
          <Action
            title="Launch in Git Worktree (⌘⇧↵)"
            icon={Icon.Tree}
            shortcut={{ modifiers: ["cmd", "shift"], key: "return" }}
            onAction={() => void launch(true)}
          />
        </ActionPanel>
      }
    >
      <Form.Dropdown id="project" title="Project" value={projectId} onChange={setProjectId}>
        {projects.map((p) => (
          <Form.Dropdown.Item key={p.id} value={p.id} title={p.title} />
        ))}
      </Form.Dropdown>

      {catalogModels.length > 0 ? (
        <Form.Dropdown id="model" title="Model" value={modelKey} onChange={setModelKey}>
          {catalogModels.map((m) => (
            <Form.Dropdown.Item key={m.key} value={m.key} title={m.label} />
          ))}
        </Form.Dropdown>
      ) : null}

      <Form.TextArea
        id="prompt"
        title="Prompt"
        value={prompt}
        onChange={setPrompt}
        placeholder="Describe what you want T3 Code to build or fix..."
        autoFocus
      />

      <Form.FilePicker
        id="attachments"
        title="Attachments"
        value={attachments}
        onChange={setAttachments}
        allowMultipleSelection
      />

      <Form.Dropdown
        id="runtimeMode"
        title="Runtime Mode"
        value={runtimeMode}
        onChange={(v) => setRuntimeMode(v as RuntimeMode)}
      >
        {RUNTIME_MODES.map((m) => (
          <Form.Dropdown.Item key={m.value} value={m.value} title={m.label} />
        ))}
      </Form.Dropdown>

      <Form.Checkbox
        id="planMode"
        label="Start in Plan Mode (draft plan before editing files)"
        value={planMode}
        onChange={setPlanMode}
      />
    </Form>
  );
}

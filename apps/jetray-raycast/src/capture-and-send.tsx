import {
  Action,
  ActionPanel,
  Color,
  Form,
  getSelectedFinderItems,
  Icon,
  List,
  open,
  showInFinder,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { useEffect, useState } from "react";
import {
  type Project,
  type Thread,
} from "@t3-omnitrix/t3-core";
import {
  captureMacClipboardImage,
  captureMacScreen,
  cleanupTempShots,
  copyImageToMacClipboard,
  detectAnnotators,
  openInAnnotatorAndWait,
  quickTrimCropMac,
  readShotBytes,
  saveShotToDesktop,
  toCapturedShot,
  type CapturedShot,
} from "./lib/capture";
import { createJetrayClient } from "./lib/client";
import { toErrorView } from "./lib/errors";
import { readJetrayMemory, updateJetrayMemory } from "./lib/prefs";
import { useThreads } from "./lib/useT3Data";

function SendToNewThreadForm({
  shots,
  projects,
  onSent,
}: {
  readonly shots: ReadonlyArray<CapturedShot>;
  readonly projects: ReadonlyArray<Project>;
  readonly onSent: () => void;
}) {
  const { pop } = useNavigation();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [prompt, setPrompt] = useState("What is wrong here?");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    void readJetrayMemory().then((mem) => {
      if (mem.lastProjectId && projects.some((p) => p.id === mem.lastProjectId)) {
        setProjectId(mem.lastProjectId);
      }
    });
  }, [projects]);

  async function handleSubmit() {
    if (!projectId) {
      await showToast({ style: Toast.Style.Failure, title: "Pick a project first" });
      return;
    }
    setSending(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Uploading ${shots.length} capture${shots.length === 1 ? "" : "s"}...`,
    });
    try {
      const client = createJetrayClient();
      const project = projects.find((p) => p.id === projectId);
      const files = shots.map(readShotBytes);
      const mem = await readJetrayMemory();
      const modelSelection = project?.defaultModelSelection ??
        mem.lastModel ?? { instanceId: "claudeAgent", model: "claude-sonnet-4-5" };
      const title = prompt.trim().slice(0, 56) || "Screenshot review";

      const threadId = await client.launchThreadWithFiles(
        {
          projectId,
          title,
          prompt: prompt.trim() || "Inspect the attached capture.",
          modelSelection,
          runtimeMode: mem.lastRuntimeMode ?? "auto",
          workspace: { type: "root" },
        },
        files,
      );
      await updateJetrayMemory({ lastProjectId: projectId, lastCaptureDestination: "new-thread" });
      cleanupTempShots(shots);
      toast.style = Toast.Style.Success;
      toast.title = "Sent capture to new T3 thread";
      onSent();
      pop();
      await open(`t3omnitrix://thread/${encodeURIComponent(threadId)}`);
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Send failed";
      toast.message = err instanceof Error ? err.message : String(err);
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      isLoading={sending}
      navigationTitle={`Send ${shots.length} Capture${shots.length === 1 ? "" : "s"} to New Thread`}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Launch Thread with Captures" icon={Icon.Rocket} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Dropdown id="project" title="Project" value={projectId} onChange={setProjectId}>
        {projects.map((p) => (
          <Form.Dropdown.Item key={p.id} value={p.id} title={p.title} />
        ))}
      </Form.Dropdown>
      <Form.TextArea
        id="prompt"
        title="Prompt"
        value={prompt}
        onChange={setPrompt}
        placeholder="What is wrong here?"
      />
      <Form.Description
        title="Attachments"
        text={shots.map((s, i) => `${i + 1}. ${s.name} (${Math.round(s.sizeBytes / 1024)} KB)`).join("\n")}
      />
    </Form>
  );
}

function SendToExistingThreadList({
  shots,
  threads,
  projects,
  onSent,
}: {
  readonly shots: ReadonlyArray<CapturedShot>;
  readonly threads: ReadonlyArray<Thread>;
  readonly projects: ReadonlyArray<Project>;
  readonly onSent: () => void;
}) {
  const { pop } = useNavigation();
  const [note, setNote] = useState("");
  const projectName = (id: string) => projects.find((p) => p.id === id)?.title ?? "Workspace";

  async function sendToThread(thread: Thread) {
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Sending ${shots.length} capture${shots.length === 1 ? "" : "s"} to ${thread.title}...`,
    });
    try {
      const client = createJetrayClient();
      const files = shots.map(readShotBytes);
      await client.replyToThreadWithFiles(
        {
          threadId: thread.id,
          text: note.trim() || "Attached capture for review.",
        },
        files,
      );
      await updateJetrayMemory({ lastCaptureDestination: "reply-thread" });
      cleanupTempShots(shots);
      toast.style = Toast.Style.Success;
      toast.title = "Capture sent to thread";
      onSent();
      pop();
      await open(`t3omnitrix://thread/${encodeURIComponent(thread.id)}`);
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Send failed";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <List
      navigationTitle="Pick Thread for Capture"
      searchBarPlaceholder="Optional message or filter threads..."
      onSearchTextChange={setNote}
    >
      {threads.map((t) => {
        const waiting = (t.pendingRequestCount ?? 0) > 0;
        const running = t.latestTurn?.state === "running";
        return (
          <List.Item
            key={t.id}
            title={t.title}
            subtitle={projectName(t.projectId)}
            icon={
              waiting
                ? { source: Icon.ExclamationMark, tintColor: Color.Yellow }
                : running
                  ? { source: Icon.CircleProgress, tintColor: Color.Blue }
                  : { source: Icon.Message, tintColor: Color.Green }
            }
            accessories={[{ date: new Date(t.updatedAt) }]}
            actions={
              <ActionPanel>
                <Action
                  title="Send Capture to This Thread"
                  icon={Icon.ArrowRightCircle}
                  onAction={() => void sendToThread(t)}
                />
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}

export default function CaptureAndSendCommand() {
  const { push } = useNavigation();
  const { loading, error, waiting, running, projects, refresh } = useThreads();
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const annotators = detectAnnotators();
  const allThreads = [...waiting, ...running];

  async function addCapture(mode: "region" | "window" | "fullscreen") {
    try {
      const shot = captureMacScreen(mode);
      if (!shot) {
        await showToast({ style: Toast.Style.Animated, title: "Capture cancelled" });
        return;
      }
      setShots((prev) => [...prev, shot]);
      await showToast({ style: Toast.Style.Success, title: `Captured ${shot.name}` });
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Capture failed",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function addFromClipboard() {
    const shot = captureMacClipboardImage();
    if (!shot) {
      await showToast({
        style: Toast.Style.Failure,
        title: "No image on clipboard",
        message: "Copy a screenshot first (⌘⌃⇧4), then try again.",
      });
      return;
    }
    setShots((prev) => [...prev, shot]);
    await showToast({ style: Toast.Style.Success, title: "Added clipboard image" });
  }

  async function addFromFinder() {
    try {
      const items = await getSelectedFinderItems();
      const added: CapturedShot[] = [];
      for (const item of items) {
        const shot = toCapturedShot(item.path, false);
        if (shot) added.push(shot);
      }
      if (added.length === 0) {
        await showToast({ style: Toast.Style.Failure, title: "No files selected in Finder" });
        return;
      }
      setShots((prev) => [...prev, ...added]);
      await showToast({
        style: Toast.Style.Success,
        title: `Added ${added.length} Finder file${added.length === 1 ? "" : "s"}`,
      });
    } catch {
      await showToast({ style: Toast.Style.Failure, title: "Select files in Finder first" });
    }
  }

  function moveShot(idx: number, delta: -1 | 1) {
    setShots((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      if (!item) return prev;
      next.splice(target, 0, item);
      return next;
    });
  }

  function removeShot(idx: number) {
    setShots((prev) => {
      const removed = prev[idx];
      if (removed) cleanupTempShots([removed]);
      return prev.filter((_, i) => i !== idx);
    });
  }

  async function annotateShot(shot: CapturedShot, appPath: string, name: string) {
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Editing in ${name} (save & close window to continue)...`,
    });
    try {
      openInAnnotatorAndWait(shot.path, appPath);
      const updated = toCapturedShot(shot.path, shot.isTemp);
      if (updated) {
        setShots((prev) => prev.map((s) => (s.id === shot.id ? { ...updated, id: shot.id } : s)));
      }
      toast.style = Toast.Style.Success;
      toast.title = "Annotation saved";
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = "Could not open annotator";
      toast.message = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <List
      isLoading={loading}
      isShowingDetail={shots.length > 0}
      searchBarPlaceholder="Capture region, window, clipboard, or send tray to T3..."
    >
      {error ? (
        toErrorView(error, () => void refresh())
      ) : (
        <>
          {shots.length > 0 ? (
            <List.Section title={`Capture Tray (${shots.length})`} subtitle="Ready to annotate or send">
              {shots.map((shot, idx) => (
                <List.Item
                  key={shot.id}
                  title={`${idx + 1}. ${shot.name}`}
                  subtitle={`${Math.round(shot.sizeBytes / 1024)} KB`}
                  icon={Icon.Image}
                  detail={
                    <List.Item.Detail
                      markdown={`![${shot.name}](file://${encodeURI(shot.path)})\n\n**${shot.name}** · ${Math.round(shot.sizeBytes / 1024)} KB`}
                    />
                  }
                  actions={
                    <ActionPanel>
                      <ActionPanel.Section title="Send Capture Tray">
                        <Action
                          title="Send to New T3 Thread"
                          icon={Icon.PlusCircle}
                          onAction={() =>
                            push(
                              <SendToNewThreadForm
                                shots={shots}
                                projects={projects}
                                onSent={() => setShots([])}
                              />,
                            )
                          }
                        />
                        <Action
                          title="Send to Running / Waiting Thread"
                          icon={Icon.ArrowRightCircle}
                          shortcut={{ modifiers: ["cmd"], key: "r" }}
                          onAction={() =>
                            push(
                              <SendToExistingThreadList
                                shots={shots}
                                threads={allThreads}
                                projects={projects}
                                onSent={() => setShots([])}
                              />,
                            )
                          }
                        />
                        <Action
                          title="Open Quick Chat"
                          icon={Icon.Window}
                          onAction={() => open("t3omnitrix://quickchat")}
                        />
                      </ActionPanel.Section>

                      <ActionPanel.Section title="Quick Annotate & Edit">
                        {annotators.map((ann) => (
                          <Action
                            key={ann.id}
                            title={`Annotate in ${ann.name}`}
                            icon={Icon.Pencil}
                            onAction={() => void annotateShot(shot, ann.appPath, ann.name)}
                          />
                        ))}
                        <Action
                          title="Quick Trim Crop (15%)"
                          icon={Icon.Crop}
                          onAction={async () => {
                            const ok = quickTrimCropMac(shot.path);
                            await showToast({
                              style: ok ? Toast.Style.Success : Toast.Style.Failure,
                              title: ok ? "Cropped image" : "Crop failed",
                            });
                          }}
                        />
                      </ActionPanel.Section>

                      <ActionPanel.Section title="Export & Tray">
                        <Action
                          title="Copy Image to Clipboard"
                          icon={Icon.Clipboard}
                          onAction={async () => {
                            const ok = copyImageToMacClipboard(shot.path);
                            await showToast({
                              style: ok ? Toast.Style.Success : Toast.Style.Failure,
                              title: ok ? "Copied to clipboard" : "Copy failed",
                            });
                          }}
                        />
                        <Action
                          title="Save to Desktop"
                          icon={Icon.Download}
                          onAction={async () => {
                            const dest = saveShotToDesktop(shot);
                            await showToast({ style: Toast.Style.Success, title: `Saved ${dest}` });
                          }}
                        />
                        <Action
                          title="Reveal in Finder"
                          icon={Icon.Finder}
                          onAction={() => void showInFinder(shot.path)}
                        />
                        <Action
                          title="Add Another Region Shot"
                          icon={Icon.Camera}
                          shortcut={{ modifiers: ["cmd"], key: "n" }}
                          onAction={() => void addCapture("region")}
                        />
                        <Action title="Move Up" icon={Icon.ArrowUp} onAction={() => moveShot(idx, -1)} />
                        <Action title="Move Down" icon={Icon.ArrowDown} onAction={() => moveShot(idx, 1)} />
                        <Action
                          title="Remove from Tray"
                          icon={Icon.Trash}
                          style={Action.Style.Destructive}
                          onAction={() => removeShot(idx)}
                        />
                      </ActionPanel.Section>
                    </ActionPanel>
                  }
                />
              ))}
            </List.Section>
          ) : null}

          <List.Section title="Capture Sources">
            <List.Item
              title="Capture Screen Region"
              subtitle="Interactive crosshair (screencapture -i)"
              icon={{ source: Icon.Crop, tintColor: Color.Green }}
              actions={
                <ActionPanel>
                  <Action title="Capture Region" icon={Icon.Camera} onAction={() => void addCapture("region")} />
                </ActionPanel>
              }
            />
            <List.Item
              title="Capture Window"
              subtitle="Click any window to capture cleanly"
              icon={{ source: Icon.Window, tintColor: Color.Blue }}
              actions={
                <ActionPanel>
                  <Action title="Capture Window" icon={Icon.Window} onAction={() => void addCapture("window")} />
                </ActionPanel>
              }
            />
            <List.Item
              title="Capture Full Screen"
              subtitle="Instant full display capture"
              icon={{ source: Icon.Monitor, tintColor: Color.Purple }}
              actions={
                <ActionPanel>
                  <Action
                    title="Capture Full Screen"
                    icon={Icon.Monitor}
                    onAction={() => void addCapture("fullscreen")}
                  />
                </ActionPanel>
              }
            />
            <List.Item
              title="Use Clipboard Image"
              subtitle="Paste screenshot already on clipboard (⌘⌃⇧4)"
              icon={{ source: Icon.Clipboard, tintColor: Color.Yellow }}
              actions={
                <ActionPanel>
                  <Action title="Grab Clipboard Image" icon={Icon.Clipboard} onAction={() => void addFromClipboard()} />
                </ActionPanel>
              }
            />
            <List.Item
              title="Attach Selected Finder Files"
              subtitle="Use files currently highlighted in Finder"
              icon={{ source: Icon.Finder, tintColor: Color.Orange }}
              actions={
                <ActionPanel>
                  <Action title="Grab Selected Finder Files" icon={Icon.Finder} onAction={() => void addFromFinder()} />
                </ActionPanel>
              }
            />
          </List.Section>
        </>
      )}
    </List>
  );
}

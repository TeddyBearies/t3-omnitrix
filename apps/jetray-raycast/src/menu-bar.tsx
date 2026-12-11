import { Icon, launchCommand, LaunchType, MenuBarExtra, open } from "@raycast/api";
import { useThreads } from "./lib/useT3Data";

export default function MenuBarStatusCommand() {
  const { loading, error, waiting, running, projects } = useThreads();
  const topThreads = [...waiting, ...running].slice(0, 5);
  const projectName = (id: string) => projects.find((p) => p.id === id)?.title ?? "Workspace";

  const title = error
    ? "T3 !"
    : waiting.length > 0
      ? `${waiting.length} wait · ${running.length} run`
      : running.length > 0
        ? `${running.length} run`
        : "T3";

  return (
    <MenuBarExtra isLoading={loading} icon={Icon.Bolt} title={title} tooltip="Jetray · T3 Omnitrix">
      <MenuBarExtra.Section title="Quick Actions">
        <MenuBarExtra.Item
          title="Capture & Send Screenshot"
          icon={Icon.Camera}
          onAction={() => void launchCommand({ name: "capture-and-send", type: LaunchType.UserInitiated })}
        />
        <MenuBarExtra.Item
          title="Open Floating Quick Chat"
          icon={Icon.Message}
          onAction={() => open("t3omnitrix://quickchat")}
        />
        <MenuBarExtra.Item
          title="Toggle Notch Drawer"
          icon={Icon.Window}
          onAction={() => open("t3omnitrix://notch")}
        />
      </MenuBarExtra.Section>

      {topThreads.length > 0 ? (
        <MenuBarExtra.Section title="Top Threads">
          {topThreads.map((t) => {
            const isWait = (t.pendingRequestCount ?? 0) > 0;
            return (
              <MenuBarExtra.Item
                key={t.id}
                title={`${isWait ? "🟡 " : ""}${t.title}`}
                subtitle={projectName(t.projectId)}
                icon={isWait ? Icon.ExclamationMark : Icon.CircleProgress}
                onAction={() => open(`t3omnitrix://thread/${encodeURIComponent(t.id)}`)}
              />
            );
          })}
        </MenuBarExtra.Section>
      ) : null}

      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Triage All Threads"
          icon={Icon.List}
          onAction={() => void launchCommand({ name: "triage-threads", type: LaunchType.UserInitiated })}
        />
        <MenuBarExtra.Item
          title="Open T3 Omnitrix Settings Hub"
          icon={Icon.Gear}
          onAction={() => open("t3omnitrix://hub")}
        />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}

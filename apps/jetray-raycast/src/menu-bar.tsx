import { Icon, MenuBarExtra, open } from "@raycast/api";
import { useEffect, useState } from "react";
import { runningThreads, waitingThreads, type Thread } from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "./client";

export default function MenuBarCommand() {
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState<Thread[]>([]);
  const [waiting, setWaiting] = useState<Thread[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        const shell = await createJetrayClient().getShell();
        setRunning(runningThreads(shell));
        setWaiting(waitingThreads(shell));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const badge =
    running.length > 0 || waiting.length > 0
      ? `${running.length}·${waiting.length}`
      : undefined;

  return (
    <MenuBarExtra icon={Icon.Bolt} title={badge} isLoading={loading} tooltip="Jetray · T3 Omnitrix">
      <MenuBarExtra.Section title={`Waiting (${waiting.length})`}>
        {waiting.slice(0, 6).map((t) => (
          <MenuBarExtra.Item
            key={t.id}
            title={t.title}
            onAction={() => open(`t3omnitrix://thread/${encodeURIComponent(t.id)}`)}
          />
        ))}
      </MenuBarExtra.Section>
      <MenuBarExtra.Section title={`Running (${running.length})`}>
        {running.slice(0, 6).map((t) => (
          <MenuBarExtra.Item
            key={t.id}
            title={t.title}
            onAction={() => open(`t3omnitrix://thread/${encodeURIComponent(t.id)}`)}
          />
        ))}
      </MenuBarExtra.Section>
      <MenuBarExtra.Section>
        <MenuBarExtra.Item title="New T3 Thread" onAction={() => open("t3omnitrix://new")} />
        <MenuBarExtra.Item title="Open T3 Omnitrix Hub" onAction={() => open("t3omnitrix://hub")} />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}

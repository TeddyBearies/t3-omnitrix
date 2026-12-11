import {
  Action,
  ActionPanel,
  Color,
  getPreferenceValues,
  Icon,
  List,
  open,
  openExtensionPreferences,
} from "@raycast/api";
import { useCallback, useEffect, useState } from "react";
import {
  createJetrayClient,
  JETRAY_LINK_PATH,
  resolveJetrayToken,
  resolveLocalOrigin,
  type JetrayPreferences,
} from "./lib/client";
import { detectAnnotators } from "./lib/capture";

interface CheckRow {
  readonly id: string;
  readonly title: string;
  readonly ok: boolean;
  readonly detail: string;
  readonly fixTitle?: string;
  readonly onFix?: () => Promise<void> | void;
}

export default function FirstRunCheckCommand() {
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<CheckRow[]>([]);

  const runChecks = useCallback(async () => {
    setLoading(true);
    const prefs = getPreferenceValues<JetrayPreferences>();
    const tokenInfo = resolveJetrayToken(prefs.token);
    const origin = resolveLocalOrigin(prefs.origin);
    const results: CheckRow[] = [];

    results.push({
      id: "auth",
      title: "Access Token / Auto-Link",
      ok: tokenInfo.source !== "none",
      detail:
        tokenInfo.source === "linked"
          ? `Linked automatically via ${JETRAY_LINK_PATH}`
          : tokenInfo.source === "preference"
            ? "Configured via Raycast extension preference"
            : "Missing token. Click Link Raycast in T3 Omnitrix Settings → Omnitrix → Jetray.",
      fixTitle: "Open T3 Omnitrix Jetray Settings",
      onFix: () => open("t3omnitrix://hub"),
    });

    let serverOk = false;
    let serverDetail = "";
    try {
      const client = createJetrayClient();
      const shell = await client.getShell();
      serverOk = true;
      serverDetail = `Connected to ${origin} (${shell.projects.length} projects, ${shell.threads.length} threads)`;
    } catch (err) {
      serverDetail = err instanceof Error ? err.message : String(err);
    }

    results.push({
      id: "server",
      title: "T3 Code Server Connection",
      ok: serverOk,
      detail: serverDetail,
      fixTitle: "Open Jetray Preferences",
      onFix: () => openExtensionPreferences(),
    });

    results.push({
      id: "protocol",
      title: "Deep Links (t3omnitrix://)",
      ok: true,
      detail: "Click Test Deep Link to verify T3 Omnitrix opens from Raycast.",
      fixTitle: "Test Deep Link (Open Quick Chat)",
      onFix: () => open("t3omnitrix://quickchat"),
    });

    if (process.platform === "darwin") {
      const annotators = detectAnnotators();
      results.push({
        id: "capture",
        title: "macOS Screen Recording & Annotators",
        ok: annotators.length > 0,
        detail: `Detected: ${annotators.map((a) => a.name).join(", ") || "None"}. Grant Raycast Screen Recording if screenshots are blank.`,
        fixTitle: "Open macOS Screen Recording Settings",
        onFix: () => open("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"),
      });
    }

    setRows(results);
    setLoading(false);
  }, []);

  useEffect(() => {
    void runChecks();
  }, [runChecks]);

  return (
    <List isLoading={loading} searchBarPlaceholder="Jetray diagnostics & 1-click fixes...">
      {rows.map((row) => (
        <List.Item
          key={row.id}
          title={row.title}
          subtitle={row.detail}
          icon={
            row.ok
              ? { source: Icon.CheckCircle, tintColor: Color.Green }
              : { source: Icon.Warning, tintColor: Color.Yellow }
          }
          actions={
            <ActionPanel>
              {row.onFix && row.fixTitle ? (
                <Action title={row.fixTitle} icon={Icon.WrenchScrewdriver} onAction={row.onFix} />
              ) : null}
              <Action title="Re-Run Diagnostics" icon={Icon.ArrowClockwise} onAction={() => void runChecks()} />
              <Action title="Open Jetray Preferences" icon={Icon.Key} onAction={openExtensionPreferences} />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

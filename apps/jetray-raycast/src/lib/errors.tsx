import { Action, ActionPanel, Icon, List, open, openExtensionPreferences } from "@raycast/api";
import { T3Error } from "@t3-omnitrix/t3-core";

export interface TypedErrorInfo {
  readonly title: string;
  readonly description: string;
  readonly primaryFix: "preferences" | "hub" | "retry";
}

export function classifyJetrayError(err: unknown): TypedErrorInfo {
  if (err instanceof T3Error) {
    if (err.kind === "unauthorized") {
      return {
        title: "T3 Code Access Token Required",
        description:
          "Open T3 Omnitrix → Settings → Omnitrix → Jetray and click Link Raycast (or paste your token in Raycast preferences).",
        primaryFix: "hub",
      };
    }
    if (err.kind === "unreachable") {
      return {
        title: "Cannot Reach T3 Omnitrix",
        description:
          "Make sure T3 Omnitrix is running locally or check your Server Origin in Jetray preferences.",
        primaryFix: "retry",
      };
    }
    if (err.kind === "insecure-origin") {
      return {
        title: "Insecure Remote Server Origin",
        description:
          "Tokens are only sent over loopback (127.0.0.1), HTTPS, or Tailscale (*.ts.net). Update Server Origin in preferences.",
        primaryFix: "preferences",
      };
    }
  }
  return {
    title: "Jetray Request Failed",
    description: err instanceof Error ? err.message : String(err),
    primaryFix: "retry",
  };
}

export function toErrorView(err: unknown, onRetry?: () => void) {
  const info = classifyJetrayError(err);
  return (
    <List.EmptyView
      title={info.title}
      description={info.description}
      icon={Icon.Warning}
      actions={
        <ActionPanel>
          {info.primaryFix === "hub" ? (
            <Action
              title="Open T3 Omnitrix Jetray Settings"
              icon={Icon.Gear}
              onAction={() => open("t3omnitrix://hub")}
            />
          ) : null}
          {onRetry ? (
            <Action title="Retry Connection" icon={Icon.ArrowClockwise} onAction={onRetry} />
          ) : null}
          <Action
            title="Open Jetray Preferences"
            icon={Icon.Key}
            onAction={openExtensionPreferences}
          />
          <Action
            title="Open T3 Omnitrix Settings Hub"
            icon={Icon.Window}
            onAction={() => open("t3omnitrix://hub")}
          />
        </ActionPanel>
      }
    />
  );
}

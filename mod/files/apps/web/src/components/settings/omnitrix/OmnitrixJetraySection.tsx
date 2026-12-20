import type { DesktopOmnitrixOverlayStatus } from "@t3tools/contracts";
import {
  CameraIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  Link2Icon,
  Unlink2Icon,
  AlertCircleIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../ui/button";

const JETRAY_CAPABILITIES = [
  { name: "Capture & Send", hint: "Region / Window / Markup → any thread" },
  { name: "Triage Threads", hint: "Approve, Deny, Reply, Stop & Archive" },
  { name: "Prompt T3", hint: "Catalog models, Plan mode & attachments" },
  { name: "Ask Selection", hint: "Grab highlighted text anywhere" },
  { name: "PRs & Quotas", hint: "Live CI dots & provider usage" },
  { name: "@jetray AI", hint: "Reply, approve, stop & capture tools" },
] as const;

interface OmnitrixJetraySectionProps {
  readonly raycastInstalled: boolean;
  readonly overlayStatus: DesktopOmnitrixOverlayStatus | null;
  readonly onCheckRaycast: () => Promise<boolean | null>;
}

/** Link or unlink Raycast. Linking writes a local token file; unlinking deletes it. */
export function OmnitrixJetrayLinkButton({
  overlayStatus,
  busy,
  onLink,
  onUnlink,
}: {
  readonly overlayStatus: DesktopOmnitrixOverlayStatus | null;
  readonly busy: boolean;
  readonly onLink: () => void;
  readonly onUnlink: () => void;
}) {
  const canLink = typeof window.desktopBridge?.omnitrix?.linkJetray === "function";
  if (!canLink) return null;
  return overlayStatus?.jetrayLinked ? (
    <Button size="sm" variant="outline" disabled={busy} onClick={onUnlink}>
      <Unlink2Icon className="me-1.5 size-3.5" />
      Unlink
    </Button>
  ) : (
    <button
      type="button"
      disabled={busy}
      onClick={onLink}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-rose-700 px-2.5 text-xs font-semibold text-white hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 disabled:opacity-60"
    >
      <Link2Icon className="size-3.5" />
      {busy ? "Linking..." : "Link Raycast"}
    </button>
  );
}

/** Jetray status, manual token fallback and the commands it adds. The link button lives in the card. */
export function OmnitrixJetraySection({
  raycastInstalled,
  overlayStatus,
  onCheckRaycast,
}: OmnitrixJetraySectionProps) {
  const [copiedAccessToken, setCopiedAccessToken] = useState(false);
  const [copiedFallbackToken, setCopiedFallbackToken] = useState(false);
  const [revealedAccessToken, setRevealedAccessToken] = useState<string | null>(null);
  const [accessTokenBusy, setAccessTokenBusy] = useState(false);
  const [linkTest, setLinkTest] = useState("");
  const [checkingRaycast, setCheckingRaycast] = useState(false);
  const [raycastCheck, setRaycastCheck] = useState("");

  const canReadAccessToken =
    typeof window.desktopBridge?.getLocalEnvironmentBearerToken === "function";
  const jetrayLinked = Boolean(overlayStatus?.jetrayLinked);
  const protocolRegistered = Boolean(overlayStatus?.protocolRegistered);
  const checkRaycast = async () => {
    setCheckingRaycast(true);
    setRaycastCheck("");
    try {
      const found = await onCheckRaycast();
      setRaycastCheck(
        found === null
          ? "Couldn’t check this Mac. Reconnect to T3 and try again."
          : found
            ? "Raycast detected. Continue with Jetray setup."
            : "Raycast still isn’t detected. Move it to Applications, then check again.",
      );
    } catch {
      setRaycastCheck("Couldn’t check this Mac. Try again.");
    } finally {
      setCheckingRaycast(false);
    }
  };

  useEffect(() => {
    if (!revealedAccessToken) return;
    const timer = window.setTimeout(() => setRevealedAccessToken(null), 30_000);
    return () => window.clearTimeout(timer);
  }, [revealedAccessToken]);

  const readAccessToken = async (): Promise<string | null> => {
    const bridge = window.desktopBridge;
    if (typeof bridge?.getLocalEnvironmentBearerToken !== "function") return null;
    try {
      const token = await bridge.getLocalEnvironmentBearerToken();
      return token.trim() ? token : null;
    } catch {
      return null;
    }
  };

  const copyAccessToken = () => {
    if (!canReadAccessToken || accessTokenBusy) return;
    setAccessTokenBusy(true);
    void (async () => {
      const token = await readAccessToken();
      if (!token) {
        setAccessTokenBusy(false);
        return;
      }
      if (!navigator.clipboard) {
        setRevealedAccessToken(token);
        setAccessTokenBusy(false);
        return;
      }
      try {
        await navigator.clipboard.writeText(token);
        setCopiedAccessToken(true);
        window.setTimeout(() => setCopiedAccessToken(false), 2000);
      } catch {
        setRevealedAccessToken(token);
      }
      setAccessTokenBusy(false);
    })();
  };

  const toggleAccessTokenReveal = () => {
    if (revealedAccessToken) {
      setRevealedAccessToken(null);
      return;
    }
    void (async () => {
      const token = await readAccessToken();
      if (token) setRevealedAccessToken(token);
    })();
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-3">
        <h4 className="text-sm font-semibold">
          {!raycastInstalled
            ? "Get Raycast"
            : !jetrayLinked
              ? "Set up Jetray"
              : "Try a Raycast command"}
        </h4>
        <p className="mt-1 text-muted-foreground">
          {!raycastInstalled
            ? "Raycast is a keyboard launcher for apps and commands. Jetray is an optional extension that lets you check T3 threads and send screenshots from Raycast."
            : !jetrayLinked
              ? "Install the Jetray extension using its source setup guide. Then choose Link Raycast here to connect it to this T3 environment."
              : "Open Raycast and search for Triage T3 Threads. If you don’t see the command, finish installing the Jetray extension from the setup guide."}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!raycastInstalled ? (
            <>
              <Button
                size="sm"
                variant="outline"
                render={
                  <a href="https://www.raycast.com/download" target="_blank" rel="noreferrer" />
                }
              >
                Download Raycast
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={checkingRaycast}
                onClick={() => void checkRaycast()}
              >
                {checkingRaycast ? "Checking…" : "Check again"}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              render={
                <a
                  href="https://github.com/TeddyBearies/t3-omnitrix/blob/main/README.md#L94-L103"
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              Jetray setup guide
            </Button>
          )}
        </div>
        {raycastCheck ? (
          <p role="status" className="mt-2 text-muted-foreground">
            {raycastCheck}
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-2 text-xs">
          {raycastInstalled ? (
            <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
          ) : (
            <AlertCircleIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0">
            <div className="font-medium text-foreground">Raycast</div>
            <div className="truncate text-[10.5px] text-muted-foreground">
              {raycastInstalled ? "Installed on this machine" : "Not detected yet"}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-2 text-xs">
          {jetrayLinked ? (
            <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
          ) : (
            <AlertCircleIcon className="size-4 shrink-0 text-amber-500" />
          )}
          <div className="min-w-0">
            <div className="font-medium text-foreground">Linked</div>
            <div className="truncate text-[10.5px] text-muted-foreground">
              {jetrayLinked ? "Connected to this T3 environment" : "Link after installing Jetray"}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-2 text-xs">
          {protocolRegistered ? (
            <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
          ) : (
            <AlertCircleIcon className="size-4 shrink-0 text-amber-500" />
          )}
          <div className="min-w-0">
            <div className="font-medium text-foreground">Deep links</div>
            <div className="truncate font-mono text-[10px] text-muted-foreground">
              {protocolRegistered ? "Can open Omnitrix" : "Reopen Omnitrix to activate"}
            </div>
          </div>
        </div>
      </div>

      {protocolRegistered && window.desktopBridge?.omnitrix?.testJetrayLink ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              void window.desktopBridge?.omnitrix?.testJetrayLink?.().then(
                (opened) => {
                  setLinkTest(
                    opened
                      ? "macOS opened the Omnitrix link."
                      : "Link unavailable. Reopen T3 Omnitrix and try again.",
                  );
                },
                () =>
                  setLinkTest("macOS couldn’t open the link. Reopen T3 Omnitrix and try again."),
              );
            }}
          >
            Test deep link
          </Button>
          <span role="status" className="text-muted-foreground">
            {linkTest}
          </span>
        </div>
      ) : null}
      <details className="border-t border-border/60 pt-3">
        <summary className="mb-2 cursor-pointer font-medium text-foreground">Manual setup</summary>
        {canReadAccessToken ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              Access token (manual setup)
            </span>
            <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-2 py-1">
              <code className="min-w-0 max-w-[240px] truncate font-mono text-[11px] text-foreground">
                {revealedAccessToken ?? "••••••••••••••"}
              </code>
              <button
                type="button"
                onClick={toggleAccessTokenReveal}
                aria-label={revealedAccessToken ? "Hide access token" : "Reveal access token"}
                className="rounded border border-border/70 p-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
              >
                {revealedAccessToken ? (
                  <EyeOffIcon className="size-3.5" />
                ) : (
                  <EyeIcon className="size-3.5" />
                )}
              </button>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={accessTokenBusy}
              onClick={copyAccessToken}
            >
              {copiedAccessToken ? (
                <CheckIcon className="size-3 text-emerald-500" />
              ) : (
                <CopyIcon className="size-3" />
              )}
              {copiedAccessToken ? "Copied" : "Copy"}
            </Button>
            <span className="text-[10px] text-muted-foreground">
              Hides after 30s. Never logged or put in URLs.
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              Access Token (CLI)
            </span>
            <code className="rounded-lg border border-border/70 bg-background/70 px-2 py-1 font-mono text-[10px] text-foreground">
              t3 auth session issue --ttl 365d --label Jetray --token-only
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(
                  "t3 auth session issue --ttl 365d --label Jetray --token-only",
                );
                setCopiedFallbackToken(true);
                window.setTimeout(() => setCopiedFallbackToken(false), 2000);
              }}
            >
              {copiedFallbackToken ? "Copied" : "Copy"}
            </Button>
          </div>
        )}
      </details>

      {/* What You Can Do Strip */}
      <div className="border-t border-border/60 pt-3">
        <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
          <CameraIcon className="size-3 text-rose-400" />
          What Jetray adds to Raycast
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {JETRAY_CAPABILITIES.map((cap) => (
            <div
              key={cap.name}
              className="rounded-lg border border-border/60 bg-background/40 px-2.5 py-1.5"
            >
              <div className="text-[11px] font-semibold text-foreground">{cap.name}</div>
              <div className="text-[10px] text-muted-foreground">{cap.hint}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

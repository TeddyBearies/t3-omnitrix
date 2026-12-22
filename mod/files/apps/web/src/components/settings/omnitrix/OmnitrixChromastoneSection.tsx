import type {
  DesktopOmnitrixChromastoneResult,
  DesktopOmnitrixChromastoneStatus,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckCircle2Icon, ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "../../ui/button";

function Step({
  number,
  title,
  done = false,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly done?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      {done ? (
        <CheckCircle2Icon className="size-5 shrink-0 text-success" />
      ) : (
        // cut like the logo's crystals
        <span className="flex size-5 shrink-0 items-center justify-center bg-chromastone/18 text-2xs font-semibold text-chromastone-foreground [clip-path:polygon(50%_0,93%_25%,93%_75%,50%_100%,7%_75%,7%_25%)]">
          {number}
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <h4 className="text-sm leading-5 font-semibold text-foreground">{title}</h4>
        {children}
      </div>
    </li>
  );
}

/** Set the Chrome extension up in one press, then the two things only Chrome lets you do by hand. */
export function OmnitrixChromastoneSection() {
  const gt = useGT();
  const bridge = window.desktopBridge?.omnitrix?.chromastone;
  const [status, setStatus] = useState<DesktopOmnitrixChromastoneStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);

  const run = async (call: () => Promise<DesktopOmnitrixChromastoneResult>) => {
    setError("");
    setBusy(true);
    try {
      const result = await call();
      if (result.ok) setStatus(result.status);
      else setError(result.error);
      return result.ok;
    } catch {
      setError(gt("That didn’t work. Try again."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what is installed on disk, outside React
  useEffect(() => {
    void bridge?.status().then(
      (result) => {
        if (result.ok) setStatus(result.status);
        else setError(result.error);
      },
      () => setReadFailed(true),
    );
  }, [bridge]);

  const copyPath = (folder: string) => {
    void navigator.clipboard?.writeText(folder).then(
      () => setNote(gt("Folder path copied.")),
      () => setError(gt("Couldn’t copy. Select the text and copy it yourself.")),
    );
  };

  if (!bridge) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>Open the T3 Omnitrix desktop app on your Mac to install Chromastone.</T>
      </p>
    );
  }

  const installed = status?.installed ?? false;
  const current = installed && !status?.updateAvailable;
  const chrome = status?.chromeInstalled ?? false;

  /** Copy the folder, then put Chrome and Finder where the next step needs them. */
  const setUp = async () => {
    setNote("");
    if (!(await run(bridge.install))) return;
    if (!chrome) return setNote(gt("Copied. Get Google Chrome to continue."));
    // Finder last, so the folder to drag is in front.
    if (!(await run(() => bridge.openChrome("extensions")))) return;
    if (await run(bridge.reveal)) setNote(gt("Chrome and Finder are open. Continue with step 2."));
  };

  const update = async () => {
    setNote("");
    if (!(await run(bridge.install))) return;
    if (chrome && !(await run(() => bridge.openChrome("extensions")))) return;
    setNote(gt("Updated. Press the round arrow on Chromastone’s card in Chrome."));
  };

  return (
    <div className="space-y-3 text-xs text-muted-foreground">
      <ol className="space-y-4">
        <Step number={1} title={gt("Set it up")} done={current}>
          <p>
            <T>
              One press copies Chromastone onto this Mac, opens Chrome’s extensions page and shows
              the folder in Finder. Nothing is downloaded.
            </T>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={current ? "outline" : "default"}
              disabled={busy || !status}
              onClick={() => void (status?.updateAvailable ? update() : setUp())}
            >
              {status?.updateAvailable
                ? gt("Update")
                : installed
                  ? gt("Set up again")
                  : gt("Set up Chromastone")}
            </Button>
            {status ? (
              <span>
                {status.updateAvailable
                  ? gt("A newer copy is ready.")
                  : installed
                    ? gt("Version {version} installed.", { version: status.version })
                    : gt("Version {version}.", { version: status.version })}
              </span>
            ) : null}
          </div>
          {status && !status.chromeInstalled ? (
            <p>
              <T>
                Google Chrome isn’t in Applications.{" "}
                <a
                  className="underline"
                  href="https://www.google.com/chrome/"
                  target="_blank"
                  rel="noreferrer"
                >
                  Get Chrome
                </a>
              </T>
            </p>
          ) : null}
        </Step>

        <Step number={2} title={gt("Drag the folder into Chrome")}>
          <p>
            <T>
              In Chrome, switch on <b>Developer mode</b> at the top right. Then drag the{" "}
              <b>chromastone</b> folder from Finder onto the page.
            </T>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !chrome}
              onClick={() => void run(() => bridge.openChrome("extensions"))}
            >
              <ExternalLinkIcon className="me-1.5 size-3.5" />
              <T>Open extensions page</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !installed}
              onClick={() => void run(bridge.reveal)}
            >
              <T>Show folder</T>
            </Button>
          </div>
        </Step>

        <Step number={3} title={gt("Pin it and try it")}>
          <p>
            <T>
              Click the puzzle icon in Chrome’s toolbar and pin Chromastone. Click it, check the
              groups, then press <b>Goop it</b>. <b>Undo</b> puts everything back.
            </T>
          </p>
        </Step>
      </ol>

      <p role="status" className="empty:hidden">
        {note}
      </p>
      {readFailed && !status ? (
        <p role="alert" className="text-destructive">
          <T>Couldn’t check this Mac. Reopen Connections to try again.</T>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}

      <details className="border-t border-border/60 pt-3">
        <summary className="cursor-pointer font-medium text-foreground">
          <T>Stuck? Shortcuts, updating and removing</T>
        </summary>
        <ul className="mt-2 list-disc space-y-1.5 ps-4">
          <li>
            <T>
              Dragging not working? Press <b>Load unpacked</b> in Chrome, then ⌘⇧G, paste the folder
              path and press Return twice.
            </T>{" "}
            <Button
              size="xs"
              variant="ghost"
              disabled={!installed}
              onClick={() => status && copyPath(status.folder)}
            >
              <T>Copy folder path</T>
            </Button>
          </li>
          <li>
            <T>⌥⇧U opens Chromastone and ⌥⇧G tidies the window at once.</T>{" "}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy || !chrome}
              onClick={() => void run(() => bridge.openChrome("shortcuts"))}
            >
              <T>Change shortcuts</T>
            </Button>
          </li>
          <li>
            <T>After Update, press the round arrow on Chromastone’s card in Chrome.</T>
          </li>
          <li>
            <T>To remove it, press Remove on Chromastone’s card in Chrome.</T>
          </li>
        </ul>
      </details>
    </div>
  );
}

import type {
  DesktopOmnitrixChromastoneResult,
  DesktopOmnitrixChromastoneStatus,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckCircle2Icon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "../../ui/button";

const EXTENSIONS_PAGE = "chrome://extensions";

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

/** Install the Chrome extension, then walk through loading and using it. */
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

  const copy = (text: string, copied: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => setNote(copied),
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

  return (
    <div className="space-y-3 text-xs text-muted-foreground">
      <ol className="space-y-4">
        <Step
          number={1}
          title={gt("Get the extension")}
          done={installed && !status?.updateAvailable}
        >
          <p>
            <T>Copies Chromastone onto this Mac. Nothing is downloaded.</T>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={installed && !status?.updateAvailable ? "outline" : "default"}
              disabled={busy || !status}
              onClick={() =>
                void run(bridge.install).then((ok) => {
                  if (ok) {
                    setNote(
                      installed
                        ? gt("Updated. Now press the reload arrow on Chromastone’s card in Chrome.")
                        : gt("Installed. Continue with step 2."),
                    );
                  }
                })
              }
            >
              {!installed
                ? gt("Install")
                : status?.updateAvailable
                  ? gt("Update")
                  : gt("Reinstall")}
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
        </Step>

        <Step number={2} title={gt("Open Chrome’s extensions page")}>
          <p>
            <T>
              Open Chrome, paste <code className="text-foreground">chrome://extensions</code> into
              the address bar, then switch on <b>Developer mode</b> at the top right.
            </T>
          </p>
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
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !status?.chromeInstalled}
            onClick={() => {
              copy(EXTENSIONS_PAGE, gt("Address copied."));
              void run(bridge.openChrome);
            }}
          >
            <CopyIcon className="me-1.5 size-3.5" />
            <T>Copy address and open Chrome</T>
          </Button>
        </Step>

        <Step number={3} title={gt("Drag the folder into Chrome")}>
          <p>
            <T>
              Drag the <b>chromastone</b> folder from Finder onto the extensions page. A Chromastone
              card appears.
            </T>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !installed}
              onClick={() => void run(bridge.reveal)}
            >
              <T>Show folder in Finder</T>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!installed}
              onClick={() => status && copy(status.folder, gt("Folder path copied."))}
            >
              <T>Copy folder path</T>
            </Button>
          </div>
          <p>
            <T>
              Dragging not working? Press <b>Load unpacked</b>, then ⌘⇧G, paste the folder path and
              press Return twice.
            </T>
          </p>
        </Step>

        <Step number={4} title={gt("Pin it and try it")}>
          <p>
            <T>
              Click the puzzle icon in Chrome’s toolbar and pin Chromastone. Press <b>⌥⇧U</b> to
              open it. You see the proposed groups first; <b>Goop it</b> applies them and{" "}
              <b>Undo</b> puts everything back.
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
          <T>Shortcuts, settings, updating and removing</T>
        </summary>
        <ul className="mt-2 list-disc space-y-1 ps-4">
          <li>
            <T>⌥⇧G tidies the current window at once, without a preview.</T>
          </li>
          <li>
            <T>
              Auto-tidy, duplicate tabs and the other options are behind the sliders icon in the
              popup.
            </T>
          </li>
          <li>
            <T>Change shortcuts at chrome://extensions/shortcuts.</T>
          </li>
          <li>
            <T>To update, press Update in step 1, then the reload arrow in Chrome.</T>
          </li>
          <li>
            <T>To remove it, press Remove on Chromastone’s card in Chrome.</T>
          </li>
        </ul>
      </details>
    </div>
  );
}

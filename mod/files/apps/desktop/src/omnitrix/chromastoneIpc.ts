// @effect-diagnostics nodeBuiltinImport:off
/** The desktop actions behind Settings → Omnitrix → Connections → Chromastone. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Electron from "electron";

import type { DesktopOmnitrixChromastoneResult } from "@t3tools/contracts";

import {
  chromastoneFolder,
  installChromastone,
  readChromastoneStatus,
} from "./chromastoneInstaller.ts";

const isChromeInstalled = () =>
  ["/Applications", NodePath.join(NodeOS.homedir(), "Applications")].some((dir) =>
    NodeFS.existsSync(NodePath.join(dir, "Google Chrome.app")),
  );

const status = () => readChromastoneStatus(NodeOS.homedir(), isChromeInstalled());

const openChrome = () =>
  new Promise<void>((resolve, reject) => {
    NodeChildProcess.execFile("/usr/bin/open", ["-a", "Google Chrome"], (error) =>
      error ? reject(error) : resolve(),
    );
  });

export function registerChromastoneIpc(
  isTrustedSender: (event: Electron.IpcMainInvokeEvent) => boolean,
): void {
  const handle = (channel: string, action: () => void | Promise<void>) => {
    Electron.ipcMain.removeHandler(channel);
    Electron.ipcMain.handle(channel, async (event): Promise<DesktopOmnitrixChromastoneResult> => {
      if (!isTrustedSender(event)) return { ok: false, error: "Untrusted caller" };
      try {
        await action();
        return { ok: true, status: status() };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    });
  };
  handle("omnitrix:chromastone-status", () => {});
  handle("omnitrix:chromastone-install", () => installChromastone(NodeOS.homedir()));
  handle("omnitrix:chromastone-reveal", () =>
    Electron.shell.showItemInFolder(chromastoneFolder(NodeOS.homedir())),
  );
  handle("omnitrix:chromastone-open-chrome", openChrome);
}

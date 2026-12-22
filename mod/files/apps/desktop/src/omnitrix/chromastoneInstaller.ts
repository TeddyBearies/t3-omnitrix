// @effect-diagnostics nodeBuiltinImport:off
/** Writes the bundled Chromastone extension to a stable folder that Chrome can load unpacked. */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import type { DesktopOmnitrixChromastoneStatus } from "@t3tools/contracts";

import { CHROMASTONE_BUNDLE, CHROMASTONE_VERSION } from "./chromastoneBundle.generated.ts";

/** Chrome ties an unpacked extension to its folder, so this path must not change between updates. */
export function chromastoneFolder(homeDir: string): string {
  return NodePath.join(homeDir, ".t3", "omnitrix", "extensions", "chromastone");
}

function bundledFiles(): ReadonlyArray<readonly [string, Buffer]> {
  const files = JSON.parse(
    NodeZlib.gunzipSync(Buffer.from(CHROMASTONE_BUNDLE, "base64")).toString("utf8"),
  ) as Record<string, string>;
  return Object.entries(files).map(([name, data]) => [name, Buffer.from(data, "base64")] as const);
}

export function readChromastoneStatus(
  homeDir: string,
  chromeInstalled: boolean,
): DesktopOmnitrixChromastoneStatus {
  const folder = chromastoneFolder(homeDir);
  const installed = NodeFS.existsSync(NodePath.join(folder, "manifest.json"));
  const updateAvailable =
    installed &&
    bundledFiles().some(([name, data]) => {
      const file = NodePath.join(folder, name);
      return !NodeFS.existsSync(file) || !NodeFS.readFileSync(file).equals(data);
    });
  return { folder, installed, updateAvailable, version: CHROMASTONE_VERSION, chromeInstalled };
}

/** Builds the new copy beside the old one, then swaps them, so a failure never leaves half a folder. */
export function installChromastone(homeDir: string): void {
  const folder = chromastoneFolder(homeDir);
  const next = `${folder}.next`;
  NodeFS.rmSync(next, { recursive: true, force: true });
  for (const [name, data] of bundledFiles()) {
    const file = NodePath.join(next, name);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, data);
  }
  NodeFS.rmSync(folder, { recursive: true, force: true });
  NodeFS.renameSync(next, folder);
}

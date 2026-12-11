import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getPreferenceValues } from "@raycast/api";
import { T3Client, T3Error } from "@t3-omnitrix/t3-core";

export interface JetrayPreferences {
  token?: string;
  origin?: string;
  defaultProject?: string;
  defaultMode?: "full-access" | "auto" | "auto-accept-edits" | "approval-required";
  annotateByDefault?: boolean;
}

export interface JetrayLinkFile {
  readonly origin?: string;
  readonly token?: string;
  readonly linkedAt?: string;
}

export const JETRAY_LINK_PATH = path.join(os.homedir(), ".t3", "jetray-link.json");

export function readJetrayLinkFile(): JetrayLinkFile | null {
  try {
    if (!fs.existsSync(JETRAY_LINK_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(JETRAY_LINK_PATH, "utf8")) as JetrayLinkFile;
    if (parsed && typeof parsed.token === "string" && parsed.token.trim().length > 0) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveLocalOrigin(override?: string): string {
  if (override?.trim()) return override.trim().replace(/\/$/, "");
  const link = readJetrayLinkFile();
  if (link?.origin?.trim()) return link.origin.trim().replace(/\/$/, "");
  try {
    const rtPath = path.join(os.homedir(), ".t3", "userdata", "server-runtime.json");
    const parsed = JSON.parse(fs.readFileSync(rtPath, "utf8")) as {
      origin?: string;
      host?: string;
      port?: number;
    };
    if (parsed.origin) return parsed.origin.replace(/\/$/, "");
    if (parsed.host && parsed.port) return `http://${parsed.host}:${parsed.port}`;
  } catch {
    // fallback to default local port
  }
  return "http://127.0.0.1:3773";
}

export function resolveJetrayToken(prefToken?: string): {
  readonly token: string;
  readonly source: "linked" | "preference" | "none";
} {
  if (prefToken?.trim()) {
    return { token: prefToken.trim(), source: "preference" };
  }
  const link = readJetrayLinkFile();
  if (link?.token?.trim()) {
    return { token: link.token.trim(), source: "linked" };
  }
  return { token: "", source: "none" };
}

export function createJetrayClient(): T3Client {
  const prefs = getPreferenceValues<JetrayPreferences>();
  const { token } = resolveJetrayToken(prefs.token);
  if (!token) {
    throw new T3Error(
      "unauthorized",
      "No T3 Code access token found. Click 'Link Raycast' in T3 Omnitrix Settings → Omnitrix → Jetray, or paste a token in Raycast Preferences.",
    );
  }
  return new T3Client({
    id: "local",
    origin: resolveLocalOrigin(prefs.origin),
    token,
  });
}

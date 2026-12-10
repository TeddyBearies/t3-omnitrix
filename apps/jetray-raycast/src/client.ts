import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getPreferenceValues } from "@raycast/api";
import { T3Client } from "@t3-omnitrix/t3-core";

interface JetrayPreferences {
  token: string;
  origin?: string;
}

export function resolveLocalOrigin(override?: string): string {
  if (override?.trim()) return override.trim().replace(/\/$/, "");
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

export function createJetrayClient(): T3Client {
  const prefs = getPreferenceValues<JetrayPreferences>();
  return new T3Client({
    id: "local",
    origin: resolveLocalOrigin(prefs.origin),
    token: prefs.token,
  });
}

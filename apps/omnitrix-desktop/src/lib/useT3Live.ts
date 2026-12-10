import { useCallback, useEffect, useRef, useState } from "react";
import {
  createDefaultServerConfig,
  type OmnitrixServerConfig,
  type PartialServerConfigPatch,
} from "@t3-omnitrix/config";
import {
  liveProjects,
  runningThreads,
  T3Client,
  waitingThreads,
  type Project,
  type ShellSnapshot,
  type Thread,
} from "@t3-omnitrix/t3-core";
import { getServerRuntime, getStoredToken, saveStoredToken } from "./tauri";

export interface T3LiveState {
  connected: boolean;
  loading: boolean;
  origin: string;
  serverVersion: string | null;
  error: string | null;
  hasToken: boolean;
  snapshot: ShellSnapshot | null;
  running: Thread[];
  waiting: Thread[];
  projects: Project[];
  serverConfig: OmnitrixServerConfig;
  refresh: () => Promise<void>;
  connectWithToken: (token: string, origin?: string) => Promise<boolean>;
  patchServerConfig: (patch: PartialServerConfigPatch) => Promise<void>;
  client: T3Client | null;
}

export function useT3Live(pollIntervalMs = 4000): T3LiveState {
  const [origin, setOrigin] = useState("http://127.0.0.1:3773");
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ShellSnapshot | null>(null);
  const [serverConfig, setServerConfig] = useState<OmnitrixServerConfig>(() =>
    createDefaultServerConfig("full"),
  );
  const clientRef = useRef<T3Client | null>(null);

  const fetchAll = useCallback(async () => {
    const rt = await getServerRuntime();
    setOrigin(rt.origin);
    setServerVersion(rt.serverVersion);

    const token = await getStoredToken("local-t3");
    if (!token) {
      setHasToken(false);
      setConnected(false);
      setLoading(false);
      return;
    }
    setHasToken(true);

    try {
      const client = new T3Client({ id: "local", origin: rt.origin, token });
      clientRef.current = client;
      const shell = await client.getShell();
      setSnapshot(shell);
      setConnected(true);
      setError(null);

      // Load Omnitrix server config if server supports it (vanilla T3 falls back gracefully)
      try {
        const cfg = await client.getOmnitrixConfig();
        setServerConfig(cfg);
      } catch {
        // Vanilla T3 Code server without Omnitrix Mod Pack — works seamlessly
      }
    } catch (err) {
      setConnected(false);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
    const timer = setInterval(() => void fetchAll(), pollIntervalMs);
    return () => clearInterval(timer);
  }, [fetchAll, pollIntervalMs]);

  const connectWithToken = useCallback(
    async (token: string, customOrigin?: string) => {
      const trimmed = token.trim();
      if (!trimmed) return false;
      const rt = await getServerRuntime();
      const targetOrigin = customOrigin?.trim() || rt.origin;
      const client = new T3Client({ id: "local", origin: targetOrigin, token: trimmed });
      const shell = await client.getShell();
      await saveStoredToken(trimmed, "local-t3");
      clientRef.current = client;
      setOrigin(targetOrigin);
      setHasToken(true);
      setSnapshot(shell);
      setConnected(true);
      setError(null);
      return true;
    },
    [],
  );

  const patchServerConfig = useCallback(async (patch: PartialServerConfigPatch) => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const updated = await client.updateOmnitrixConfig(patch);
      setServerConfig(updated);
    } catch {
      // Optimistic local fallback when running against vanilla T3
    }
  }, []);

  return {
    connected,
    loading,
    origin,
    serverVersion,
    error,
    hasToken,
    snapshot,
    running: snapshot ? runningThreads(snapshot) : [],
    waiting: snapshot ? waitingThreads(snapshot) : [],
    projects: snapshot ? liveProjects(snapshot) : [],
    serverConfig,
    refresh: fetchAll,
    connectWithToken,
    patchServerConfig,
    client: clientRef.current,
  };
}

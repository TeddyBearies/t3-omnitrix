import { useCallback, useEffect, useState } from "react";
import {
  liveProjects,
  runningThreads,
  waitingThreads,
  type ModelSelection,
  type Project,
  type ProviderInstanceEntry,
  type ShellSnapshot,
  type Thread,
} from "@t3-omnitrix/t3-core";
import { createJetrayClient } from "./client";

export interface CatalogModelChoice {
  readonly key: string;
  readonly label: string;
  readonly selection: ModelSelection;
}

export function flattenProviderModels(providers: ProviderInstanceEntry[]): CatalogModelChoice[] {
  const out: CatalogModelChoice[] = [];
  const seen = new Set<string>();
  for (const p of providers) {
    if (p.enabled === false) continue;
    const providerLabel = p.displayName || p.driver;
    for (const m of p.models ?? []) {
      const key = `${p.instanceId}::${m.slug}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        label: `${providerLabel} · ${m.name || m.slug}`,
        selection: { instanceId: p.instanceId, model: m.slug },
      });
    }
  }
  return out;
}

export function useThreads(options?: { readonly pollMs?: number; readonly loadCatalog?: boolean }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [shell, setShell] = useState<ShellSnapshot | null>(null);
  const [waiting, setWaiting] = useState<Thread[]>([]);
  const [running, setRunning] = useState<Thread[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [catalogModels, setCatalogModels] = useState<CatalogModelChoice[]>([]);

  const refresh = useCallback(async () => {
    try {
      const client = createJetrayClient();
      const snap = await client.getShell();
      setShell(snap);
      setWaiting(waitingThreads(snap));
      setRunning(runningThreads(snap));
      setProjects(liveProjects(snap));
      setError(null);

      if (options?.loadCatalog) {
        try {
          const cfg = await client.getServerConfig();
          setCatalogModels(flattenProviderModels(cfg.providers ?? []));
        } catch {
          // Catalog fallback handled by project defaults
        }
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [options?.loadCatalog]);

  useEffect(() => {
    void refresh();
    if (!options?.pollMs) return;
    const timer = setInterval(() => {
      void refresh();
    }, options.pollMs);
    return () => clearInterval(timer);
  }, [refresh, options?.pollMs]);

  return {
    loading,
    error,
    shell,
    waiting,
    running,
    projects,
    catalogModels,
    refresh,
  };
}

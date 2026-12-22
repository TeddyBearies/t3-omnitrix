import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CachedLocatorFeature } from "../types.ts";

export interface PlanCacheEntry {
  readonly type: "plan";
  readonly prompt: string;
  readonly route: string;
  readonly actions: ReadonlyArray<{
    readonly actionType: string;
    readonly targetPrompt?: string;
    readonly value?: string;
  }>;
  readonly updatedAt: number;
}

export interface LocateCacheEntry {
  readonly type: "locate";
  readonly prompt: string;
  readonly route: string;
  readonly feature: CachedLocatorFeature;
  readonly updatedAt: number;
}

export type TaskCacheEntry = PlanCacheEntry | LocateCacheEntry;

interface PersistedCacheFile {
  readonly version: 2;
  readonly entries: TaskCacheEntry[];
}

export interface CacheMatch<T extends TaskCacheEntry> {
  readonly entry: T;
  readonly index: number;
}

/**
 * Dual-level `TaskCache` ported from Midscene's `task-cache.ts` and upgraded from
 * XPath-only caching to hybrid semantic locators (`testId`, `role`+`accessibleName`,
 * `playwrightLocator`, and `xpaths` fallback).
 *
 * Preserves Midscene's two key invariants:
 * - `consumedCacheIndices`: repeated prompts like "Click Next" consume distinct entries
 *   in order instead of looping on entry #0.
 * - `staleCacheIndices`: when a cached locator misses at runtime, the subsequent AI
 *   re-locate overwrites ONLY the stale index in place rather than appending bloat.
 */
export class TaskCache {
  private readonly cachePath: string | undefined;
  private readonly entries: TaskCacheEntry[] = [];
  private readonly consumedCacheIndices = new Set<number>();
  private readonly staleCacheIndices = new Map<string, number>();

  constructor(cachePath?: string) {
    this.cachePath = cachePath;
    if (cachePath && existsSync(cachePath)) {
      try {
        const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as PersistedCacheFile;
        if (parsed?.version === 2 && Array.isArray(parsed.entries)) {
          this.entries.push(...parsed.entries);
        }
      } catch {
        // Ignore corrupt cache file and start clean
      }
    }
  }

  private matchKey(type: "plan" | "locate", route: string, prompt: string): string {
    return `${type}::${route.trim().toLowerCase()}::${prompt.trim().toLowerCase()}`;
  }

  resetSessionConsumption(): void {
    this.consumedCacheIndices.clear();
    this.staleCacheIndices.clear();
  }

  matchPlan(route: string, prompt: string): CacheMatch<PlanCacheEntry> | null {
    const key = this.matchKey("plan", route, prompt);
    for (let i = 0; i < this.entries.length; i++) {
      if (this.consumedCacheIndices.has(i)) continue;
      const entry = this.entries[i]!;
      if (entry.type === "plan" && this.matchKey("plan", entry.route, entry.prompt) === key) {
        this.consumedCacheIndices.add(i);
        return { entry, index: i };
      }
    }
    return null;
  }

  matchLocate(route: string, prompt: string): CacheMatch<LocateCacheEntry> | null {
    const key = this.matchKey("locate", route, prompt);
    for (let i = 0; i < this.entries.length; i++) {
      if (this.consumedCacheIndices.has(i)) continue;
      const entry = this.entries[i]!;
      if (entry.type === "locate" && this.matchKey("locate", entry.route, entry.prompt) === key) {
        this.consumedCacheIndices.add(i);
        return { entry, index: i };
      }
    }
    return null;
  }

  markStale(type: "plan" | "locate", route: string, prompt: string, index: number): void {
    this.staleCacheIndices.set(this.matchKey(type, route, prompt), index);
  }

  saveLocate(route: string, prompt: string, feature: CachedLocatorFeature): number {
    const key = this.matchKey("locate", route, prompt);
    const entry: LocateCacheEntry = {
      type: "locate",
      route,
      prompt,
      feature,
      updatedAt: Date.now(),
    };
    const staleIdx = this.staleCacheIndices.get(key);
    if (staleIdx !== undefined && staleIdx >= 0 && staleIdx < this.entries.length) {
      this.entries[staleIdx] = entry;
      this.staleCacheIndices.delete(key);
      this.consumedCacheIndices.add(staleIdx);
      this.flush();
      return staleIdx;
    }
    const idx = this.entries.length;
    this.entries.push(entry);
    this.consumedCacheIndices.add(idx);
    this.flush();
    return idx;
  }

  savePlan(
    route: string,
    prompt: string,
    actions: PlanCacheEntry["actions"],
  ): number {
    const key = this.matchKey("plan", route, prompt);
    const entry: PlanCacheEntry = {
      type: "plan",
      route,
      prompt,
      actions,
      updatedAt: Date.now(),
    };
    const staleIdx = this.staleCacheIndices.get(key);
    if (staleIdx !== undefined && staleIdx >= 0 && staleIdx < this.entries.length) {
      this.entries[staleIdx] = entry;
      this.staleCacheIndices.delete(key);
      this.consumedCacheIndices.add(staleIdx);
      this.flush();
      return staleIdx;
    }
    const idx = this.entries.length;
    this.entries.push(entry);
    this.consumedCacheIndices.add(idx);
    this.flush();
    return idx;
  }

  getAllEntries(): ReadonlyArray<TaskCacheEntry> {
    return this.entries;
  }

  private flush(): void {
    if (!this.cachePath) return;
    try {
      mkdirSync(dirname(this.cachePath), { recursive: true, mode: 0o700 });
      const payload: PersistedCacheFile = {
        version: 2,
        entries: this.entries.slice(-250),
      };
      writeFileSync(this.cachePath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    } catch {
      // Cache persistence is best-effort
    }
  }
}

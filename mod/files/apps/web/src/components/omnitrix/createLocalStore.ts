import { useSyncExternalStore } from "react";

export interface LocalStore<T> {
  readonly read: () => T;
  readonly commit: (next: T) => T;
  readonly subscribe: (listener: () => void) => () => void;
  readonly useStore: () => T;
}

function getSafeLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createLocalStore<T>(options: {
  readonly storageKey: string;
  readonly fallback: T;
  readonly normalize: (raw: unknown) => T;
}): LocalStore<T> {
  const listeners = new Set<() => void>();
  let cachedStorage: Storage | null | undefined;
  let cachedRaw: string | null = null;
  let cachedSnapshot: T = options.fallback;

  const read = (): T => {
    const storage = getSafeLocalStorage();
    if (!storage) return options.fallback;
    let raw: string | null;
    try {
      raw = storage.getItem(options.storageKey);
    } catch {
      return options.fallback;
    }
    if (storage === cachedStorage && raw === cachedRaw) {
      return cachedSnapshot;
    }
    if (raw === null) {
      cachedStorage = storage;
      cachedRaw = raw;
      cachedSnapshot = options.fallback;
      return options.fallback;
    }
    try {
      const parsed = options.normalize(JSON.parse(raw));
      cachedStorage = storage;
      cachedRaw = raw;
      cachedSnapshot = parsed;
      return parsed;
    } catch {
      cachedStorage = storage;
      cachedRaw = raw;
      cachedSnapshot = options.fallback;
      return options.fallback;
    }
  };

  const commit = (next: T): T => {
    const normalized = options.normalize(next);
    const storage = getSafeLocalStorage();
    let raw: string | null = null;
    if (storage) {
      try {
        raw = JSON.stringify(normalized);
        storage.setItem(options.storageKey, raw);
      } catch {
        raw = null;
      }
    }
    cachedStorage = storage;
    cachedRaw = raw;
    cachedSnapshot = normalized;
    for (const listener of listeners) listener();
    return normalized;
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const useStore = (): T => useSyncExternalStore(subscribe, read, () => options.fallback);

  return { read, commit, subscribe, useStore };
}

export interface WatchAnchorCenter {
  readonly right: number;
  readonly bottom: number;
}

const DEFAULT_ANCHOR: WatchAnchorCenter = { right: 52, bottom: 52 };

export function readWatchAnchor(storageKey: string): WatchAnchorCenter {
  const storage = getSafeLocalStorage();
  if (!storage || typeof window === "undefined") return DEFAULT_ANCHOR;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return DEFAULT_ANCHOR;
    const parsed = JSON.parse(raw) as Partial<WatchAnchorCenter>;
    if (typeof parsed.right === "number" && typeof parsed.bottom === "number") {
      return {
        right: Math.max(42, Math.min(window.innerWidth - 42, parsed.right)),
        bottom: Math.max(42, Math.min(window.innerHeight - 42, parsed.bottom)),
      };
    }
  } catch {
    return DEFAULT_ANCHOR;
  }
  return DEFAULT_ANCHOR;
}

export function writeWatchAnchor(storageKey: string, anchor: WatchAnchorCenter): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKey, JSON.stringify(anchor));
  } catch {
    // Ignore storage quota or privacy-mode errors gracefully.
  }
}

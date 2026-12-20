import { useSyncExternalStore } from "react";

export type EnhancePromptCreativity = "low" | "medium" | "high";
export type EnhancePromptStyle = "default" | "concise" | "technical" | "design";

export interface EnhancePromptSettings {
  readonly preferredInstanceId: string | null;
  readonly preferredModel: string | null;
  readonly creativity: EnhancePromptCreativity;
  readonly style: EnhancePromptStyle;
  readonly includeContext: boolean;
  readonly allowFallback: boolean;
  readonly customInstructions: string;
}

const STORAGE_KEY = "t3.enhancePromptConfig.v1";
const LEGACY_CREATIVITY_KEY = "t3.enhancePromptCreativity";
const LEGACY_CONTEXT_KEY = "t3.enhancePromptUseContext";

export const DEFAULT_ENHANCE_PROMPT_SETTINGS: EnhancePromptSettings = {
  preferredInstanceId: null,
  preferredModel: null,
  creativity: "medium",
  style: "default",
  includeContext: true,
  allowFallback: true,
  customInstructions: "",
};

const listeners = new Set<() => void>();
let cachedSnapshot: EnhancePromptSettings | null = null;

function isCreativity(value: unknown): value is EnhancePromptCreativity {
  return value === "low" || value === "medium" || value === "high";
}

function isStyle(value: unknown): value is EnhancePromptStyle {
  return value === "default" || value === "concise" || value === "technical" || value === "design";
}

function readFromStorage(): EnhancePromptSettings {
  if (typeof window === "undefined") return DEFAULT_ENHANCE_PROMPT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        preferredInstanceId:
          typeof parsed["preferredInstanceId"] === "string" &&
          parsed["preferredInstanceId"].trim().length > 0
            ? parsed["preferredInstanceId"].trim()
            : null,
        preferredModel:
          typeof parsed["preferredModel"] === "string" && parsed["preferredModel"].trim().length > 0
            ? parsed["preferredModel"].trim()
            : null,
        creativity: isCreativity(parsed["creativity"])
          ? parsed["creativity"]
          : DEFAULT_ENHANCE_PROMPT_SETTINGS.creativity,
        style: isStyle(parsed["style"]) ? parsed["style"] : DEFAULT_ENHANCE_PROMPT_SETTINGS.style,
        includeContext:
          typeof parsed["includeContext"] === "boolean"
            ? parsed["includeContext"]
            : typeof parsed["useContext"] === "boolean"
              ? parsed["useContext"]
              : DEFAULT_ENHANCE_PROMPT_SETTINGS.includeContext,
        allowFallback:
          typeof parsed["allowFallback"] === "boolean"
            ? parsed["allowFallback"]
            : DEFAULT_ENHANCE_PROMPT_SETTINGS.allowFallback,
        customInstructions:
          typeof parsed["customInstructions"] === "string"
            ? parsed["customInstructions"].slice(0, 1500)
            : "",
      };
    }

    // Migrate legacy keys seamlessly on first read
    const legacyCreativity = window.localStorage.getItem(LEGACY_CREATIVITY_KEY);
    const legacyContext = window.localStorage.getItem(LEGACY_CONTEXT_KEY);
    return {
      ...DEFAULT_ENHANCE_PROMPT_SETTINGS,
      ...(isCreativity(legacyCreativity) ? { creativity: legacyCreativity } : {}),
      ...(legacyContext === "false" ? { includeContext: false } : {}),
    };
  } catch {
    return DEFAULT_ENHANCE_PROMPT_SETTINGS;
  }
}

export function readEnhancePromptSettings(): EnhancePromptSettings {
  cachedSnapshot ??= readFromStorage();
  return cachedSnapshot;
}

function writeSnapshot(next: EnhancePromptSettings): void {
  cachedSnapshot = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.localStorage.setItem(LEGACY_CREATIVITY_KEY, next.creativity);
      window.localStorage.setItem(LEGACY_CONTEXT_KEY, String(next.includeContext));
    } catch {
      // ignore storage quota errors
    }
  }
  for (const listener of listeners) listener();
}

export function updateEnhancePromptSettings(patch: Partial<EnhancePromptSettings>): void {
  const current = readEnhancePromptSettings();
  const next: EnhancePromptSettings = {
    preferredInstanceId:
      patch.preferredInstanceId !== undefined
        ? patch.preferredInstanceId
        : current.preferredInstanceId,
    preferredModel:
      patch.preferredModel !== undefined ? patch.preferredModel : current.preferredModel,
    creativity: patch.creativity ?? current.creativity,
    style: patch.style ?? current.style,
    includeContext: patch.includeContext ?? current.includeContext,
    allowFallback: patch.allowFallback ?? current.allowFallback,
    customInstructions:
      patch.customInstructions !== undefined
        ? patch.customInstructions.slice(0, 1500)
        : current.customInstructions,
  };
  writeSnapshot(next);
}

export function resetEnhancePromptSettings(): void {
  writeSnapshot(DEFAULT_ENHANCE_PROMPT_SETTINGS);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cachedSnapshot = readFromStorage();
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function useEnhancePromptSettings(): EnhancePromptSettings {
  return useSyncExternalStore(
    subscribe,
    readEnhancePromptSettings,
    () => DEFAULT_ENHANCE_PROMPT_SETTINGS,
  );
}

import { useSyncExternalStore } from "react";

export type EnhancePromptCreativity = "low" | "medium" | "high";
export type EnhancePromptStyle = "default" | "concise" | "technical" | "design";
export type EnhancePromptRefinement =
  | "shorter"
  | "more-specific"
  | "technical"
  | "design"
  | "low-polish";

export interface EnhancePromptPreset {
  readonly id: string;
  readonly name: string;
  readonly creativity: EnhancePromptCreativity;
  readonly style: EnhancePromptStyle;
  readonly instructions: string;
  readonly builtIn?: boolean | undefined;
}

export interface EnhancePromptSettings {
  readonly preferredInstanceId: string | null;
  readonly preferredModel: string | null;
  readonly creativity: EnhancePromptCreativity;
  readonly style: EnhancePromptStyle;
  readonly activePresetId: string | null;
  readonly presets: ReadonlyArray<EnhancePromptPreset>;
  readonly includeContext: boolean;
  readonly includeSnippets: boolean;
  readonly includeWorkspaceContext: boolean;
  readonly includeClarifications: boolean;
  readonly allowFallback: boolean;
  readonly customInstructions: string;
}

export const BUILTIN_ENHANCE_PROMPT_PRESETS: ReadonlyArray<EnhancePromptPreset> = [
  {
    id: "builtin:bug-report",
    name: "Bug report",
    creativity: "medium",
    style: "technical",
    instructions:
      "Frame as a focused debugging brief: symptoms, expected vs. actual behavior, relevant files/logs, and how to verify the fix.",
    builtIn: true,
  },
  {
    id: "builtin:code-review",
    name: "Code review",
    creativity: "medium",
    style: "technical",
    instructions:
      "Frame as a sharp review request covering correctness, edge cases, regressions, and readability without making code edits unless asked.",
    builtIn: true,
  },
  {
    id: "builtin:refactor",
    name: "Refactor brief",
    creativity: "medium",
    style: "technical",
    instructions:
      "Clarify refactor boundaries, invariants to preserve, files in scope, and verification checks.",
    builtIn: true,
  },
  {
    id: "builtin:design-brief",
    name: "Design brief",
    creativity: "high",
    style: "design",
    instructions:
      "Highlight visual hierarchy, layout rhythm, typography, spacing, interaction states, and responsive polish.",
    builtIn: true,
  },
  {
    id: "builtin:quick-polish",
    name: "Quick polish",
    creativity: "low",
    style: "concise",
    instructions: "Fix spelling, grammar, and flow only while keeping scope and length tight.",
    builtIn: true,
  },
];

const STORAGE_KEY = "t3.enhancePromptConfig.v1";
const LEGACY_CREATIVITY_KEY = "t3.enhancePromptCreativity";
const LEGACY_CONTEXT_KEY = "t3.enhancePromptUseContext";

export const DEFAULT_ENHANCE_PROMPT_SETTINGS: EnhancePromptSettings = {
  preferredInstanceId: null,
  preferredModel: null,
  creativity: "medium",
  style: "default",
  activePresetId: null,
  presets: [],
  includeContext: true,
  includeSnippets: true,
  includeWorkspaceContext: true,
  includeClarifications: true,
  allowFallback: true,
  customInstructions: "",
};

const listeners = new Set<() => void>();
let cachedSnapshot: EnhancePromptSettings | null = null;
let serverSyncHandler: ((next: EnhancePromptSettings) => void) | null = null;

function isCreativity(value: unknown): value is EnhancePromptCreativity {
  return value === "low" || value === "medium" || value === "high";
}

function isStyle(value: unknown): value is EnhancePromptStyle {
  return value === "default" || value === "concise" || value === "technical" || value === "design";
}

function normalizePresets(raw: unknown): ReadonlyArray<EnhancePromptPreset> {
  if (!Array.isArray(raw)) return [];
  const out: EnhancePromptPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec["id"] === "string" ? rec["id"].trim().slice(0, 64) : "";
    const name = typeof rec["name"] === "string" ? rec["name"].trim().slice(0, 80) : "";
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      creativity: isCreativity(rec["creativity"]) ? rec["creativity"] : "medium",
      style: isStyle(rec["style"]) ? rec["style"] : "default",
      instructions:
        typeof rec["instructions"] === "string" ? rec["instructions"].slice(0, 1500) : "",
    });
    if (out.length >= 24) break;
  }
  return out;
}

export function normalizeEnhancePromptSettings(
  raw: Record<string, unknown> | Partial<EnhancePromptSettings>,
  base: EnhancePromptSettings = DEFAULT_ENHANCE_PROMPT_SETTINGS,
): EnhancePromptSettings {
  const parsed = raw as Record<string, unknown>;
  return {
    preferredInstanceId:
      parsed["preferredInstanceId"] === null
        ? null
        : typeof parsed["preferredInstanceId"] === "string" &&
            parsed["preferredInstanceId"].trim().length > 0
          ? parsed["preferredInstanceId"].trim()
          : parsed["preferredInstanceId"] === undefined
            ? base.preferredInstanceId
            : null,
    preferredModel:
      parsed["preferredModel"] === null
        ? null
        : typeof parsed["preferredModel"] === "string" &&
            parsed["preferredModel"].trim().length > 0
          ? parsed["preferredModel"].trim()
          : parsed["preferredModel"] === undefined
            ? base.preferredModel
            : null,
    creativity: isCreativity(parsed["creativity"]) ? parsed["creativity"] : base.creativity,
    style: isStyle(parsed["style"]) ? parsed["style"] : base.style,
    activePresetId:
      parsed["activePresetId"] === null
        ? null
        : typeof parsed["activePresetId"] === "string" &&
            parsed["activePresetId"].trim().length > 0
          ? parsed["activePresetId"].trim()
          : parsed["activePresetId"] === undefined
            ? base.activePresetId
            : null,
    presets:
      parsed["presets"] !== undefined ? normalizePresets(parsed["presets"]) : base.presets,
    includeContext:
      typeof parsed["includeContext"] === "boolean"
        ? parsed["includeContext"]
        : typeof parsed["useContext"] === "boolean"
          ? parsed["useContext"]
          : base.includeContext,
    includeSnippets:
      typeof parsed["includeSnippets"] === "boolean"
        ? parsed["includeSnippets"]
        : base.includeSnippets,
    includeWorkspaceContext:
      typeof parsed["includeWorkspaceContext"] === "boolean"
        ? parsed["includeWorkspaceContext"]
        : base.includeWorkspaceContext,
    includeClarifications:
      typeof parsed["includeClarifications"] === "boolean"
        ? parsed["includeClarifications"]
        : base.includeClarifications,
    allowFallback:
      typeof parsed["allowFallback"] === "boolean" ? parsed["allowFallback"] : base.allowFallback,
    customInstructions:
      typeof parsed["customInstructions"] === "string"
        ? parsed["customInstructions"].slice(0, 1500)
        : base.customInstructions,
  };
}

function readFromStorage(): EnhancePromptSettings {
  if (typeof window === "undefined") return DEFAULT_ENHANCE_PROMPT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return normalizeEnhancePromptSettings(parsed, DEFAULT_ENHANCE_PROMPT_SETTINGS);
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

function writeSnapshot(next: EnhancePromptSettings, notifyServer: boolean): void {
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
  if (notifyServer && serverSyncHandler) {
    serverSyncHandler(next);
  }
}

export function registerEnhancePromptServerSync(
  handler: ((next: EnhancePromptSettings) => void) | null,
): void {
  serverSyncHandler = handler;
}

/** Applies a server-hydrated snapshot without echoing another write back to the server. */
export function setEnhancePromptSettingsSnapshot(next: Partial<EnhancePromptSettings>): void {
  writeSnapshot(normalizeEnhancePromptSettings(next, readEnhancePromptSettings()), false);
}

export function updateEnhancePromptSettings(patch: Partial<EnhancePromptSettings>): void {
  const current = readEnhancePromptSettings();
  const next = normalizeEnhancePromptSettings(patch, current);
  writeSnapshot(next, true);
}

export function resetEnhancePromptSettings(): void {
  writeSnapshot(DEFAULT_ENHANCE_PROMPT_SETTINGS, true);
}

export function listAllEnhancePromptPresets(
  settings: EnhancePromptSettings,
): ReadonlyArray<EnhancePromptPreset> {
  return [...BUILTIN_ENHANCE_PROMPT_PRESETS, ...settings.presets];
}

export function findEnhancePromptPreset(
  settings: EnhancePromptSettings,
  presetId: string | null | undefined,
): EnhancePromptPreset | null {
  if (!presetId) return null;
  return listAllEnhancePromptPresets(settings).find((preset) => preset.id === presetId) ?? null;
}

export function resolveEffectiveEnhanceConfig(
  settings: EnhancePromptSettings,
  override?: {
    readonly creativity?: EnhancePromptCreativity | undefined;
    readonly style?: EnhancePromptStyle | undefined;
    readonly presetId?: string | null | undefined;
  },
): {
  readonly creativity: EnhancePromptCreativity;
  readonly style: EnhancePromptStyle;
  readonly customInstructions: string;
  readonly presetName: string | null;
} {
  const effectivePresetId =
    override && "presetId" in override ? override.presetId : settings.activePresetId;
  const preset = findEnhancePromptPreset(settings, effectivePresetId);
  const creativity = override?.creativity ?? preset?.creativity ?? settings.creativity;
  const style = override?.style ?? preset?.style ?? settings.style;
  const parts = [preset?.instructions.trim(), settings.customInstructions.trim()].filter(
    (part): part is string => Boolean(part),
  );
  return {
    creativity,
    style,
    customInstructions: parts.join("\n").slice(0, 1500),
    presetName: preset?.name ?? null,
  };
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

import { LocalStorage } from "@raycast/api";
import type { ModelSelection, RuntimeMode } from "@t3-omnitrix/t3-core";

export interface JetrayMemory {
  readonly lastProjectId?: string;
  readonly lastModel?: ModelSelection;
  readonly lastRuntimeMode?: RuntimeMode;
  readonly lastInteractionMode?: "default" | "plan";
  readonly lastCaptureDestination?: "new-thread" | "reply-thread" | "quick-chat" | "clipboard" | "desktop";
}

const MEMORY_KEY = "jetray.memory.v1";

export async function readJetrayMemory(): Promise<JetrayMemory> {
  try {
    const raw = await LocalStorage.getItem<string>(MEMORY_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as JetrayMemory;
  } catch {
    return {};
  }
}

export async function updateJetrayMemory(patch: Partial<JetrayMemory>): Promise<void> {
  try {
    const current = await readJetrayMemory();
    await LocalStorage.setItem(MEMORY_KEY, JSON.stringify({ ...current, ...patch }));
  } catch {
    // Ignore storage write errors
  }
}

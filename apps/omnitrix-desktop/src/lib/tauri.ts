import {
  createDefaultDeviceConfig,
  normalizeDeviceConfig,
  type OmnitrixDeviceConfig,
} from "@t3-omnitrix/config";

export interface NotchGeometry {
  platform: string;
  hasHardwareNotch: boolean;
  notchWidth: number;
  notchHeight: number;
  screenWidth: number;
  screenHeight: number;
}

export interface ServerRuntimeInfo {
  origin: string;
  pid: number | null;
  serverVersion: string | null;
}

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function getNotchGeometry(): Promise<NotchGeometry> {
  if (!isTauri()) {
    return {
      platform: "darwin",
      hasHardwareNotch: true,
      notchWidth: 180,
      notchHeight: 32,
      screenWidth: 1512,
      screenHeight: 982,
    };
  }
  return invokeTauri<NotchGeometry>("get_notch_geometry");
}

export async function loadDeviceConfig(): Promise<OmnitrixDeviceConfig> {
  if (!isTauri()) {
    try {
      const raw = localStorage.getItem("t3.omnitrix.deviceConfig");
      return raw ? normalizeDeviceConfig(JSON.parse(raw)) : createDefaultDeviceConfig("darwin");
    } catch {
      return createDefaultDeviceConfig("darwin");
    }
  }
  const raw = await invokeTauri<unknown>("get_device_config");
  return normalizeDeviceConfig(raw);
}

export async function saveDeviceConfig(config: OmnitrixDeviceConfig): Promise<void> {
  if (!isTauri()) {
    localStorage.setItem("t3.omnitrix.deviceConfig", JSON.stringify(config));
    return;
  }
  await invokeTauri("save_device_config", { config });
}

export async function getServerRuntime(): Promise<ServerRuntimeInfo> {
  if (!isTauri()) {
    return { origin: "http://127.0.0.1:3773", pid: null, serverVersion: "0.1.11" };
  }
  return invokeTauri<ServerRuntimeInfo>("get_server_runtime");
}

export async function getStoredToken(account = "local-t3"): Promise<string | null> {
  if (!isTauri()) {
    return localStorage.getItem(`t3.omnitrix.token.${account}`);
  }
  return invokeTauri<string | null>("get_token", { account });
}

export async function saveStoredToken(token: string, account = "local-t3"): Promise<void> {
  if (!isTauri()) {
    localStorage.setItem(`t3.omnitrix.token.${account}`, token);
    return;
  }
  await invokeTauri("set_token", { account, token });
}

export async function setNotchIgnoreCursor(ignore: boolean): Promise<void> {
  if (!isTauri()) return;
  await invokeTauri("set_notch_ignore_cursor", { ignore });
}

export async function setNotchBounds(width: number, height: number): Promise<void> {
  if (!isTauri()) return;
  await invokeTauri("set_notch_bounds", { width, height });
}

export async function openChatWindow(mode: "chat" | "new" | "settings" = "chat", threadId?: string) {
  if (!isTauri()) return;
  await invokeTauri("open_chat_window", { mode, threadId: threadId ?? null });
}

export async function hideChatWindow() {
  if (!isTauri()) return;
  await invokeTauri("hide_chat_window");
}

export async function setChatPin(pinned: boolean) {
  if (!isTauri()) return;
  await invokeTauri("set_chat_pin", { pinned });
}

export async function openHubWindow() {
  if (!isTauri()) return;
  await invokeTauri("open_hub_window");
}

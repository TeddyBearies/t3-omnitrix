import { useAtomValue } from "@effect/atom-react";
import type { DesktopPreviewTabState, EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import {
  BRAINSTORM_BOARD_PROVIDERS,
  resolveBrainstormProfileId,
  resolveProjectBoards,
  useBrainstormStore,
  type BrainstormBoardKind,
} from "~/brainstormStore";
import { previewBridge } from "~/components/preview/previewBridge";
import { isElectron } from "~/env";
import { useClientSettingsHydrated } from "~/hooks/useSettings";
import { ensureLocalApi } from "~/localApi";
import { useOmnitrixConfig } from "~/omnitrixConfig";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { resolveBrowserSurfacePanelRect, useBrowserSurfaceStore } from "./browserSurfaceStore";
import { acquireDesktopTab, type AcquiredDesktopTab } from "./desktopTabLifetime";
import { resolveHostedBrowserWebviewWrapperStyle } from "./hostedBrowserWebviewStyle";
import { usePreviewWebviewConfig } from "./previewWebviewConfigState";
import {
  INITIAL_WEBVIEW_CRASH_RECOVERY_STATE,
  planWebviewCrashRecovery,
  type WebviewCrashRecoveryState,
} from "./webviewCrashRecovery";

export interface BrainstormTabRuntimeState {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly ready: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
}

/**
 * Resolves the displayed/persisted URL from an Electron PreviewManager nav event.
 * Never overwrites a saved board URL on initial `Idle` or `about:blank` events.
 */
export function resolveBrainstormNavUpdate(input: {
  readonly savedUrl: string;
  readonly fallbackUrl: string;
  readonly nav: DesktopPreviewTabState["navStatus"];
}): { readonly url: string; readonly shouldPersist: boolean } {
  if (input.nav.kind === "Idle") {
    return { url: input.savedUrl || input.fallbackUrl, shouldPersist: false };
  }
  const candidate = input.nav.url;
  if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
    return { url: candidate, shouldPersist: true };
  }
  return { url: input.savedUrl || input.fallbackUrl, shouldPersist: false };
}

interface BrainstormRuntimeStoreState {
  readonly byTabId: Readonly<Record<string, BrainstormTabRuntimeState>>;
  readonly applyDesktopState: (
    tabId: string,
    projectKey: string,
    boardId: string,
    kind: BrainstormBoardKind,
    state: DesktopPreviewTabState,
  ) => void;
  readonly clearTab: (tabId: string) => void;
}

export const useBrainstormRuntimeStore = create<BrainstormRuntimeStoreState>()((set) => ({
  byTabId: {},
  applyDesktopState: (tabId, projectKey, boardId, kind, desktopState) => {
    const store = useBrainstormStore.getState();
    const projectBoards = resolveProjectBoards(
      store.boardsByProjectKey,
      store.urlByProjectKey,
      projectKey,
    );
    const savedBoard = projectBoards.boards.find((entry) => entry.id === boardId);
    const fallbackUrl = BRAINSTORM_BOARD_PROVIDERS[kind].defaultUrl;
    const nav = desktopState.navStatus;
    const resolved = resolveBrainstormNavUpdate({
      savedUrl: savedBoard?.url ?? fallbackUrl,
      fallbackUrl,
      nav,
    });
    if (resolved.shouldPersist) {
      store.updateBoardUrl(projectKey, boardId, resolved.url);
    }
    set((state) => ({
      byTabId: {
        ...state.byTabId,
        [tabId]: {
          url: resolved.url,
          title: nav.kind === "Idle" ? "" : nav.title,
          loading: nav.kind === "Loading",
          ready: desktopState.webContentsId !== null && nav.kind !== "Loading",
          canGoBack: desktopState.canGoBack,
          canGoForward: desktopState.canGoForward,
        },
      },
    }));
  },
  clearTab: (tabId) =>
    set((state) => {
      if (!(tabId in state.byTabId)) return state;
      const next = { ...state.byTabId };
      delete next[tabId];
      return { byTabId: next };
    }),
}));

interface ElectronWebviewEl extends HTMLElement {
  src: string;
  partition: string;
  preload?: string;
  webpreferences?: string;
  getWebContentsId: () => number;
}

/**
 * App-root persistent webview host for Brainstorm boards.
 * Uses standalone PreviewManager tabs (no `serverTab`) so `preview_*` MCP tools cannot reach
 * Brainstorm sessions, while giving each board kind (`magicpath`, `local`, `web`) its own
 * persistent Chromium session partition.
 */
export function BrainstormBrowserHost() {
  const omnitrixConfig = useOmnitrixConfig();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { liveBoardSlots, boardsByProjectKey, urlByProjectKey, sessionMode } = useBrainstormStore(
    useShallow((state) => ({
      liveBoardSlots: state.liveBoardSlots,
      boardsByProjectKey: state.boardsByProjectKey,
      urlByProjectKey: state.urlByProjectKey,
      sessionMode: state.sessionMode,
    })),
  );

  if (!isElectron || !primaryEnvironmentId || !omnitrixConfig.modules.brainstorm.enabled) {
    return null;
  }

  // Electron destroys a moved webview's guest, so render in deterministic key order.
  const orderedSlots = liveBoardSlots.toSorted((left, right) =>
    left.runtimeTabId < right.runtimeTabId ? -1 : left.runtimeTabId > right.runtimeTabId ? 1 : 0,
  );

  return (
    <div className="contents" data-brainstorm-browser-host>
      {orderedSlots.map((slot) => {
        const projectBoards = resolveProjectBoards(
          boardsByProjectKey,
          urlByProjectKey,
          slot.projectKey,
        );
        const board = projectBoards.boards.find((entry) => entry.id === slot.boardId);
        const initialUrl = board?.url ?? BRAINSTORM_BOARD_PROVIDERS[slot.kind].defaultUrl;
        const profileId = resolveBrainstormProfileId(sessionMode, slot.kind);
        return (
          <BrainstormWebviewInstance
            key={`${slot.runtimeTabId}:${profileId}`}
            environmentId={primaryEnvironmentId}
            projectKey={slot.projectKey}
            boardId={slot.boardId}
            kind={slot.kind}
            runtimeTabId={slot.runtimeTabId}
            initialUrl={initialUrl}
            profileId={profileId}
          />
        );
      })}
    </div>
  );
}

function BrainstormWebviewInstance(props: {
  readonly environmentId: EnvironmentId;
  readonly projectKey: string;
  readonly boardId: string;
  readonly kind: BrainstormBoardKind;
  readonly runtimeTabId: string;
  readonly initialUrl: string;
  readonly profileId: string;
}) {
  const { environmentId, projectKey, boardId, kind, runtimeTabId, initialUrl, profileId } = props;
  const clientSettingsHydrated = useClientSettingsHydrated();
  const config = usePreviewWebviewConfig(environmentId, profileId);
  const [initialSrc] = useState(() => initialUrl);
  const [webviewGeneration, setWebviewGeneration] = useState(0);
  const [recoverySrc, setRecoverySrc] = useState(initialSrc);
  const tabLeaseRef = useRef<AcquiredDesktopTab | null>(null);
  const webviewRef = useRef<ElectronWebviewEl | null>(null);
  const crashRecoveryRef = useRef<WebviewCrashRecoveryState>(INITIAL_WEBVIEW_CRASH_RECOVERY_STATE);

  const presentation = useBrowserSurfaceStore(
    useShallow((state) => {
      const current = state.byTabId[runtimeTabId];
      return {
        cornerRadius: current?.cornerRadius ?? 0,
        rect: resolveBrowserSurfacePanelRect(state.byTabId, runtimeTabId),
        visible: current?.visible ?? false,
        zIndex: current?.zIndex ?? 30,
      };
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leases an isolated standalone desktop tab (no serverTab) for this board
  useEffect(() => {
    if (!clientSettingsHydrated) return;
    crashRecoveryRef.current = INITIAL_WEBVIEW_CRASH_RECOVERY_STATE;
    const lease = acquireDesktopTab(runtimeTabId, undefined);
    tabLeaseRef.current = lease;
    return () => {
      if (tabLeaseRef.current === lease) tabLeaseRef.current = null;
      lease.release();
      useBrainstormRuntimeStore.getState().clearTab(runtimeTabId);
    };
  }, [clientSettingsHydrated, runtimeTabId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Electron PreviewManager state & target=_blank link events for this Brainstorm board tab
  useEffect(() => {
    const bridge = previewBridge;
    if (!bridge) return;
    const stopState = bridge.onStateChange((changedTabId, state) => {
      if (changedTabId !== runtimeTabId) return;
      useBrainstormRuntimeStore
        .getState()
        .applyDesktopState(runtimeTabId, projectKey, boardId, kind, state);
    });
    const stopOpenLink = bridge.onOpenLink((event) => {
      if (event.tabId !== runtimeTabId) return;
      try {
        const target = new URL(event.url);
        if (target.protocol !== "http:" && target.protocol !== "https:") return;
        const currentUrl =
          useBrainstormRuntimeStore.getState().byTabId[runtimeTabId]?.url ?? initialUrl;
        const currentHost = new URL(currentUrl).hostname.replace(/^www\./i, "");
        const targetHost = target.hostname.replace(/^www\./i, "");
        if (targetHost === currentHost || targetHost.endsWith(`.${currentHost}`)) {
          void bridge.navigate(runtimeTabId, target.toString()).catch(() => undefined);
        } else {
          void ensureLocalApi().shell.openExternal(target.toString());
        }
      } catch {
        // Ignore malformed URLs from guest pages.
      }
    });
    return () => {
      stopState();
      stopOpenLink();
    };
  }, [boardId, initialUrl, kind, projectKey, runtimeTabId]);

  const remountCrashedWebview = useEffectEvent(() => {
    const store = useBrainstormStore.getState();
    const projectBoards = resolveProjectBoards(
      store.boardsByProjectKey,
      store.urlByProjectKey,
      projectKey,
    );
    const board = projectBoards.boards.find((entry) => entry.id === boardId);
    const latestUrl = board?.url ?? BRAINSTORM_BOARD_PROVIDERS[kind].defaultUrl;
    setRecoverySrc(latestUrl);
    setWebviewGeneration((generation) => generation + 1);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the webview's webContents with PreviewManager and recovers from guest crashes
  useEffect(() => {
    const webview = webviewRef.current;
    const bridge = previewBridge;
    if (!clientSettingsHydrated || !webview || !config || !bridge) return;
    let disposed = false;
    let recoveryTimeout: ReturnType<typeof setTimeout> | null = null;
    const register = () => {
      const lease = tabLeaseRef.current;
      if (!lease) return;
      void (async () => {
        try {
          await lease.ready;
          if (disposed || webviewRef.current !== webview) return;
          const webContentsId = webview.getWebContentsId();
          if (Number.isInteger(webContentsId) && webContentsId > 0) {
            await bridge.registerWebview(runtimeTabId, webContentsId);
          }
        } catch {}
      })();
    };
    const recoverGuest = () => {
      if (disposed || recoveryTimeout !== null) return;
      const recovery = planWebviewCrashRecovery(crashRecoveryRef.current, Date.now());
      if (!recovery) return;
      crashRecoveryRef.current = recovery.state;
      recoveryTimeout = setTimeout(() => {
        recoveryTimeout = null;
        if (!disposed) remountCrashedWebview();
      }, recovery.delayMs);
    };
    const dismissHostPopups = () => {
      webview.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }),
      );
    };
    const guestPointerDown = (event: Event) => {
      if ((event as Event & { channel?: string }).channel === "preview:pointer-down") {
        dismissHostPopups();
      }
    };
    webview.addEventListener("did-attach", register);
    webview.addEventListener("dom-ready", register);
    webview.addEventListener("render-process-gone", recoverGuest);
    webview.addEventListener("focus", dismissHostPopups);
    webview.addEventListener("ipc-message", guestPointerDown);
    register();
    return () => {
      disposed = true;
      if (recoveryTimeout !== null) clearTimeout(recoveryTimeout);
      webview.removeEventListener("did-attach", register);
      webview.removeEventListener("dom-ready", register);
      webview.removeEventListener("render-process-gone", recoverGuest);
      webview.removeEventListener("focus", dismissHostPopups);
      webview.removeEventListener("ipc-message", guestPointerDown);
    };
  }, [
    clientSettingsHydrated,
    config,
    runtimeTabId,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- remounting under a new key attaches listeners to the new webview element
    webviewGeneration,
  ]);

  if (!clientSettingsHydrated || !config) return null;

  const active = presentation.visible && presentation.rect !== null;
  const width = active && presentation.rect ? presentation.rect.width : 1280;
  const height = active && presentation.rect ? presentation.rect.height : 800;

  return (
    <div
      style={resolveHostedBrowserWebviewWrapperStyle({
        active,
        renderingActive: active,
        rect: presentation.rect,
        hiddenSize: { width, height },
        zIndex: presentation.zIndex,
        cornerRadius: presentation.cornerRadius,
      })}
      className="fixed overflow-hidden bg-background"
      data-brainstorm-viewport={runtimeTabId}
    >
      <webview
        key={webviewGeneration}
        ref={(node: HTMLElement | null) => {
          webviewRef.current = node as ElectronWebviewEl | null;
        }}
        {...({ allowpopups: "true" } as unknown as { readonly allowpopups?: boolean })}
        src={webviewGeneration === 0 ? initialSrc : recoverySrc}
        partition={config.partition}
        webpreferences={config.webPreferences}
        {...(config.preloadUrl ? { preload: config.preloadUrl } : {})}
        data-brainstorm-tab={runtimeTabId}
        aria-hidden={active ? undefined : true}
        className="absolute inset-0 flex h-full w-full overflow-hidden bg-background"
        style={{ width, height }}
      />
    </div>
  );
}

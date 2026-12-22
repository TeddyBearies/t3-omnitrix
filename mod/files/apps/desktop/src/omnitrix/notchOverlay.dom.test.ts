// @vitest-environment jsdom
// @effect-diagnostics globalDate:off globalTimers:off
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DesktopOmnitrixCaptureItem } from "@t3tools/contracts";

import { buildNotchOverlayHtml } from "./overlayHtml.ts";

type Listener = (payload?: unknown) => void;

interface Harness {
  actions: Array<Record<string, unknown>>;
  captured: DesktopOmnitrixCaptureItem[];
  windowGeometry: Array<[boolean, number?, number?]>;
  emit: (
    event: "state" | "config" | "clipboard" | "peek" | "meta" | "externalDrag" | "screenshotAccess",
    payload?: unknown,
  ) => void;
  $: <T extends HTMLElement = HTMLElement>(selector: string) => T;
  $$: (selector: string) => HTMLElement[];
}

let pageLifetime: AbortController;
const intervalIds: Array<ReturnType<typeof setInterval>> = [];

function mount(
  isMacNotch = true,
  attachClips = vi.fn(async () => true),
  sendMessage: (action: Record<string, unknown>) => Promise<boolean> = async () => true,
  enhancePrompt?: (action: Record<string, unknown>) => Promise<{
    ok: boolean;
    text?: string;
    model?: string;
    error?: string;
  }>,
): Harness {
  const html = buildNotchOverlayHtml({
    isMacNotch,
    notchHeight: 32,
    cameraWidth: 185,
    hotkeyLabel: "⌥Space",
  });
  const doc = new DOMParser().parseFromString(html, "text/html");
  const script = doc.querySelector("script")!.textContent ?? "";
  doc.querySelector("script")!.remove();
  document.head.innerHTML = doc.head.innerHTML;
  document.body.className = doc.body.className;
  document.body.innerHTML = doc.body.innerHTML;

  const listeners: Record<string, Listener[]> = {};
  const on = (name: string) => (fn: Listener) => {
    (listeners[name] ??= []).push(fn);
    return () => undefined;
  };
  const actions: Array<Record<string, unknown>> = [];
  const captured: DesktopOmnitrixCaptureItem[] = [];
  const windowGeometry: Harness["windowGeometry"] = [];
  (window as unknown as { omnitrixOverlay: unknown }).omnitrixOverlay = {
    onState: on("state"),
    onMeta: on("meta"),
    onPreviewPeek: on("peek"),
    onToggleDrawer: on("toggle"),
    onConfig: on("config"),
    onSummonDial: on("summon"),
    onClipboard: on("clipboard"),
    onExternalDrag: on("externalDrag"),
    onScreenshotAccess: on("screenshotAccess"),
    setDialOpen: () => undefined,
    setMouseInteractive: () => undefined,
    moveDialWindow: () => undefined,
    snapDialToEdge: () => undefined,
    hideDialWindow: () => undefined,
    setNotchBounds: () => undefined,
    setNotchOpen: (...bounds: [boolean, number?, number?]) => windowGeometry.push(bounds),
    openQuickChat: () => undefined,
    dispatchAction: (action: Record<string, unknown>) => actions.push(action),
    setDropActive: (active: boolean) => actions.push({ type: "drop-active", active }),
    captureClips: async (items: DesktopOmnitrixCaptureItem[]) => {
      captured.push(...items);
      return { ids: ["captured"], addedIds: ["captured"], skipped: 0 };
    },
    attachClips,
    sendMessage,
    ...(enhancePrompt ? { enhancePrompt } : {}),
    updateClip: async (op: string, id: string) => {
      actions.push({ type: "update-clip", op, id });
      return true;
    },
    requestState: () => undefined,
  };
  // The page script expects its own global scope; run it as one function body.
  const addWindowListener = window.addEventListener.bind(window);
  const addDocumentListener = document.addEventListener.bind(document);
  using _windowListeners = vi
    .spyOn(window, "addEventListener")
    .mockImplementation((event, listener) =>
      addWindowListener(event, listener, { signal: pageLifetime.signal }),
    );
  using _documentListeners = vi
    .spyOn(document, "addEventListener")
    .mockImplementation((event, listener) =>
      addDocumentListener(event, listener, { signal: pageLifetime.signal }),
    );
  new Function("setInterval", script)((callback: () => void, period: number) => {
    const id = setInterval(callback, period);
    intervalIds.push(id);
    return id;
  });
  return {
    actions,
    captured,
    windowGeometry,
    emit: (event, payload) => {
      for (const fn of listeners[event] ?? []) fn(payload);
    },
    $: (selector) => document.querySelector(selector) as never,
    $$: (selector) => Array.from(document.querySelectorAll(selector)) as HTMLElement[],
  };
}

const thread = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  environmentId: "env",
  projectId: "p1",
  projectName: "Omnitrix",
  projectIcon: { kind: "emoji", emoji: "⌚" },
  title: `Thread ${id}`,
  status: "idle",
  updatedAt: new Date().toISOString(),
  statusLine: "Finished · All tests pass",
  ...patch,
});

const baseState = (patch: Record<string, unknown> = {}) => ({
  activeCount: 0,
  waitingCount: 0,
  threads: [],
  projects: [{ id: "p1", environmentId: "env", name: "Omnitrix", cwd: "/x" }],
  usageQuotas: [],
  pullRequests: [],
  selectedThread: null,
  notchThreads: [],
  notchHiddenCount: 0,
  ...patch,
});

function key(k: string, init: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }));
}

function dropText(
  target: HTMLElement,
  type: "dragenter" | "dragover" | "drop",
  file?: Pick<File, "name" | "size" | "type" | "arrayBuffer">,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      types: file ? ["Files"] : ["text/plain"],
      files: file ? [file] : [],
      items: [],
      getData: (format: string) => (!file && format === "text/plain" ? "Capture this" : ""),
    },
  });
  target.dispatchEvent(event);
}

describe("notch overlay page", () => {
  beforeEach(() => {
    pageLifetime = new AbortController();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
      setTimeout(() => cb(0), 0),
    );
  });
  afterEach(() => {
    pageLifetime.abort();
    for (const id of intervalIds.splice(0)) clearInterval(id);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("shows a connecting state until T3 sends real state", () => {
    const h = mount();
    h.$("#notchBand").click();
    expect(h.$("#tabBody").textContent).toContain("Connecting to T3");
    h.emit("state", baseState());
    expect(h.$("#tabBody").textContent).toContain("Nothing needs you right now");
  });

  it("renders status lines, Allow on any approval, and the hidden count", () => {
    const h = mount();
    h.emit(
      "state",
      baseState({
        waitingCount: 1,
        notchThreads: [
          thread("w", {
            status: "waiting",
            pendingRequestKind: "approval",
            pendingRequestId: "req-1",
            statusLine: "Run pnpm install",
          }),
          thread("d", { unseen: true }),
        ],
        notchHiddenCount: 4,
      }),
    );
    h.$("#notchBand").click();
    const body = h.$("#tabBody");
    expect(body.textContent).toContain("Run pnpm install");
    expect(body.textContent).toContain("Finished · All tests pass");
    expect(body.textContent).not.toContain("Ready");
    expect(body.querySelectorAll(".unseen-dot")).toHaveLength(1);
    expect(body.textContent).toContain("4 more in T3");
    (body.querySelector('[data-act="approve"]') as HTMLButtonElement).click();
    expect(h.actions.at(-1)).toMatchObject({
      type: "approve-request",
      requestId: "req-1",
      threadId: "w",
      decision: "accept",
    });
  });

  it("opens a chat, sends with Enter, and Esc steps back then closes", () => {
    const h = mount();
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    expect(h.actions.at(-1)).toMatchObject({ type: "select-thread", threadId: "a" });
    expect(h.$("#drawer").classList.contains("chatting")).toBe(true);
    const input = h.$<HTMLTextAreaElement>("#chatInput");
    input.value = "hello there";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(h.actions.at(-1)).toMatchObject({
      type: "send-message",
      threadId: "a",
      text: "hello there",
    });
    expect(input.value).toBe("");
    key("Escape");
    expect(h.$("#drawer").classList.contains("chatting")).toBe(false);
    expect(h.$("#shell").classList.contains("expanded")).toBe(true);
    key("Escape");
    expect(h.$("#shell").classList.contains("expanded")).toBe(false);
  });

  it("keeps a repeated reply pending across navigation and retries with the same id", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = mount();
    const selected = {
      environmentId: "env",
      threadId: "a",
      title: "Thread a",
      status: "idle",
      messages: [{ id: "old", role: "user", text: "hello again" }],
    };
    const state = baseState({ notchThreads: [thread("a")], selectedThread: selected });
    h.emit("state", state);
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    const input = h.$<HTMLTextAreaElement>("#chatInput");
    input.value = "hello again";
    input.dispatchEvent(new Event("input"));
    h.$("#chatForm").dispatchEvent(new Event("submit", { cancelable: true }));
    const id = h.actions.at(-1)?.replyId;
    expect(id).toEqual(expect.any(String));
    expect(h.$(".bubble.pending").textContent).toContain("Sending");
    h.$("#chatBack").click();
    h.$('.thread-row[data-id="a"]').click();
    expect(h.$(".bubble.pending").textContent).toContain("Sending");
    vi.advanceTimersByTime(20_000);
    h.$('[data-chat-act="retry"]').click();
    expect(h.actions.at(-1)).toMatchObject({ type: "send-message", replyId: id });
    h.emit("state", {
      ...state,
      selectedThread: {
        ...selected,
        messages: [...selected.messages, { id, role: "user", text: "hello again" }],
      },
    });
    expect(h.$$(".bubble.pending")).toHaveLength(0);
    expect(h.$$(".bubble.user")).toHaveLength(2);
  });

  it("renders assistant replies as markdown without running HTML", () => {
    const h = mount();
    h.emit(
      "state",
      baseState({
        notchThreads: [thread("a")],
        selectedThread: {
          environmentId: "env",
          threadId: "a",
          title: "Thread a",
          status: "idle",
          messages: [
            { id: "m1", role: "assistant", text: "**Done** <img src=x onerror=alert(1)>" },
          ],
        },
      }),
    );
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    const bubble = h.$(".bubble.assistant");
    expect(bubble.innerHTML).toContain("<strong>Done</strong>");
    expect(bubble.querySelector("img")).toBeNull();
  });

  it("shows usage per provider, with an empty state when nothing is reported", () => {
    const h = mount();
    h.emit("state", baseState());
    h.$("#notchBand").click();
    h.$('.tab[data-tab="usage"]').click();
    expect(h.actions.at(-1)).toMatchObject({ type: "refresh-usage" });
    expect(h.$("#tabBody").textContent).toContain("Checking usage");
    h.emit(
      "state",
      baseState({
        usageQuotas: [
          { provider: "Codex", label: "5h", remainingPercent: 7 },
          { provider: "Codex", label: "Weekly", remainingPercent: 60 },
        ],
      }),
    );
    expect(h.$$(".usage-card")).toHaveLength(1);
    expect(h.$(".usage-pill").textContent).toBe("7% left");
    expect(h.$(".usage-card").classList.contains("critical")).toBe(true);
  });

  it("peeks when usage drops under 10%", () => {
    const h = mount();
    h.emit("config", { notchAutoPeekOnLowUsage: true });
    h.emit(
      "state",
      baseState({ usageQuotas: [{ provider: "Codex", label: "5h", remainingPercent: 30 }] }),
    );
    expect(h.$("#shell").classList.contains("peek")).toBe(false);
    h.emit(
      "state",
      baseState({ usageQuotas: [{ provider: "Codex", label: "5h", remainingPercent: 8 }] }),
    );
    expect(h.$("#shell").classList.contains("peek")).toBe(true);
    expect(h.$("#peekTitle").textContent).toBe("Codex · 8% left");
  });

  it("does not peek for usage when the Usage tab is switched off", () => {
    const h = mount();
    h.emit("config", { notchShowUsage: false });
    h.emit(
      "state",
      baseState({ usageQuotas: [{ provider: "Codex", label: "5h", remainingPercent: 30 }] }),
    );
    h.emit(
      "state",
      baseState({ usageQuotas: [{ provider: "Codex", label: "5h", remainingPercent: 5 }] }),
    );
    expect(h.$("#shell").classList.contains("peek")).toBe(false);
  });

  it("peeks at a confirmed reserve transition and opens limit management", () => {
    const h = mount();
    const reserve = { id: "local-reserve", label: "Codex · Session", status: "blocked" as const };
    h.emit("state", baseState({ usageReserves: [reserve] }));
    expect(h.$("#shell").classList.contains("peek")).toBe(false);
    h.emit("state", baseState({ usageReserves: [{ ...reserve, status: "active" }] }));
    h.emit("state", baseState({ usageReserves: [reserve] }));
    expect(h.$("#peekTitle").textContent).toBe("Usage limit reached");
    h.$("#peekCta").click();
    h.$('[data-act="manage-usage"]').click();
    expect(h.actions.at(-1)).toEqual({ type: "open-usage", manage: true });
  });

  it("hides tabs that are switched off and switches tabs with the arrow keys", () => {
    const h = mount();
    h.emit("config", { notchShowPrs: false, notchShowClips: false });
    h.emit("state", baseState());
    h.$("#notchBand").click();
    expect(h.$('.tab[data-tab="prs"]').style.display).toBe("none");
    expect(h.$('.tab[data-tab="clips"]').style.display).toBe("none");
    key("ArrowRight");
    expect(h.$('.tab[data-tab="usage"]').classList.contains("active")).toBe(true);
    key("ArrowRight");
    expect(h.$('.tab[data-tab="threads"]').classList.contains("active")).toBe(true);
  });

  it("clips: search, pin and send to chat", () => {
    const h = mount();
    h.emit("config", { notchClipboard: true });
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.emit("clipboard", [
      {
        id: "c1",
        kind: "text",
        preview: "alpha",
        text: "alpha",
        copiedAt: new Date().toISOString(),
      },
      {
        id: "c2",
        kind: "text",
        preview: "beta",
        text: "beta",
        copiedAt: new Date().toISOString(),
        pinned: true,
      },
    ]);
    h.$("#notchBand").click();
    h.$('.tab[data-tab="clips"]').click();
    expect(h.$$(".clip-row").map((r) => r.getAttribute("data-clip"))).toEqual(["c2", "c1"]);
    const search = h.$<HTMLInputElement>("#clipSearch");
    search.value = "alp";
    search.dispatchEvent(new Event("input"));
    expect(h.$$(".clip-row").map((r) => r.getAttribute("data-clip"))).toEqual(["c1"]);
    h.$('[data-act="pin-clip"][data-clip="c1"]').click();
    expect(h.actions.at(-1)).toEqual({ type: "pin-clip", id: "c1", pinned: true });
    h.$('[data-act="send-clip"][data-clip="c1"]').click();
    expect(h.$("#drawer").classList.contains("chatting")).toBe(false);
    expect(h.$("#drawer").classList.contains("attaching")).toBe(true);
    h.$('[data-act="attach-to"][data-id="a"]').click();
    expect(h.$("#drawer").classList.contains("chatting")).toBe(true);
    expect(h.$("#chatAttachments").textContent).toContain("alpha");
    expect(h.$("#chatSend").getAttribute("aria-label")).toBe("Send");
  });

  it("grows the compact notch into the Threads list while a file is dragged, and restores it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = mount();
    h.emit("config", { notchFileDrop: true });
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.$('.tab[data-tab="usage"]').click();
    expect(h.$("#shell").classList.contains("expanded")).toBe(false);
    dropText(h.$("#notchBand"), "dragenter");
    expect(h.actions).toContainEqual({ type: "drop-active", active: true });
    expect(h.$("#shell").classList.contains("expanded")).toBe(true);
    expect(h.$('.tab[data-tab="threads"]').classList.contains("active")).toBe(true);
    expect(h.$$("#tabBody [data-act='new-chat']")).toHaveLength(1);
    expect(getComputedStyle(h.$(".drop-landing")).display).toBe("none");
    document.dispatchEvent(new Event("dragleave", { bubbles: true }));
    vi.advanceTimersByTime(250);
    expect(h.$("#shell").classList.contains("expanded")).toBe(false);
    expect(h.$('.tab[data-tab="usage"]').classList.contains("active")).toBe(true);
    expect(h.actions).toContainEqual({ type: "drop-active", active: false });
  });

  it("saves a drop to Clips when Clips was the last tab, and ignores a drop that misses", async () => {
    const h = mount();
    h.emit("config", { notchFileDrop: true, notchClipboard: false });
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.$('.tab[data-tab="clips"]').click();
    dropText(h.$("#notchBand"), "dragenter");
    expect(h.$("#shell").classList.contains("expanded")).toBe(true);
    expect(h.$(".clips-drop")).not.toBeNull();
    // The notch band is not a target: nothing is saved.
    dropText(h.$("#notchBand"), "drop");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.captured).toHaveLength(0);
    expect(h.actions).toContainEqual({ type: "drop-active", active: false });
    dropText(h.$("#tabBody"), "dragenter");
    dropText(h.$("#tabBody"), "drop");
    await vi.waitFor(() => expect(h.captured).toHaveLength(1));
    await vi.waitFor(() =>
      expect(h.$("#drawerNoticeText").textContent).toContain("Saved to Clips"),
    );
    expect(h.$('.tab[data-tab="clips"]').classList.contains("active")).toBe(true);
    expect(h.$("#drawer").classList.contains("chatting")).toBe(false);
    expect(h.actions.some((action) => action.type === "drop-files")).toBe(false);
  });

  it("attaches a drop to the open chat without covering its header", async () => {
    const h = mount();
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.emit("clipboard", [{ id: "captured", kind: "text", preview: "Capture this" }]);
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    dropText(h.$("#chatMessages"), "dragenter");
    expect(h.$("#chatView").classList.contains("drop-hover")).toBe(true);
    expect(getComputedStyle(h.$(".drop-landing")).display).toBe("none");
    dropText(h.$("#chatMessages"), "drop");
    await vi.waitFor(() => expect(h.$("#chatAttachments").textContent).toContain("Capture this"));
    expect(h.$("#drawer").classList.contains("chatting")).toBe(true);
    expect(h.$("#chatNotice").hidden).toBe(true);
  });

  it("switches tabs after hovering one for 0.6 s mid-drag", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = mount();
    h.emit("config", { notchFileDrop: true });
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.$("#notchBand").click();
    dropText(h.$("#tabBody"), "dragenter");
    expect(h.$(".clips-drop")).toBeNull();
    dropText(h.$('.tab[data-tab="clips"]'), "dragover");
    vi.advanceTimersByTime(500);
    expect(h.$('.tab[data-tab="clips"]').classList.contains("active")).toBe(false);
    vi.advanceTimersByTime(150);
    expect(h.$('.tab[data-tab="clips"]').classList.contains("active")).toBe(true);
    expect(h.$(".clips-drop")).not.toBeNull();
  });

  it("opens the targeted notch chat and keeps the drop in its composer", async () => {
    const attach = vi.fn(async () => true);
    const h = mount(true, attach);
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.emit("clipboard", [{ id: "captured", kind: "text", preview: "Capture this" }]);
    h.$("#notchBand").click();
    const target = h.$('.thread-row[data-id="a"]');
    dropText(target, "dragenter");
    dropText(target, "drop");
    await vi.waitFor(() => expect(h.$("#chatTitle").textContent).toBe("Thread a"));
    expect(h.$("#chatAttachments").textContent).toContain("Capture this");
    expect(attach).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("blur"));
    expect(h.$("#drawer").classList.contains("chatting")).toBe(true);
  });

  it("keeps a failed thread drop in Clips and offers another destination", async () => {
    const h = mount(
      true,
      vi.fn(async () => false),
    );
    h.emit("state", baseState({ notchThreads: [thread("a"), thread("b")] }));
    h.emit("clipboard", [{ id: "captured", kind: "text", preview: "Capture this" }]);
    h.$("#notchBand").click();
    const target = h.$('.thread-row[data-id="a"]');
    dropText(target, "dragenter");
    h.emit("state", baseState({ notchThreads: [thread("b")] }));
    dropText(target, "drop");
    await vi.waitFor(() =>
      expect(h.$("#drawerNoticeText").textContent).toContain("Draft unavailable"),
    );
    h.$("#drawerNoticeChoose").click();
    expect(h.$("#attachChip").textContent).toContain("Capture this");
    h.$('[data-act="attach-to"][data-id="b"]').click();
    expect(h.$("#chatAttachments").textContent).toContain("Capture this");
  });

  it("asks the user to choose a project before handing off a new draft", async () => {
    const h = mount();
    h.emit(
      "state",
      baseState({
        projects: [
          { id: "p1", environmentId: "env", name: "First", cwd: "/a" },
          { id: "p2", environmentId: "env", name: "Second", cwd: "/b" },
        ],
      }),
    );
    h.emit("clipboard", [{ id: "captured", kind: "text", preview: "Capture this" }]);
    h.$("#notchBand").click();
    dropText(h.$("#notchBand"), "dragenter");
    dropText(h.$('[data-tile="new-thread"]'), "drop");
    await vi.waitFor(() => expect(h.$("#chatAttachments").textContent).toContain("Capture this"));
    expect(h.$<HTMLButtonElement>("#chatSend").disabled).toBe(true);
    const project = h.$<HTMLSelectElement>("#chatProject");
    expect(Array.from(project.options, (option) => option.value)).toEqual([
      "",
      "env::p1",
      "env::p2",
    ]);
    expect(project.value).toBe("");
    project.value = "env::p2";
    expect(project.value).toBe("env::p2");
    project.dispatchEvent(new Event("change"));
    expect(h.$<HTMLButtonElement>("#chatSend").disabled).toBe(false);
  });

  it("extends a typed reply when Finder delivers a file to the open composer", async () => {
    const h = mount();
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.emit("clipboard", [
      { id: "captured", kind: "file", name: "notes.txt", preview: "notes.txt" },
    ]);
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    const input = h.$<HTMLTextAreaElement>("#chatInput");
    input.value = "See my notes";
    const bytes = new Uint8Array([65, 66]);
    const file = {
      name: "notes.txt",
      size: bytes.length,
      type: "text/plain",
      arrayBuffer: async () => bytes.buffer,
    };
    window.dispatchEvent(new Event("blur"));
    const before = h.windowGeometry.length;
    dropText(input, "dragenter", file);
    expect(h.windowGeometry).toHaveLength(before);
    expect(h.$("#chatView").classList.contains("drop-hover")).toBe(true);
    dropText(input, "drop", file);
    await vi.waitFor(() => expect(h.$("#chatAttachments").textContent).toContain("notes.txt"));
    expect(input.value).toBe("See my notes");
    expect(h.captured).toEqual([
      { kind: "file", file: { name: "notes.txt", mimeType: "text/plain", data: bytes } },
    ]);
  });

  it("filters before the visible limit and exposes waiting threads outside the scope", () => {
    const h = mount();
    h.emit(
      "state",
      baseState({
        notchThreads: [
          thread("request", { status: "waiting" }),
          ...Array.from({ length: 14 }, (_, i) => thread("other-" + i, { status: "running" })),
          thread("wanted", { title: "Specific draft" }),
        ],
      }),
    );
    h.$("#notchBand").click();
    const search = h.$<HTMLInputElement>("#threadSearch");
    search.value = "Specific draft";
    search.dispatchEvent(new Event("input"));
    expect(h.$$("#tabBody .thread-row[data-id] .thread-name").map((row) => row.textContent)).toEqual([
      "Specific draft",
    ]);
    expect(h.$("#allRequests").hidden).toBe(false);
    h.$("#allRequests").click();
    expect(h.$$("#tabBody .thread-row[data-id]").map((row) => row.dataset.id)).toEqual(["request"]);
    expect(h.$$("#filterChips .chip").map((chip) => chip.textContent)).toEqual(["Needs you"]);
  });

  it("disables the Waiting tile when nothing waits", () => {
    const h = mount();
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    expect(h.$<HTMLButtonElement>('.tile[data-tile="next-waiting"]').disabled).toBe(true);
    h.emit(
      "state",
      baseState({
        waitingCount: 1,
        notchThreads: [thread("w", { status: "waiting", pendingRequestKind: "user_input" })],
      }),
    );
    const tile = h.$<HTMLButtonElement>('.tile[data-tile="next-waiting"]');
    expect(tile.disabled).toBe(false);
    tile.click();
    expect(h.actions.at(-1)).toMatchObject({ type: "select-thread", threadId: "w" });
  });

  it("restores compact running wave animation and stays flush without a hanging chin", async () => {
    const h = mount();
    h.emit("config", { notchFileDrop: true });
    h.emit("state", baseState({ activeCount: 1, notchThreads: [thread("r", { status: "running" })] }));
    expect(h.$("#wingRight .wave")).not.toBeNull();
    await vi.waitFor(() => {
      expect(h.$("#shell").style.getPropertyValue("--shell-h")).toBe("32px");
    });
  });

  it("renders upgraded chat header status, stop button, copy button, and inline clip picker", () => {
    const h = mount();
    h.emit("clipboard", [{ id: "c1", kind: "text", preview: "Stack trace snippet" }]);
    h.emit(
      "state",
      baseState({
        activeCount: 1,
        notchThreads: [thread("r", { status: "running", currentActivity: "Editing files" })],
        selectedThread: {
          environmentId: "env",
          threadId: "r",
          title: "Thread r",
          status: "running",
          messages: [{ id: "m1", role: "assistant", text: "**What *not* to do:** test\n---" }],
        },
      }),
    );
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="r"]').click();
    expect(h.$("#chatMeta").textContent).toContain("Editing files");
    expect(h.$<HTMLButtonElement>("#chatStop").hidden).toBe(false);
    expect(h.$(".typing-label").textContent).toBe("Editing files");
    expect(h.$(".bubble.assistant").innerHTML).toContain("<strong>What <em>not</em> to do:</strong>");
    expect(h.$(".bubble.assistant").innerHTML).toContain('<hr class="md-hr">');
    expect(h.$(".bubble-copy")).not.toBeNull();
    h.$("#chatStop").click();
    expect(h.actions.at(-1)).toEqual({ type: "stop-thread", environmentId: "env", threadId: "r" });
    h.$("#chatClipsBtn").click();
    expect(h.$("#chatClipPicker").hidden).toBe(false);
    h.$('[data-pick-clip="c1"]').click();
    expect(h.$("#chatAttachments").textContent).toContain("Stack trace snippet");
  });

  it("builds a pill page for Macs without a notch", () => {
    mount(false);
    expect(document.body.classList.contains("mode-pill")).toBe(true);
  });

  it("shows changed file counts on notch rows and dispatches manual usage refresh", () => {
    const h = mount();
    h.emit(
      "state",
      baseState({
        notchThreads: [
          thread("f1", { statusLine: "Finished", changedFileCount: 3 }),
          thread("f2", { statusLine: "Finished", changedFileCount: 1 }),
        ],
        usageQuotas: [{ provider: "Codex", label: "5h", remainingPercent: 72 }],
      }),
    );
    h.$("#notchBand").click();
    const subs = h.$$(".thread-sub").map((el) => el.textContent);
    expect(subs.some((text) => text?.includes("3 files"))).toBe(true);
    expect(subs.some((text) => text?.includes("1 file"))).toBe(true);

    h.$('.tab[data-tab="usage"]').click();
    const refreshBtn = h.$('[data-act="refresh-usage"]');
    refreshBtn.click();
    expect(h.actions).toContainEqual({ type: "refresh-usage", manual: true });
  });

  const reportClip = { id: "c1", kind: "file", name: "report.pdf", preview: "report.pdf", size: 10 };

  function openChatWithClip(h: Harness) {
    h.emit("state", baseState({ notchThreads: [thread("a"), thread("b")] }));
    h.emit("clipboard", [reportClip]);
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
  }

  it("keeps the + button visible and offers Choose file and Clips", () => {
    const h = mount();
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    const plus = h.$("#chatClipsBtn");
    expect(plus.hidden).toBe(false);
    expect(plus.getAttribute("aria-label")).toBe("Attach");
    plus.click();
    expect(h.$("#chatClipPicker").hidden).toBe(false);
    expect(h.$("#chatClipPicker").textContent).toContain("Choose file…");
    h.emit("clipboard", [reportClip]);
    expect(h.$("#chatClipPicker").textContent).toContain("report.pdf");
    key("Escape");
    expect(h.$("#chatClipPicker").hidden).toBe(true);
    expect(h.$("#drawer").classList.contains("chatting")).toBe(true);
  });

  it("sends text and files from the notch, keeping both until T3 confirms", async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const sendMessage = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const h = mount(true, undefined, sendMessage);
    openChatWithClip(h);
    h.$("#chatClipsBtn").click();
    h.$('[data-pick-clip="c1"]').click();
    expect(h.$("#chatAttachments").textContent).toContain("report.pdf");
    const input = h.$<HTMLTextAreaElement>("#chatInput");
    input.value = "Check this against the brief";
    input.dispatchEvent(new Event("input"));
    expect(h.$("#chatSend").getAttribute("aria-label")).toBe("Send");
    expect(h.$<HTMLButtonElement>("#chatSend").disabled).toBe(false);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "send-message",
        environmentId: "env",
        threadId: "a",
        text: "Check this against the brief",
        clipIds: ["c1"],
      }),
    );
    expect(h.$("#chatSend").getAttribute("aria-label")).toBe("Sending");
    expect(input.value).toBe("Check this against the brief");
    expect(h.$("#chatAttachments").textContent).toContain("report.pdf");
    finish(true);
    await vi.waitFor(() => expect(input.value).toBe(""));
    expect(h.$("#chatAttachments").textContent).toBe("");
    // A file with no text can be sent too.
    h.$("#chatClipsBtn").click();
    h.$('[data-pick-clip="c1"]').click();
    expect(h.$<HTMLButtonElement>("#chatSend").disabled).toBe(false);
  });

  it("shows Not sent · Retry when sending fails and retries with the same id", async () => {
    const sendMessage = vi.fn(async (_action: Record<string, unknown>) => false);
    const h = mount(true, undefined, sendMessage);
    openChatWithClip(h);
    h.$("#chatClipsBtn").click();
    h.$('[data-pick-clip="c1"]').click();
    const input = h.$<HTMLTextAreaElement>("#chatInput");
    input.value = "Please review";
    input.dispatchEvent(new Event("input"));
    h.$("#chatForm").dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(h.$("#chatNotice").textContent).toContain("Not sent"));
    expect(input.value).toBe("Please review");
    expect(h.$("#chatAttachments").textContent).toContain("report.pdf");
    const firstId = sendMessage.mock.calls[0]?.[0]?.replyId;
    sendMessage.mockImplementationOnce(async () => true);
    h.$('[data-notice-act="retry"]').click();
    expect(sendMessage.mock.calls[1]?.[0]).toMatchObject({ replyId: firstId, clipIds: ["c1"] });
    await vi.waitFor(() => expect(input.value).toBe(""));
  });

  it("starts a new thread with files through the bridge", async () => {
    const sendMessage = vi.fn(async (_action: Record<string, unknown>) => true);
    const h = mount(true, undefined, sendMessage);
    h.emit("state", baseState());
    h.emit("clipboard", [reportClip]);
    h.$("#notchBand").click();
    h.$('[data-tile="new-thread"]').click();
    h.$("#chatClipsBtn").click();
    h.$('[data-pick-clip="c1"]').click();
    const project = h.$<HTMLSelectElement>("#chatProject");
    project.value = "env::p1";
    project.dispatchEvent(new Event("change"));
    h.$("#chatForm").dispatchEvent(new Event("submit", { cancelable: true }));
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "create-thread",
        environmentId: "env",
        projectId: "p1",
        clipIds: ["c1"],
      }),
    );
  });

  it("marks an oversized image on its chip and refuses to send it", () => {
    const sendMessage = vi.fn(async () => true);
    const h = mount(true, undefined, sendMessage);
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.emit("clipboard", [
      { id: "big", kind: "image", name: "huge.png", preview: "huge.png", size: 11 * 1024 * 1024 },
    ]);
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    h.$("#chatClipsBtn").click();
    h.$('[data-pick-clip="big"]').click();
    expect(h.$("#chatAttachments .chip.error").textContent).toContain("Over 10 MB");
    h.$("#chatForm").dispatchEvent(new Event("submit", { cancelable: true }));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(h.$("#chatNotice").textContent).toContain("10 MB");
  });

  it("picks a chat in the attach picker with the keyboard", () => {
    const h = mount();
    h.emit("config", { notchClipboard: true });
    h.emit("state", baseState({ notchThreads: [thread("a"), thread("b"), thread("c")] }));
    h.emit("clipboard", [reportClip]);
    h.$("#notchBand").click();
    h.$('.tab[data-tab="clips"]').click();
    h.$('[data-act="send-clip"][data-clip="c1"]').click();
    expect(h.$("#attachView").hidden).toBe(false);
    expect(h.$("#attachChip").textContent).toContain("report.pdf");
    expect(h.$$("#attachList .it")).toHaveLength(3);
    expect(h.$("#attachList .it.sel").getAttribute("data-id")).toBe("a");
    const search = h.$<HTMLInputElement>("#attachSearch");
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(h.$("#attachList .it.sel").getAttribute("data-id")).toBe("b");
    search.value = "Thread c";
    search.dispatchEvent(new Event("input"));
    expect(h.$$("#attachList .it")).toHaveLength(1);
    // Esc goes back to Clips without attaching.
    key("Escape");
    expect(h.$("#attachView").hidden).toBe(true);
    expect(h.$("#drawer").classList.contains("chatting")).toBe(false);
    h.$('[data-act="send-clip"][data-clip="c1"]').click();
    h.$<HTMLInputElement>("#attachSearch").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    h.$<HTMLInputElement>("#attachSearch").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(h.$("#drawer").classList.contains("chatting")).toBe(true);
    expect(h.$("#chatTitle").textContent).toBe("Thread b");
    expect(h.$("#chatAttachments").textContent).toContain("report.pdf");
    expect(h.$("#attachView").hidden).toBe(true);
  });

  it("filters with one button and removable chips, and Esc unwinds them in order", () => {
    const h = mount();
    h.emit(
      "state",
      baseState({
        notchThreads: [
          thread("w", { status: "waiting", title: "Needs me" }),
          thread("r", { status: "running", title: "Busy one", projectId: "p2", projectName: "Other" }),
        ],
      }),
    );
    h.$("#notchBand").click();
    expect(h.$$("#filterChips .chip")).toHaveLength(0);
    expect(h.$("#threadFilterBtn").getAttribute("aria-label")).toBe("Filter threads");
    expect(document.querySelectorAll("#threadTools select")).toHaveLength(0);
    h.$("#threadFilterBtn").click();
    expect(h.$("#filterPopover").hidden).toBe(false);
    expect(h.$("#filterPopover").textContent).toContain("Needs you");
    expect(h.$("#filterPopover").textContent).toContain("Other");
    h.$('[data-filter-view="running"]').click();
    h.$('[data-filter-project="env::p2"]').click();
    expect(h.$$("#filterChips .chip").map((chip) => chip.textContent)).toEqual(["Running", "Other"]);
    expect(h.$("#threadFilterBtn").classList.contains("active")).toBe(true);
    expect(h.$$("#tabBody .thread-row[data-id]")).toHaveLength(1);
    const search = h.$<HTMLInputElement>("#threadSearch");
    search.value = "Busy";
    search.dispatchEvent(new Event("input"));
    key("Escape");
    expect(h.$("#filterPopover").hidden).toBe(true);
    expect(search.value).toBe("Busy");
    key("Escape");
    expect(search.value).toBe("");
    expect(h.$$("#filterChips .chip")).toHaveLength(2);
    key("Escape");
    expect(h.$$("#filterChips .chip")).toHaveLength(0);
    expect(h.$("#shell").classList.contains("expanded")).toBe(true);
    key("Escape");
    expect(h.$("#shell").classList.contains("expanded")).toBe(false);
  });

  it("removes a filter chip with its x button", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = mount();
    h.emit("config", { notchDefaultView: "running" });
    h.emit("state", baseState({ notchThreads: [thread("r", { status: "running" })] }));
    h.$("#notchBand").click();
    expect(h.$$("#filterChips .chip")).toHaveLength(1);
    h.$('[data-clear-chip="view"]').click();
    vi.advanceTimersByTime(200);
    expect(h.$$("#filterChips .chip")).toHaveLength(0);
  });

  it("opens a floating row menu without changing the row, and closes it on Esc or an outside click", () => {
    const h = mount();
    const rows = [thread("a", { unseen: true }), thread("b")];
    h.emit("state", baseState({ notchThreads: rows }));
    h.$("#notchBand").click();
    const rowCount = h.$$("#tabBody .thread-card").length;
    const more = h.$('[data-act="row-menu"][data-id="a"]');
    more.click();
    const menu = h.$("#rowMenu");
    expect(menu.hidden).toBe(false);
    expect(h.$("#tabBody").contains(menu)).toBe(false);
    expect(menu.textContent).toContain("Pin to notch");
    expect(menu.textContent).toContain("Snooze 30 min");
    expect(menu.textContent).toContain("Mark as seen");
    expect(menu.textContent).toContain("Settle");
    expect(h.$('[data-act="row-menu"][data-id="a"]').getAttribute("aria-expanded")).toBe("true");
    expect(h.$$("#tabBody .thread-card")).toHaveLength(rowCount);
    // A live update keeps it open.
    h.emit("state", baseState({ notchThreads: rows }));
    expect(h.$("#rowMenu").hidden).toBe(false);
    key("Escape");
    expect(h.$("#rowMenu").hidden).toBe(true);
    expect(h.$("#shell").classList.contains("expanded")).toBe(true);
    h.$('[data-act="row-menu"][data-id="b"]').click();
    expect(h.$("#rowMenu").textContent).not.toContain("Mark as seen");
    h.$("#tabBody").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(h.$("#rowMenu").hidden).toBe(true);
    h.$('[data-act="row-menu"][data-id="a"]').click();
    h.$('#rowMenu [data-act="pin-thread"]').click();
    expect(h.actions.at(-1)).toMatchObject({ type: "pin-notch-thread", key: "env::a", pinned: true });
    expect(h.$("#rowMenu").hidden).toBe(true);
    h.$('[data-act="row-menu"][data-id="a"]').click();
    h.$('#rowMenu [data-act="snooze-thread"]').click();
    expect(h.actions.at(-1)).toMatchObject({ type: "snooze-thread", threadId: "a", minutes: 30 });
    h.$('[data-act="row-menu"][data-id="a"]').click();
    h.$('#rowMenu [data-act="settle"]').click();
    expect(h.actions.at(-1)).toMatchObject({ type: "settle-thread", threadId: "a" });
    h.emit("state", baseState({ notchThreads: [rows[1]!] }));
    expect(h.$("#rowMenu").hidden).toBe(true);
  });

  it("resizes the chat with a separator by pointer and keyboard and remembers the height", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = mount();
    h.emit("config", { notchChatHeight: 300 });
    h.emit("state", baseState({ notchThreads: [thread("a")] }));
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="a"]').click();
    const grip = h.$("#chatResize");
    expect(grip.getAttribute("role")).toBe("separator");
    expect(grip.getAttribute("aria-orientation")).toBe("horizontal");
    expect(grip.getAttribute("aria-valuenow")).toBe("300");
    expect(h.$("#chatView").style.getPropertyValue("--chat-h")).toBe("300px");
    grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(grip.getAttribute("aria-valuenow")).toBe("316");
    grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }));
    expect(grip.getAttribute("aria-valuenow")).toBe("380");
    vi.advanceTimersByTime(300);
    expect(h.actions.at(-1)).toEqual({ type: "set-notch-chat-height", height: 380 });
    grip.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(grip.getAttribute("aria-valuenow")).toBe("160");
    grip.dispatchEvent(new MouseEvent("pointerdown", { clientY: 100, bubbles: true }));
    grip.dispatchEvent(new MouseEvent("pointermove", { clientY: 190, bubbles: true }));
    expect(grip.getAttribute("aria-valuenow")).toBe("250");
    grip.dispatchEvent(new MouseEvent("pointermove", { clientY: 900, bubbles: true }));
    expect(Number(grip.getAttribute("aria-valuenow"))).toBe(Number(grip.getAttribute("aria-valuemax")));
    grip.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    expect(h.actions.at(-1)).toMatchObject({ type: "set-notch-chat-height" });
    expect(h.$("#chatView").classList.contains("resizing")).toBe(false);
  });

  it("opens a long reply at its first line and keeps Jump to latest", () => {
    const h = mount();
    const selected = {
      environmentId: "env",
      threadId: "a",
      title: "Thread a",
      status: "idle",
      messages: [
        { id: "u1", role: "user", text: "Explain" },
        { id: "m1", role: "assistant", text: "line one\n\n" + "more ".repeat(400) },
      ],
    };
    h.emit("state", baseState({ notchThreads: [thread("a")], selectedThread: selected }));
    h.$("#notchBand").click();
    const messages = h.$("#chatMessages");
    const geometry = { scrollHeight: 2000, clientHeight: 372 };
    for (const [name, value] of Object.entries(geometry)) {
      Object.defineProperty(messages, name, { value, configurable: true });
    }
    h.$('.thread-row[data-id="a"]').click();
    Object.defineProperty(h.$(".bubble.assistant"), "offsetTop", { value: 120, configurable: true });
    h.emit("state", baseState({ notchThreads: [thread("a")], selectedThread: { ...selected, messages: [...selected.messages, { id: "m2", role: "assistant", text: "next\n\n" + "word ".repeat(500) }] } }));
    Object.defineProperty(h.$$(".bubble.assistant")[1]!, "offsetTop", { value: 900, configurable: true });
    expect(h.$("#chatLatest")).not.toBeNull();
  });

  it("drops a landing shelf below the menu bar on external drag start and retracts on end", () => {
    const h = mount();
    h.emit("config", { notchFileDrop: true });
    h.emit("externalDrag", { active: true });
    expect(h.$("#shell").classList.contains("drag-shelf-open")).toBe(true);
    const expandedCompact = h.windowGeometry.at(-1);
    expect(expandedCompact?.[0]).toBe(false);
    expect(expandedCompact?.[2]).toBeGreaterThanOrEqual(76);

    h.emit("externalDrag", { active: false });
    expect(h.$("#shell").classList.contains("drag-shelf-open")).toBe(false);
  });

  it("filters clipboard items by Screenshots with preview thumbnail and opens the screenshots folder", () => {
    const h = mount();
    h.emit("clipboard", [
      { id: "t1", kind: "text", source: "clipboard", preview: "hello world", copiedAt: new Date().toISOString() },
      {
        id: "s1",
        kind: "image",
        source: "screenshot",
        name: "Screenshot 1.png",
        preview: "Screenshot 1.png (800×600)",
        thumb: "data:image/png;base64,AAAA",
        copiedAt: new Date().toISOString(),
      },
    ]);
    h.$("#notchBand").click();
    h.$('.tab[data-tab="clips"]').click();
    expect(h.$$(".clip-row").length).toBe(2);

    h.$('[data-clip-filter="screenshots"]').click();
    expect(h.$$(".clip-row").length).toBe(1);
    expect(h.$(".clip-row img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(h.$(".clip-row .clip-tag")?.textContent).toBe("Shot");

    h.$("#openScreenshotsBtn").click();
    expect(h.actions.at(-1)).toEqual({ type: "open-screenshots-folder" });
  });

  it("switches Clips between grid, list and compact layouts and saves the choice", () => {
    const h = mount();
    h.emit("config", { notchEnabled: true, notchShowClips: true, notchClipView: "grid" });
    h.emit("clipboard", [
      { id: "t1", kind: "text", source: "clipboard", text: "hello world", preview: "hello world", copiedAt: "2026-12-22T00:00:00.000Z" },
      { id: "i1", kind: "image", source: "clipboard", preview: "Image 10×10", thumb: "data:image/jpeg;base64,AAAA", copiedAt: "2026-12-22T00:00:00.000Z" },
    ]);
    h.$("#notchBand").click();
    h.$('.tab[data-tab="clips"]').click();
    expect(h.$(".clip-list")?.classList.contains("view-grid")).toBe(true);
    expect(h.$('[data-clip-view="grid"]')?.getAttribute("aria-checked")).toBe("true");
    expect(h.$('.clip-row[data-clip="t1"] .clip-tile-media')?.textContent).toBe("hello world");
    expect(h.$('.clip-row[data-clip="i1"] .clip-tile-media img')?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");

    h.$('[data-clip-view="compact"]').click();
    expect(h.actions.at(-1)).toEqual({ type: "set-notch-clip-view", view: "compact" });
    expect(h.$(".clip-list")?.classList.contains("view-compact")).toBe(true);
    expect(h.$(".clip-row img")).toBeNull();

    h.$('[data-clip-view="comfy"]').click();
    expect(h.$(".clip-list")?.classList.contains("view-comfy")).toBe(true);
    expect(h.$('.clip-row[data-clip="i1"] img')?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
  });

  it("drives Clips from the keyboard, selects with ⌘-click, and offers Undo after removing", async () => {
    const h = mount();
    h.emit("config", { notchEnabled: true, notchShowClips: true });
    const at = "2026-12-22T00:00:00.000Z";
    const text = (id: string, value: string) => ({
      id,
      kind: "text",
      source: "clipboard",
      text: value,
      preview: value.replaceAll("\n", " "),
      copiedAt: at,
    });
    h.emit("clipboard", [
      text("t1", "one\ntwo\nthree"),
      text("t2", "second"),
      { id: "f1", kind: "file", source: "drop", name: "notes.md", preview: "notes.md" },
    ]);
    h.$("#notchBand").click();
    h.$('.tab[data-tab="clips"]').click();
    // Only kinds that exist get a chip, each with its count.
    const chips = h.$$("[data-clip-filter]").filter((el) => !el.hidden);
    expect(chips.map((el) => el.textContent)).toEqual(["All", "Text2", "Files1"]);
    expect(h.$('.clip-row[data-clip="t1"] .clip-meta')?.textContent).toBe("3 lines");
    expect(h.$(".clip-row input[type=checkbox]")).not.toBeNull();
    expect(h.$(".clip-list")?.classList.contains("selecting")).toBe(false);

    key("ArrowDown");
    key("ArrowDown");
    expect(h.$(".clip-row.kb-active")?.getAttribute("data-clip")).toBe("t2");
    key("Enter");
    expect(h.actions.at(-1)).toEqual({ type: "update-clip", op: "copy", id: "t2" });
    key("p");
    expect(h.actions.at(-1)).toEqual({ type: "pin-clip", id: "t2", pinned: true });
    key("1", { metaKey: true });
    expect(h.actions.at(-1)).toEqual({ type: "update-clip", op: "copy", id: "t1" });

    key("Backspace");
    expect(h.actions.at(-1)).toEqual({ type: "update-clip", op: "remove", id: "t1" });
    await Promise.resolve();
    h.$('[data-act="undo-clips"]').click();
    expect(h.actions.at(-1)).toEqual({ type: "update-clip", op: "restore", id: "" });
    expect(h.$('[data-act="undo-clips"]')).toBeNull();

    h.$('.clip-row[data-clip="t2"] .clip-text').dispatchEvent(
      new MouseEvent("click", { bubbles: true, metaKey: true }),
    );
    expect(h.$(".clip-list")?.classList.contains("selecting")).toBe(true);
    expect(h.$(".clip-foot .clip-count")?.textContent).toBe("1 selected");
    h.$('.clip-row[data-clip="f1"] .clip-text').click();
    expect(h.$(".clip-foot .clip-count")?.textContent).toBe("2 selected");
    key("Escape");
    expect(h.$(".clip-list")?.classList.contains("selecting")).toBe(false);
    expect(h.$('[data-act="select-clips"]')).not.toBeNull();
  });

  it("announces a new screenshot, but not ones restored from the last session", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00.000Z"));
    try {
      const h = mount();
      h.emit("config", { notchEnabled: true, notchShowClips: true });
      const shot = (id: string, copiedAt: string) => ({
        id,
        kind: "image",
        source: "screenshot",
        preview: id,
        copiedAt,
      });
      const old = shot("old", "2026-12-21T12:00:00.000Z");
      h.emit("clipboard", [old]);
      expect(h.$("#dropNotice").textContent).toBe("Save to Clips");
      h.emit("clipboard", [shot("new", "2026-12-22T11:59:59.000Z"), old]);
      expect(h.$("#dropNotice").textContent).toBe("Screenshot saved to Clips");
    } finally {
      vi.useRealTimers();
    }
  });

  it("explains when macOS blocks the screenshot folder and offers both fixes", () => {
    const h = mount();
    h.emit("config", { notchEnabled: true, notchShowClips: true });
    h.$("#notchBand").click();
    h.$('.tab[data-tab="clips"]').click();
    expect(h.$(".clip-alert")).toBeNull();
    h.emit("screenshotAccess", { blocked: true, folder: "Desktop" });
    expect(h.$(".clip-alert")?.textContent).toContain("your Desktop folder");
    h.$('[data-act="screenshot-allow"]').click();
    expect(h.actions.at(-1)).toEqual({ type: "fix-screenshot-access", fix: "allow" });
    h.$('[data-act="screenshot-redirect"]').click();
    expect(h.actions.at(-1)).toEqual({ type: "fix-screenshot-access", fix: "redirect" });
    h.emit("screenshotAccess", { blocked: false, folder: "Desktop" });
    expect(h.$(".clip-alert")).toBeNull();
  });

  it("answers single-select and custom questions directly inside the notch without bouncing to T3", () => {
    const h = mount();
    const pendingQuestion = {
      environmentId: "env",
      threadId: "q1",
      threadTitle: "Pick deploy mode",
      requestId: "req-q1",
      answerableFromDial: true,
      responseCapability: "live",
      dismissible: true,
      questions: [
        {
          id: "mode",
          header: "Deploy",
          question: "Which target should we deploy to?",
          multiSelect: false,
          allowCustomAnswer: true,
          options: [
            { label: "Staging", description: "Deploy to staging first", value: "staging" },
            { label: "Production", description: "Ship directly to prod", value: "prod" },
          ],
        },
      ],
    };
    h.emit(
      "state",
      baseState({
        waitingCount: 1,
        questionCount: 1,
        notchThreads: [
          thread("q1", {
            title: "Pick deploy mode",
            status: "waiting",
            pendingRequestKind: "user_input",
            pendingRequestId: "req-q1",
            pendingRequestSummary: "Which target should we deploy to?",
          }),
        ],
        topPendingQuestion: pendingQuestion,
        selectedThread: {
          environmentId: "env",
          threadId: "q1",
          title: "Pick deploy mode",
          status: "waiting",
          messages: [{ id: "m1", role: "assistant", text: "Ready to deploy." }],
          pendingUserInput: pendingQuestion,
        },
      }),
    );

    // Compact notch uses clean violet question styling rather than murky amber.
    expect(h.$("#emblem").classList.contains("question")).toBe(true);
    expect(h.$("#wingRight .wing-chip.question")).not.toBeNull();
    expect(h.$("#wingRight .proj-logo")).toBeNull();

    // Open the thread in the notch: choice dock renders inline and hides the regular reply box.
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="q1"]').click();
    const dock = h.$("#chatActionDock");
    expect(dock.hidden).toBe(false);
    expect(dock.textContent).toContain("Which target should we deploy to?");
    expect(h.$(".chat-compose").hidden).toBe(true);

    // Clicking an option immediately submits respond-user-input inside the notch.
    h.$<HTMLButtonElement>('#chatActionDock [data-q-opt="0"]').click();
    expect(h.actions.at(-1)).toEqual({
      type: "respond-user-input",
      environmentId: "env",
      threadId: "q1",
      requestId: "req-q1",
      answers: { mode: "staging" },
    });
  });

  it("supports multi-select choices, custom answers, and inline Always/Allow/Decline approvals in the notch", () => {
    const h = mount();
    const multiQuestion = {
      environmentId: "env",
      threadId: "q2",
      threadTitle: "Choose checks",
      requestId: "req-q2",
      answerableFromDial: false,
      responseCapability: "live",
      questions: [
        {
          id: "checks",
          header: "Checks",
          question: "Which checks should run?",
          multiSelect: true,
          allowCustomAnswer: true,
          options: [
            { label: "Lint", description: "Run linter", value: "lint" },
            { label: "Tests", description: "Run unit tests", value: "test" },
          ],
        },
      ],
    };
    h.emit(
      "state",
      baseState({
        waitingCount: 1,
        notchThreads: [
          thread("q2", {
            title: "Choose checks",
            status: "waiting",
            pendingRequestKind: "user_input",
            pendingRequestId: "req-q2",
          }),
        ],
        selectedThread: {
          environmentId: "env",
          threadId: "q2",
          title: "Choose checks",
          status: "waiting",
          messages: [],
          pendingUserInput: multiQuestion,
        },
      }),
    );

    h.$("#notchBand").click();
    h.$('.thread-row[data-id="q2"]').click();
    h.$<HTMLButtonElement>('#chatActionDock [data-q-opt="0"]').click();
    h.$<HTMLButtonElement>('#chatActionDock [data-q-opt="1"]').click();
    h.$<HTMLButtonElement>("#chatActionDock [data-q-submit]").click();
    expect(h.actions.at(-1)).toEqual({
      type: "respond-user-input",
      environmentId: "env",
      threadId: "q2",
      requestId: "req-q2",
      answers: { checks: ["lint", "test"] },
    });

    // Now switch to an approval card and test Allow for session ("Always").
    h.emit(
      "state",
      baseState({
        waitingCount: 1,
        notchThreads: [
          thread("q2", {
            title: "Choose checks",
            status: "waiting",
            pendingRequestKind: "approval",
            pendingRequestId: "req-a1",
            pendingRequestSummary: "pnpm test",
          }),
        ],
        selectedThread: {
          environmentId: "env",
          threadId: "q2",
          title: "Choose checks",
          status: "waiting",
          messages: [],
          pendingApproval: {
            environmentId: "env",
            threadId: "q2",
            threadTitle: "Choose checks",
            requestId: "req-a1",
            summary: "pnpm test",
            requestKind: "command",
            detail: "pnpm test",
            canAllowForSession: true,
            responseCapability: "live",
          },
        },
      }),
    );
    expect(h.$("#chatActionDock").classList.contains("is-approval")).toBe(true);
    expect(h.$(".chat-compose").hidden).toBe(false);
    h.$<HTMLButtonElement>('#chatActionDock [data-act-dock="allow-session"]').click();
    expect(h.actions.at(-1)).toEqual({
      type: "approve-request",
      environmentId: "env",
      threadId: "q2",
      requestId: "req-a1",
      decision: "acceptForSession",
    });
  });

  it("measures right-wing child content rather than the 1fr grid track so compact notch stays sleek", async () => {
    const h = mount();
    h.emit("state", baseState({ unseenResultCount: 1 }));
    const wingRight = h.$("#wingRight");
    const chip = h.$("#wingRight .wing-chip");
    // Simulate a wide 1fr grid track (143px) containing a small 48px "1 new" chip.
    Object.defineProperty(wingRight, "scrollWidth", { configurable: true, value: 143 });
    chip.getBoundingClientRect = () =>
      ({ width: 48, height: 20, top: 0, left: 0, right: 48, bottom: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    h.emit("state", baseState({ unseenResultCount: 1 }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    // CAM_W (185) + 2 * (48 + 18) = 317px, NOT latched at 456px.
    const shellW = Number.parseInt(h.$("#shell").style.getPropertyValue("--shell-w"), 10);
    expect(shellW).toBeLessThanOrEqual(330);
    expect(shellW).toBeGreaterThanOrEqual(290);
  });

  it("enhances Quick Chat prompts in the background when leaving the chat and supports Undo", async () => {
    let resolveEnhance!: (val: { ok: boolean; text?: string; model?: string }) => void;
    const h = mount(true, undefined, undefined, () =>
      new Promise((resolve) => {
        resolveEnhance = resolve;
      }),
    );
    h.emit(
      "state",
      baseState({
        notchThreads: [thread("t1", { title: "Quick Fix" })],
        selectedThread: {
          environmentId: "env",
          threadId: "t1",
          title: "Quick Fix",
          status: "idle",
          messages: [],
        },
      }),
    );
    h.$("#notchBand").click();
    h.$('.thread-row[data-id="t1"]').click();

    const input = h.$<HTMLTextAreaElement>("#chatInput");
    input.value = "fix notch pill";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    h.$<HTMLButtonElement>("#chatEnhance").click();
    expect(h.$<HTMLButtonElement>("#chatEnhance").classList.contains("busy")).toBe(true);

    // Leave chat back to thread list while enhancement is still in flight
    h.$<HTMLButtonElement>("#chatBack").click();
    resolveEnhance({ ok: true, text: "Tighten the Notch pill layout and padding.", model: "Mini" });
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Return to the same chat: enhanced draft is persisted and Undo restores original!
    h.$('.thread-row[data-id="t1"]').click();
    expect(h.$<HTMLTextAreaElement>("#chatInput").value).toBe(
      "Tighten the Notch pill layout and padding.",
    );
    expect(h.$("#chatNotice").textContent).toContain("Enhanced");
    h.$<HTMLButtonElement>('#chatNotice [data-notice-act="undo-enhance"]').click();
    expect(h.$<HTMLTextAreaElement>("#chatInput").value).toBe("fix notch pill");
  });
});

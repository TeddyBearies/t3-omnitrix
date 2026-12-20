import type {
  DesktopOmnitrixAction,
  DesktopOmnitrixClip,
  DesktopOmnitrixOverlayConfig,
  DesktopOmnitrixOverlayState,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { act, render } from "../../../test/render";
import { OmnitrixDesktopDialRoot, type OmnitrixOverlayApi } from "./OmnitrixDesktopDialRoot";

interface Call {
  readonly name: string;
  readonly args: ReadonlyArray<unknown>;
}

interface FakeOverlay {
  readonly calls: Call[];
  readonly api: OmnitrixOverlayApi;
  emitState: (state: Partial<DesktopOmnitrixOverlayState>) => void;
  emitConfig: (config: Partial<DesktopOmnitrixOverlayConfig>) => void;
  emitClipboard: (clips: ReadonlyArray<DesktopOmnitrixClip>) => void;
  emitSummon: () => void;
  emitClose: () => void;
}

function makeFakeOverlay(): FakeOverlay {
  const calls: Call[] = [];
  let stateListener: ((value: DesktopOmnitrixOverlayState) => void) | null = null;
  let configListener: ((value: DesktopOmnitrixOverlayConfig) => void) | null = null;
  let clipboardListener: ((value: ReadonlyArray<DesktopOmnitrixClip>) => void) | null = null;
  let summonListener: (() => void) | null = null;
  let closeListener: (() => void) | null = null;

  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push({ name, args });
    };

  const api: OmnitrixOverlayApi = {
    onState: (listener) => {
      stateListener = listener;
      return () => {
        stateListener = null;
      };
    },
    onConfig: (listener) => {
      configListener = listener;
      return () => {
        configListener = null;
      };
    },
    onSummonDial: (listener) => {
      summonListener = listener;
      return () => {
        summonListener = null;
      };
    },
    onCloseDial: (listener) => {
      closeListener = listener;
      return () => {
        closeListener = null;
      };
    },
    onClipboard: (listener) => {
      clipboardListener = listener;
      return () => {
        clipboardListener = null;
      };
    },
    setDialOpen: record("setDialOpen"),
    setMouseInteractive: record("setMouseInteractive"),
    moveDialWindow: record("moveDialWindow"),
    snapDialToEdge: record("snapDialToEdge"),
    endDialDrag: record("endDialDrag"),
    hideDialWindow: record("hideDialWindow"),
    openQuickChat: record("openQuickChat"),
    dispatchAction: record("dispatchAction") as (action: DesktopOmnitrixAction) => void,
    requestState: record("requestState"),
    setDropActive: record("setDropActive"),
    captureClips: async (items) => {
      calls.push({ name: "captureClips", args: [items] });
      return { ids: ["c1"], addedIds: ["c1"], skipped: 0 };
    },
    readClips: async () => ({ files: [], texts: [] }),
    updateClip: async () => true,
    attachClips: async (action) => {
      calls.push({ name: "attachClips", args: [action] });
      return true;
    },
  };

  return {
    calls,
    api,
    emitState: (partial) => {
      stateListener?.({
        activeCount: 0,
        waitingCount: 0,
        threads: [],
        projects: [],
        selectedThread: null,
        ...partial,
      });
    },
    emitConfig: (partial) => {
      configListener?.({
        notchEnabled: true,
        hideNotchInFullscreen: true,
        notchScreenShareStealth: false,
        quickChatEnabled: true,
        quickChatHotkey: "Alt+Space",
        quickChatScreenShareStealth: false,
        ...partial,
      });
    },
    emitClipboard: (clips) => clipboardListener?.(clips),
    emitSummon: () => summonListener?.(),
    emitClose: () => closeListener?.(),
  };
}

function pointer(el: Element, type: string, at: { x: number; y: number }) {
  el.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 1,
      screenX: at.x,
      screenY: at.y,
      clientX: at.x,
      clientY: at.y,
    }),
  );
}

function coreEl(): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>('[data-testid="omnitrix-watch-core"]');
  if (!el) throw new Error("system dial core not found");
  return el;
}

function podButtons(): HTMLButtonElement[] {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-testid="omnitrix-wheel-pod"]'),
  );
}

const FIXED_UPDATED_AT = "2026-12-13T00:00:00.000Z";
const named = (fake: FakeOverlay, name: string) => fake.calls.filter((c) => c.name === name);

describe("unified system dial (shared React watch)", () => {
  it("opens on a tap, ignores the opening click, runs a pod and shrinks after closing", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);
    await act(() => {
      fake.emitConfig({ notchEnabled: true, quickChatEnabled: true, dialPinned: false });
      fake.emitState({
        wheelActions: [
          { id: "next-waiting", label: "Next waiting", category: "Urgent", kind: "leaf" },
          { id: "live-threads", label: "Live threads", category: "Action", kind: "branch" },
          { id: "new-thread", label: "New thread", category: "Action", kind: "branch" },
          { id: "quick-chat", label: "Quick chat", category: "Action", kind: "leaf" },
          { id: "usage-quotas", label: "Usage quotas", category: "Workspace", kind: "leaf" },
          { id: "pull-requests", label: "Pull requests", category: "Workspace", kind: "branch" },
          { id: "settings", label: "Settings", category: "System", kind: "leaf" },
        ],
      });
    });

    const core = coreEl();
    await act(() => {
      pointer(core, "pointerdown", { x: 38, y: 38 });
      pointer(core, "pointermove", { x: 40, y: 39 });
      pointer(core, "pointerup", { x: 40, y: 39 });
      core.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });

    expect(named(fake, "moveDialWindow")).toEqual([]);
    expect(named(fake, "setDialOpen").map((c) => c.args[0])).toEqual([true]);
    expect(named(fake, "dispatchAction")).toEqual([]);

    const pods = podButtons();
    expect(pods.map((p) => p.getAttribute("aria-label"))).toEqual([
      "Next waiting",
      "Live threads",
      "New thread",
      "Quick chat",
      "Usage quotas",
      "Pull requests",
      "Settings",
      "Clips",
    ]);
    // Uses the exact same OmnitrixGlyphs SVG icons as the in-app watch.
    expect(pods.every((p) => p.querySelector("svg"))).toBe(true);

    // Single click rotates and engages Settings immediately.
    await act(() => {
      document.querySelector<HTMLButtonElement>('[data-pod-id="settings"]')!.click();
    });
    expect(named(fake, "dispatchAction").map((c) => c.args[0])).toEqual([
      { type: "open-settings" },
    ]);

    // Closing waits for the collapse animation before shrinking the OS window.
    expect(named(fake, "setDialOpen").map((c) => c.args[0])).toEqual([true]);
    await expect
      .poll(() => named(fake, "setDialOpen").map((c) => c.args[0]))
      .toEqual([true, false]);
    void screen;
  });

  it("re-sends interactivity after opening so pods are clickable at once", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);
    await act(() => {
      window.dispatchEvent(new PointerEvent("pointermove", { clientX: 38, clientY: 38 }));
    });
    expect(named(fake, "setMouseInteractive").at(-1)?.args[0]).toBe(true);

    const core = coreEl();
    await act(() => {
      pointer(core, "pointerdown", { x: 38, y: 38 });
      pointer(core, "pointerup", { x: 38, y: 38 });
    });

    const before = named(fake, "setMouseInteractive").length;
    const rect = coreEl().getBoundingClientRect();
    await act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
    });
    const after = named(fake, "setMouseInteractive");
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)?.args).toEqual([true, true]);
    void screen;
  });

  it("drags only after a real move and reports the drag end instead of opening", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);
    const core = coreEl();

    await act(() => {
      pointer(core, "pointerdown", { x: 100, y: 100 });
      pointer(core, "pointermove", { x: 102, y: 101 });
    });
    expect(named(fake, "moveDialWindow")).toEqual([]);

    await act(() => {
      pointer(core, "pointermove", { x: 130, y: 120 });
      pointer(core, "pointermove", { x: 140, y: 125 });
      pointer(core, "pointerup", { x: 140, y: 125 });
    });
    expect(named(fake, "moveDialWindow").map((c) => c.args)).toEqual([
      [30, 20],
      [10, 5],
    ]);
    expect(named(fake, "endDialDrag").length).toBe(1);
    expect(named(fake, "setDialOpen")).toEqual([]);
    void screen;
  });

  it("shows ring states, not numbers, explains empty pods, and closes on outside focus", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);

    await act(() => {
      fake.emitState({
        activeCount: 2,
        waitingCount: 0,
        threads: [
          {
            id: "a",
            environmentId: "env-1",
            projectId: "p-1",
            projectName: "App",
            title: "Running thread",
            status: "running",
            updatedAt: FIXED_UPDATED_AT,
          },
        ],
      });
    });
    expect(coreEl().getAttribute("data-alert-state")).toBe("running");
    expect(coreEl().title).toContain("Agent running");

    await act(() => {
      fake.emitState({
        activeCount: 0,
        waitingCount: 1,
        questionCount: 1,
        threads: [
          {
            id: "a",
            environmentId: "env-1",
            projectId: "p-1",
            projectName: "App",
            title: "Question thread",
            status: "waiting",
            pendingRequestKind: "user_input",
            updatedAt: FIXED_UPDATED_AT,
          },
        ],
      });
    });
    expect(coreEl().getAttribute("data-alert-state")).toBe("question");
    expect(coreEl().textContent ?? "").not.toMatch(/\d/);

    await act(() => {
      fake.emitState({ activeCount: 0, waitingCount: 0, threads: [] });
    });
    expect(coreEl().getAttribute("data-alert-state")).toBe("idle");

    // Keyboard: Enter on focused core opens; slot 0 is Quick chat (6 calm default slots).
    await act(() => {
      coreEl().focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(named(fake, "setDialOpen").map((c) => c.args[0])).toEqual([true]);
    expect(podButtons()).toHaveLength(6);

    // Clicking an empty branch pod (Live threads) shows an actionable New thread pod inside.
    await act(() => {
      document.querySelector<HTMLButtonElement>('[data-pod-id="live-threads"]')!.click();
    });
    expect(podButtons().map((p) => p.getAttribute("aria-label"))).toEqual(["New thread"]);
    // Core stays an engage button at nested depth (Back lives in breadcrumb chip).
    expect(coreEl().getAttribute("aria-label")).toBe("Engage New thread");
    expect(document.querySelector('[data-testid="omnitrix-breadcrumb"]')).not.toBeNull();

    await act(() => {
      fake.emitState({ activeCount: 0, waitingCount: 0, activityStale: true });
    });
    expect(coreEl().getAttribute("data-alert-state")).toBe("stale");

    // Outside-focus close IPC collapses the dial cleanly.
    await act(() => {
      fake.emitClose();
    });
    expect(coreEl().getAttribute("data-open")).toBe("false");
    await expect
      .poll(() => named(fake, "setDialOpen").map((c) => c.args[0]))
      .toEqual([true, false]);
    void screen;
  });

  it("hides Quick chat when the notch is off", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);
    await act(() => {
      fake.emitConfig({ notchEnabled: false, quickChatEnabled: true });
      fake.emitState({
        wheelActions: [
          { id: "live-threads", label: "Live threads", category: "Action", kind: "branch" },
          { id: "quick-chat", label: "Quick chat", category: "Action", kind: "leaf" },
          { id: "settings", label: "Settings", category: "System", kind: "leaf" },
        ],
      });
      fake.emitSummon();
    });
    const labels = podButtons().map((p) => p.getAttribute("aria-label"));
    expect(labels).not.toContain("Quick chat");
    void screen;
  });

  it("shares 1:1 nested rings, model picker, and inline slash prompts with the in-app watch", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);
    await act(() => {
      fake.emitConfig({ notchEnabled: true, quickChatEnabled: true, dialFileDrop: true });
      fake.emitState({
        activeThread: {
          environmentId: "env-1",
          threadId: "t-1",
          title: "Main thread",
          isRunning: false,
          modelSelection: { instanceId: "claude", model: "claude-sonnet" },
          runtimeMode: "auto-accept-edits",
          interactionMode: "default",
        },
        favoriteModels: [
          {
            id: "claude::claude-sonnet",
            label: "Claude Sonnet",
            providerLabel: "Claude",
            selection: { instanceId: "claude", model: "claude-sonnet" },
          },
          {
            id: "codex::gpt-5",
            label: "GPT-5",
            providerLabel: "Codex",
            selection: { instanceId: "codex", model: "gpt-5" },
          },
        ],
        wheelLoadout: {
          activeIds: ["live-threads", "slash-hub", "model-picker", "tools-hub"],
          customSlashActions: [],
          customBranches: [],
          contextOverrides: {},
        },
      });
      fake.emitSummon();
    });

    // Clips live inside Tools when Tools is present (no extra bolt-on root pod).
    expect(podButtons().map((p) => p.getAttribute("aria-label"))).toEqual([
      "Live threads",
      "Slash powers",
      "Model",
      "Tools",
    ]);

    // Hovering any pod live-previews it in the center core without spinning.
    const modelBtn = document.querySelector<HTMLButtonElement>('[data-pod-id="model-picker"]')!;
    await act(() => {
      modelBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(coreEl().getAttribute("aria-label")).toBe("Engage Model");

    // 1-clicking Model opens the nested Models ring and 1-clicking GPT-5 switches the thread's model.
    await act(() => {
      modelBtn.click();
    });
    expect(podButtons().map((p) => p.getAttribute("aria-label"))).toEqual([
      "Claude Sonnet",
      "GPT-5",
    ]);
    await act(() => {
      document.querySelector<HTMLButtonElement>('[data-pod-id="model:codex::gpt-5"]')!.click();
    });
    expect(named(fake, "dispatchAction").map((c) => c.args[0])).toEqual([
      {
        type: "set-model-selection",
        environmentId: "env-1",
        threadId: "t-1",
        modelSelection: { instanceId: "codex", model: "gpt-5" },
      },
    ]);
    void screen;
  });

  it("supports two-speed auto-expanding Drop Ring with target routing and 18px guard", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);

    await act(() => {
      fake.emitConfig({ notchEnabled: true, quickChatEnabled: true, dialFileDrop: true });
      fake.emitState({
        activeCount: 0,
        waitingCount: 0,
        threads: [
          {
            id: "t-1",
            environmentId: "env-1",
            projectId: "p-1",
            projectName: "App",
            title: "Current chat",
            status: "idle",
            updatedAt: FIXED_UPDATED_AT,
          },
          {
            id: "t-2",
            environmentId: "env-1",
            projectId: "p-1",
            projectName: "App",
            title: "Other chat",
            status: "waiting",
            updatedAt: FIXED_UPDATED_AT,
          },
        ],
        projects: [{ id: "p-1", environmentId: "env-1", name: "App", cwd: "/tmp/app" }],
        dropTarget: { environmentId: "env-1", threadId: "t-1", title: "Current chat" },
      });
    });

    const surface = document.querySelector<HTMLDivElement>('[data-testid="omnitrix-system-dial"]')!;
    const makeDragEvent = (type: string, x: number, y: number) => {
      const dt = new DataTransfer();
      dt.items.add(new File(["hello"], "note.txt", { type: "text/plain" }));
      const ev = new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
      Object.defineProperty(ev, "dataTransfer", { value: dt });
      return ev;
    };

    // Dwell >= 200ms over the closed orb blooms the 4-target Drop Ring.
    await act(() => {
      surface.dispatchEvent(makeDragEvent("dragover", 40, 40));
    });
    expect(document.querySelector('[data-drop-ring="true"]')).toBeNull();

    await expect
      .poll(() => document.querySelector('[data-drop-ring="true"]'))
      .not.toBeNull();
    const dropPods = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="omnitrix-drop-pod"]'),
    );
    expect(dropPods.map((p) => p.getAttribute("data-drop-target-id"))).toEqual([
      "drop:thread:env-1:t-1",
      "drop:thread:env-1:t-2",
      "drop:new-thread",
      "drop:clips",
    ]);

    // Before moving >= 18px, outer pods stay unarmed so corner clamping can never steal the drop.
    const clipsPod = document.querySelector<HTMLElement>('[data-drop-target-id="drop:clips"]')!;
    await act(() => {
      clipsPod.dispatchEvent(makeDragEvent("dragover", 45, 42));
    });
    expect(clipsPod.getAttribute("data-drop-highlighted")).toBeNull();

    // Move cursor >= 18px to arm outer pods, hover Clips, and drop there (capture only, no attach).
    await act(() => {
      surface.dispatchEvent(makeDragEvent("dragover", 80, 40));
    });
    await act(() => {
      clipsPod.dispatchEvent(makeDragEvent("dragover", 80, 40));
    });
    expect(clipsPod.getAttribute("data-drop-highlighted")).toBe("true");
    await act(() => {
      clipsPod.dispatchEvent(makeDragEvent("drop", 80, 40));
    });
    await expect.poll(() => named(fake, "captureClips").length).toBe(1);
    expect(named(fake, "attachClips")).toEqual([]);
    expect(document.querySelector('[data-drop-ring="true"]')).toBeNull();
    void screen;
  });

  it("offers inline custom answer and Answer in Notch on pending questions", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);

    await act(() => {
      fake.emitConfig({ notchEnabled: true, quickChatEnabled: true });
      fake.emitState({
        activeCount: 0,
        waitingCount: 1,
        questionCount: 1,
        topPendingQuestion: {
          environmentId: "env-1",
          threadId: "t-q",
          threadTitle: "Design question",
          requestId: "req-1",
          answerableFromDial: true,
          questions: [
            {
              id: "q1",
              header: "Color",
              question: "Pick a color?",
              allowCustomAnswer: true,
              options: [
                { label: "Emerald", description: "Default green" },
                { label: "Amber", description: "Warm yellow" },
              ],
            },
          ],
        },
      });
      fake.emitSummon();
    });

    // Slot 0 automatically promotes to Answer (approvals) while staying at 6 calm pods.
    expect(podButtons()).toHaveLength(6);
    await act(() => {
      document.querySelector<HTMLButtonElement>('[data-pod-id="approvals"]')!.click();
    });
    expect(podButtons().map((p) => p.getAttribute("aria-label"))).toEqual([
      "Emerald",
      "Amber",
      "Other…",
      "Answer in Notch",
    ]);

    // Clicking Other… opens inline prompt inside the Watch core and submits custom answer.
    await act(() => {
      document.querySelector<HTMLButtonElement>('[data-pod-id="question:custom:q1"]')!.click();
    });
    const form = document.querySelector<HTMLFormElement>('[data-testid="omnitrix-inline-prompt"]')!;
    expect(form).not.toBeNull();
    const input = form.querySelector<HTMLInputElement>("input")!;
    await act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Cobalt blue");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(named(fake, "dispatchAction")).toContainEqual({
      name: "dispatchAction",
      args: [
        {
          type: "respond-user-input",
          environmentId: "env-1",
          threadId: "t-q",
          requestId: "req-1",
          answers: { q1: "Cobalt blue" },
        },
      ],
    });
    void screen;
  });

  it("renders bezel satellites and morphs the dynamic capsule inline on overflow", async () => {
    const fake = makeFakeOverlay();
    await using screen = await render(<OmnitrixDesktopDialRoot overlay={fake.api} />);

    await act(() => {
      fake.emitState({
        activeCount: 0,
        waitingCount: 0,
        threads: [],
        projects: [],
        selectedThread: null,
      });
      fake.emitSummon();
    });

    const satellites = document.querySelector('[data-testid="omnitrix-bezel-satellites"]');
    expect(satellites).not.toBeNull();
    const pinBtn = satellites!.querySelector<HTMLButtonElement>(
      'button[aria-label="Pin dial over all apps"]',
    );
    expect(pinBtn).not.toBeNull();
    await act(() => {
      pinBtn!.click();
    });
    expect(named(fake, "dispatchAction").at(-1)?.args[0]).toEqual({
      type: "toggle-dial-pin",
      pinned: true,
    });

    const dock = document.querySelector('[data-testid="omnitrix-dock"]')!;
    const moreBtn = dock.querySelector<HTMLButtonElement>('button[aria-label="More dial options"]');
    expect(moreBtn).not.toBeNull();
    await act(() => {
      moreBtn!.click();
    });
    const inlineMenu = dock.querySelector('[data-testid="omnitrix-overflow-menu"]');
    expect(inlineMenu).not.toBeNull();
    expect(inlineMenu!.textContent).toContain("Dock");
    expect(inlineMenu!.textContent).toContain("Settings");
    expect(inlineMenu!.textContent).toContain("Hide");
    expect(inlineMenu!.textContent).toContain("Turn off");

    const closeBtn = satellites!.querySelector<HTMLButtonElement>('button[aria-label="Close dial"]');
    expect(closeBtn).not.toBeNull();
    await act(() => {
      closeBtn!.click();
    });
    expect(coreEl().getAttribute("data-open")).toBe("false");
    void screen;
  });
});

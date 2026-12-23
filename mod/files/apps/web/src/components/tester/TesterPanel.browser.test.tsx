import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type TesterCommand,
  type TesterState,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { create } from "zustand";

import { useTesterMemoryStore } from "~/state/testerMemory";
import { useTesterPreferencesStore } from "~/testerPreferencesStore";
import { render } from "../../../test/render";
import type { TesterPreflight } from "./setup/setupFlow.logic";
import {
  bugFixture,
  READY,
  runFixture,
  stateFixture,
  TEST_MODEL,
  TEST_SUGGESTIONS,
  TEST_TARGET,
} from "./tester.test-fixtures";
import TesterPanel from "./TesterPanel";
import { pressTesterShortcut } from "./testerShortcuts";

type Action = TesterCommand["action"];

/** Stands in for the server: state the panel reads, and a record of what it asked for. */
const server = vi.hoisted(() => ({
  current: null as null | {
    state: TesterState;
    preflight: TesterPreflight;
    error: string | null;
    threadExists: boolean;
    sees: "sees" | "text-only";
  },
  actions: [] as Action[],
  notify: () => {},
}));
const useServer = create<{ version: number }>()(() => ({ version: 0 }));
server.notify = () => useServer.setState((state) => ({ version: state.version + 1 }));

function patchServer(patch: Partial<NonNullable<typeof server.current>>) {
  server.current = { ...server.current!, ...patch };
  server.notify();
}
function patchState(patch: Partial<TesterState>) {
  patchServer({ state: { ...server.current!.state, ...patch } });
}

async function command(action: Action) {
  server.actions.push(action);
  const { state, sees } = server.current!;
  if (action._tag === "checkModel") {
    const { instanceId, model } = action.modelSelection;
    const modelCheck = { instanceId, model, result: sees, checkedAt: 1 };
    patchState({ modelChecks: [...(state.modelChecks ?? []), modelCheck] });
    return { state: server.current!.state, modelCheck };
  }
  if (action._tag === "start") {
    patchState({
      activeRunId: action.id,
      runs: [
        runFixture({
          id: action.id,
          setup: action.setup,
          phase: "running",
          outcome: null,
          finishedAt: null,
          checks: [
            { id: "check-1-desktop", title: "Apply a coupon", result: "running" },
            { id: "check-2-desktop", title: "Empty the cart", result: "waiting" },
          ],
        }),
        ...state.runs,
      ],
    });
  }
  return { state: server.current!.state };
}

vi.mock("~/state/testerAtoms", () => ({
  useTesterSession: () => {
    useServer();
    const { state, error } = server.current!;
    return {
      state,
      activeRun: state.runs.find((run) => run.id === state.activeRunId) ?? state.runs[0] ?? null,
      suggestions: TEST_SUGGESTIONS,
      loading: false,
      busy: false,
      error,
      clearError: () => patchServer({ error: null }),
      refresh: async () => {},
      dispatchCommand: command,
      loadStepEvidence: async () => null,
      evidenceCache: {},
    };
  },
  useTesterPreflight: () => {
    useServer();
    return { preflight: server.current!.preflight, check: async () => server.current!.preflight };
  },
}));

vi.mock("~/state/entities", async (original) => ({
  ...(await original<typeof import("~/state/entities")>()),
  useThreadShell: () =>
    server.current!.threadExists
      ? { projectId: ProjectId.make("project"), modelSelection: TEST_MODEL, runtime: null }
      : null,
}));

const PROVIDER: ServerProvider = {
  instanceId: TEST_MODEL.instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: "Claude",
  supportsTextGeneration: true,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: new Date(0).toISOString(),
  models: [{ slug: TEST_MODEL.model, name: "Claude Test", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
};
const CODEX: ServerProvider = {
  ...PROVIDER,
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  displayName: "Codex",
  models: [{ slug: "codex-test", name: "Codex Test", isCustom: false, capabilities: null }],
};
const PROVIDERS = new Map([["env", [PROVIDER, CODEX]]]);
vi.mock("~/state/environments", async (original) => ({
  ...(await original<typeof import("~/state/environments")>()),
  useEnvironmentProviders: () => PROVIDERS,
}));

const threadRef = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread"));

function show(width = 728, height = 860) {
  return render(
    <div data-testid="panel" style={{ width, height, display: "flex", flexDirection: "column" }}>
      <TesterPanel threadRef={threadRef} visible />
    </div>,
  );
}
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const lastAction = () => server.actions.at(-1);

/** Each test gets its own server and starts as a person who never opened Tester. */
function freshServer(): Disposable {
  localStorage.clear();
  useTesterPreferencesStore.setState({ byProject: {}, defaultModels: {} });
  useTesterMemoryStore.setState({ byThread: {} });
  server.actions.length = 0;
  server.current = {
    state: stateFixture(),
    preflight: { status: "done", capabilities: READY },
    error: null,
    threadExists: true,
    sees: "sees",
  };
  return {
    [Symbol.dispose]() {
      server.current = null;
    },
  };
}

describe("setting up a test", () => {
  it("gets a first-time user to a running test with only the main button", async () => {
    using _server = freshServer();
    await using screen = await show();
    for (const question of [
      "What do you want to test?",
      "What should it check?",
      "Who should test it?",
    ]) {
      await expect.element(screen.getByRole("heading", { name: question })).toBeVisible();
      await userEvent.click(button("Continue"));
    }
    await expect.element(screen.getByText(/Not checked yet/)).toBeVisible();
    await userEvent.click(button("Check and continue"));
    await expect
      .element(screen.getByRole("heading", { name: "What should happen while it runs?" }))
      .toBeVisible();
    await userEvent.click(button("Continue"));
    await expect.element(screen.getByText(/AI tester will run 2 checks/)).toBeVisible();
    await userEvent.click(button("Start test"));

    expect(lastAction()).toMatchObject({
      _tag: "start",
      setup: {
        url: "http://localhost:5173/",
        checks: TEST_SUGGESTIONS.suggestedChecks,
        testerModel: TEST_MODEL,
      },
    });
    await expect.element(screen.getByText("1 of 2")).toBeVisible();
    await expect.element(button("Stop")).toBeVisible();
  });

  it("lets a returning user start with one click", async () => {
    using _server = freshServer();
    useTesterPreferencesStore.getState().update("env:project", { setupDone: true });
    patchState({ modelChecks: [{ ...TEST_MODEL, result: "sees", checkedAt: 1 }] });
    await using _screen = await show();
    await userEvent.click(button("Start test"));
    expect(server.actions.map((action) => action._tag)).toEqual(["start"]);
  });

  it("stops at a model that can't see, and offers page text instead", async () => {
    using _server = freshServer();
    patchServer({ sees: "text-only" });
    await using screen = await show();
    await userEvent.click(button("Continue"));
    await userEvent.click(button("Use recommended for the rest"));
    await expect
      .element(screen.getByRole("heading", { name: "Which AI should do the testing?" }))
      .toBeVisible();
    await userEvent.click(button("Check and continue"));
    await expect.element(screen.getByText(/Can't see screenshots/)).toBeVisible();
    await expect.element(button("Continue")).toBeDisabled();
    await userEvent.click(button("Use text only"));
    await userEvent.click(button("Use recommended for the rest"));
    await userEvent.click(button("Start test"));
    expect(lastAction()).toMatchObject({ _tag: "start", setup: { textOnly: true } });
  });

  it("reopens the one answer that stopped working, and keeps the others", async () => {
    using _server = freshServer();
    useTesterPreferencesStore.getState().update("env:project", { setupDone: true });
    patchServer({
      preflight: {
        status: "done",
        capabilities: {
          ...READY,
          ready: false,
          setupReason: "localhost:5173 isn't responding.",
          setupAction: "Start the app, then try again.",
          blockedBy: "app",
        },
      },
    });
    await using screen = await show();
    await expect
      .element(screen.getByText(/Needs another look. localhost:5173 isn't responding/))
      .toBeVisible();
    await expect.element(button(/^Goal: What I just changed, 2 checks, ready/)).toBeVisible();
    await expect.element(button("Start test")).not.toBeInTheDocument();
    patchServer({ preflight: { status: "done", capabilities: READY } });
    await userEvent.click(button("Done"));
    await expect.element(button("Start test")).toBeEnabled();
  });

  it("never offers to start something the server couldn't check", async () => {
    using _server = freshServer();
    useTesterPreferencesStore.getState().update("env:project", { setupDone: true });
    patchServer({ preflight: { status: "failed", message: "Socket closed" } });
    await using screen = await show();
    await expect.element(screen.getByText(/Socket closed/)).toBeVisible();
    await expect.element(button("Start test")).toBeDisabled();
  });

  it("asks a tester's own questions, taken from the server", async () => {
    using _server = freshServer();
    await using screen = await show();
    await userEvent.click(button("Continue"));
    await userEvent.click(screen.getByRole("radio", { name: /Run my saved tests/ }));
    await userEvent.click(button("Continue"));
    await userEvent.click(screen.getByRole("radio", { name: /Your own command/ }));
    await expect.element(button("Continue")).toBeDisabled();
    await userEvent.fill(screen.getByLabelText("Command"), "npm run e2e");
    await userEvent.click(button("Continue"));
    await expect.element(button("AI: not needed")).toBeVisible();
    await userEvent.click(button("Continue"));
    await userEvent.click(button("Start test"));
    expect(lastAction()).toMatchObject({
      setup: { provider: "mcp-tester", providerOptions: { mcpCommand: "npm run e2e" } },
    });
  });

  it("says what to do when the app isn't running", async () => {
    using _server = freshServer();
    patchState({ targets: [] });
    await using screen = await show();
    await expect.element(screen.getByText(/This project's app isn't running yet/)).toBeVisible();
    await expect.element(button("Look again")).toBeVisible();
    await expect.element(button("Continue")).toBeDisabled();
  });

  it("never takes a coding agent for the app, but still lets you choose it", async () => {
    using _server = freshServer();
    const agent = {
      ...TEST_TARGET,
      id: "web:http://localhost:61302",
      label: "localhost:61302",
      urlOrRef: "http://localhost:61302",
      source: "configured" as const,
      detail: "agy-bin, a coding agent",
      isCodingAgent: true,
    };
    patchState({ targets: [agent] });
    await using screen = await show();
    await expect.element(screen.getByText(/This project's app isn't running yet/)).toBeVisible();
    await expect.element(button("Continue")).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: /localhost:61302/ }));
    await expect.element(button("Continue")).toBeEnabled();
  });

  it("folds and unfolds the apps that aren't this project's", async () => {
    using _server = freshServer();
    const others = [4001, 4002, 4003].map((port) => ({
      ...TEST_TARGET,
      id: `web:http://localhost:${port}`,
      label: `localhost:${port}`,
      urlOrRef: `http://localhost:${port}`,
      source: "configured" as const,
      detail: "node, running on this computer",
    }));
    patchState({ targets: [TEST_TARGET, ...others] });
    await using screen = await show();
    const other = screen.getByRole("radio", { name: /localhost:4002/ });
    await expect.element(other).not.toBeInTheDocument();
    await userEvent.click(button("3 other apps"));
    await expect.element(other).toBeVisible();
    await userEvent.click(button("3 other apps"));
    await expect.element(other).not.toBeInTheDocument();
  });

  it("goes straight to the address, and says there what's wrong with it", async () => {
    using _server = freshServer();
    patchState({ targets: [] });
    await using screen = await show();
    const address = screen.getByLabelText("Address");
    await expect
      .element(address)
      .toHaveAccessibleDescription("Choose an app or enter its address.");
    await expect.element(button("Sign in now")).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: /Another address/ }));
    await expect.element(address).toHaveFocus();
    await userEvent.fill(address, "http://");
    await expect
      .element(address)
      .toHaveAccessibleDescription("That doesn't look like a web address.");
    await userEvent.fill(address, "localhost:4000");
    await expect.element(button("Sign in now")).toBeEnabled();
    await expect.element(button("Continue")).toBeEnabled();
  });

  it("moves to the address when it's picked instead of a running app", async () => {
    using _server = freshServer();
    await using screen = await show();
    await userEvent.click(screen.getByRole("radio", { name: /Another address/ }));
    await expect.element(screen.getByLabelText("Address")).toHaveFocus();
  });

  it("opens the questions in any order, and says which ones still need you", async () => {
    using _server = freshServer();
    patchState({ targets: [] });
    await using screen = await show();
    await expect.element(button("App: needs your answer")).toBeVisible();
    await userEvent.click(button(/^Rules:/));
    await expect
      .element(screen.getByRole("heading", { name: "What should happen while it runs?" }))
      .toBeVisible();
    await userEvent.click(button("Continue"));
    await expect.element(button(/^Rules: .*, ready/)).toBeVisible();
    // The app is still open, so that is where it goes next.
    await expect
      .element(screen.getByRole("heading", { name: "What do you want to test?" }))
      .toBeVisible();
  });

  it("lights up the one field that needs you, then the button", async () => {
    using _server = freshServer();
    await using screen = await show();
    const lit = () => document.querySelector("[data-next]");
    const isContinueLit = () => !!button("Continue").element().closest(".tester-next-glow");
    await expect.poll(isContinueLit).toBe(true);
    expect(lit()).toBeNull();
    await userEvent.click(button("Continue"));
    await userEvent.click(screen.getByRole("radio", { name: /Something specific/ }));
    const goal = screen.getByLabelText("What should it do?");
    await expect.poll(() => lit()?.contains(goal.element())).toBe(true);
    await expect.poll(isContinueLit).toBe(false);
    await userEvent.fill(goal, "Apply a coupon");
    await expect.poll(lit).toBeNull();
    await expect.poll(isContinueLit).toBe(true);
  });

  it("lets you answer the rest while it looks for the app", async () => {
    using _server = freshServer();
    patchState({ targets: [], looking: true });
    await using screen = await show();
    await expect.element(screen.getByText(/Looking for your app/)).toBeVisible();
    await expect.element(screen.getByText(/isn't running yet/)).not.toBeInTheDocument();
    await userEvent.click(button(/^Goal:/));
    await userEvent.click(button("Continue"));
    await expect
      .element(screen.getByRole("heading", { name: "Who should test it?" }))
      .toBeVisible();
    const { looking: _, ...found } = server.current!.state;
    patchServer({ state: { ...found, targets: [TEST_TARGET] } });
    await expect.element(button(/^App: localhost:5173/)).toBeVisible();
  });

  it("is where you left it after switching chats", async () => {
    using _server = freshServer();
    {
      await using _screen = await show();
      await userEvent.click(button("Continue"));
      await userEvent.click(button(/^Tester:/));
    }
    await using screen = await show();
    await expect
      .element(screen.getByRole("heading", { name: "Who should test it?" }))
      .toBeVisible();
    await expect.element(button(/^App: .*, ready/)).toBeVisible();
  });

  it("explains itself in a thread that hasn't started", async () => {
    using _server = freshServer();
    patchServer({ threadExists: false });
    await using screen = await show();
    await expect.element(screen.getByText("Send a first message, then come back")).toBeVisible();
  });

  it("works by keyboard alone", async () => {
    using _server = freshServer();
    await using screen = await show();
    await userEvent.click(screen.getByRole("radio", { name: /Another address/ }));
    await userEvent.fill(screen.getByLabelText("Address"), "localhost:4000");
    await userEvent.keyboard("{Enter}");
    const question = screen.getByRole("heading", { name: "What should it check?" });
    await expect.element(question).toHaveFocus();
    await userEvent.keyboard("{Tab}{ArrowDown}");
    await expect
      .element(screen.getByRole("radio", { name: /Something specific/ }))
      .toHaveAttribute("aria-checked", "true");
  });
});

describe("watching a test", () => {
  const running = runFixture({ phase: "running", outcome: null, finishedAt: null });

  it("offers another model when this one stops answering, and never switches by itself", async () => {
    using _server = freshServer();
    patchState({
      activeRunId: running.id,
      runs: [
        {
          ...running,
          phase: "paused_human",
          takeover: {
            reason: "model_unavailable",
            message: "Claude has reached its limit.",
            owner: "unclaimed",
            capturePaused: false,
          },
        },
      ],
    });
    await using screen = await show();
    await expect.element(screen.getByText("Claude has reached its limit.")).toBeVisible();
    expect(server.actions).toEqual([]);
    await userEvent.click(button("Try again"));
    expect(lastAction()).toEqual({ _tag: "control", runId: running.id, mode: "resume" });
  });

  it("keeps the open step after switching chats", async () => {
    using _server = freshServer();
    patchState({ activeRunId: running.id, runs: [running] });
    {
      await using _screen = await show();
      await userEvent.click(button(/Opened checkout/));
      await expect.element(button("Back to live")).toBeVisible();
    }
    await using _again = await show();
    await expect.element(button("Back to live")).toBeVisible();
  });

  it("goes to the results by itself, unless an earlier step is open", async () => {
    using _server = freshServer();
    patchState({ activeRunId: running.id, runs: [running] });
    await using screen = await show();
    await userEvent.click(button(/Opened checkout/));
    await expect.element(button("Back to live")).toBeVisible();
    patchState({ activeRunId: null, runs: [runFixture()] });
    await expect.element(button("See results")).toBeVisible();
    await userEvent.click(button("See results"));
    await expect.element(screen.getByText("Both checks passed")).toBeVisible();
  });
});

describe("shortcuts", () => {
  const ready = () => {
    useTesterPreferencesStore.getState().update("env:project", { setupDone: true });
    patchState({ modelChecks: [{ ...TEST_MODEL, result: "sees", checkedAt: 1 }] });
  };

  it("tests the latest changes in one press, once the setup is done", async () => {
    using _server = freshServer();
    ready();
    pressTesterShortcut(threadRef, "test-changes");
    await using _screen = await show();
    await expect.element(button("Stop")).toBeVisible();
    expect(server.actions).toHaveLength(1);
    expect(lastAction()).toMatchObject({ _tag: "start", setup: { runMode: "diff-sweep" } });
  });

  it("asks the questions first when nobody has set it up", async () => {
    using _server = freshServer();
    pressTesterShortcut(threadRef, "test-changes");
    await using screen = await show();
    await expect
      .element(screen.getByRole("heading", { name: "What do you want to test?" }))
      .toBeVisible();
    expect(server.actions).toEqual([]);
  });

  it("doesn't start by itself after a problem was fixed by hand", async () => {
    using _server = freshServer();
    ready();
    patchServer({
      preflight: {
        status: "done",
        capabilities: { ...READY, ready: false, setupReason: "Not responding.", blockedBy: "app" },
      },
    });
    pressTesterShortcut(threadRef, "test-changes");
    await using screen = await show();
    await expect.element(screen.getByText(/Needs another look/)).toBeVisible();
    patchServer({ preflight: { status: "done", capabilities: READY } });
    await userEvent.click(button("Done"));
    await expect.element(button("Start test")).toBeEnabled();
    expect(server.actions).toEqual([]);
  });

  it("stops the running test", async () => {
    using _server = freshServer();
    const running = runFixture({ phase: "running", outcome: null, finishedAt: null });
    patchState({ activeRunId: running.id, runs: [running] });
    await using _screen = await show();
    pressTesterShortcut(threadRef, "stop");
    await expect
      .poll(() => lastAction())
      .toEqual({ _tag: "control", runId: running.id, mode: "stop" });
  });
});

/** Chooses Codex in the picker for the AI that fixes the bugs. */
async function pickFixer() {
  await userEvent.click(button("The AI that fixes the bugs"));
  await userEvent.fill(page.getByPlaceholder("Search models..."), "Codex Test");
  await userEvent.keyboard("{Enter}");
}

describe("fixing in a loop", () => {
  it("uses the AI you pick for the fixes, and says which one is at work", async () => {
    using _server = freshServer();
    useTesterPreferencesStore.getState().update("env:project", { setupDone: true });
    await using screen = await show();
    await userEvent.click(button(/^Rules/));
    // There's no loop to pick for while the person decides what gets fixed.
    await expect.element(button("The AI that fixes the bugs")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("radio", { name: /Fix confirmed bugs/ }));
    await pickFixer();
    await userEvent.click(button("Done"));
    await expect.element(screen.getByText(/Codex Test fixes the bugs/)).toBeVisible();
    await userEvent.click(button("Start test"));
    await expect.poll(lastAction).toMatchObject({
      _tag: "start",
      setup: { handoffMode: "auto-confirmed", fixModel: { instanceId: "codex" } },
    });

    const started = server.current!.state.runs[0]!;
    const { fixModel } = started.setup;
    const [round] = started.loops;
    patchState({
      runs: [
        {
          ...started,
          phase: "fixing",
          loops: [{ ...round!, fixState: "working", fixModel }],
        },
      ],
    });
    await expect.element(screen.getByText("Fixing with Codex Test")).toBeVisible();
  });
});

describe("going through the results", () => {
  const bugs = [
    bugFixture("coupon", { title: "Coupon doesn't change the total", severity: "blocker" }),
    bugFixture("pay", { title: "Pay button is cut off", severity: "medium" }),
  ];
  const withBugs = runFixture({ outcome: "findings", tickets: bugs });

  it.each([360, 960])(
    "reviews one bug at a time and sends the chosen ones at %ipx",
    async (width) => {
      using _server = freshServer();
      patchState({ runs: [withBugs] });
      await using screen = await show(width);
      await expect.element(screen.getByText("2 bugs found")).toBeVisible();
      if (width < 720) await userEvent.click(button("Review bugs"));
      await expect.element(screen.getByText(/Bug 1 of 2/)).toBeVisible();
      await userEvent.click(button("Fix this"));
      await expect.element(screen.getByText(/Bug 2 of 2/)).toBeVisible();
      await userEvent.click(button("Skip for now"));
      await expect.element(screen.getByRole("heading", { name: "Fix 1 bug?" })).toBeVisible();
      await userEvent.click(button("A separate thread"));
      await userEvent.click(button("Fix and re-test"));
      expect(lastAction()).toMatchObject({
        _tag: "review",
        mode: "handoff-and-retest",
        destination: "fix-subthread",
        ticketIds: ["coupon"],
      });
    },
  );

  it("lets you pick the AI that fixes them, and go back to this thread's", async () => {
    using _server = freshServer();
    patchState({ runs: [withBugs] });
    await using screen = await show(960);
    await userEvent.click(button("Fix this"));
    await userEvent.click(button("Skip for now"));
    await expect.element(screen.getByText("Same as this thread")).toBeVisible();
    await pickFixer();
    await expect.element(screen.getByText(/This thread switches to Codex Test/)).toBeVisible();
    await userEvent.click(button("Fix only"));
    expect(lastAction()).toMatchObject({
      fixModel: { instanceId: "codex", model: "codex-test" },
    });

    await userEvent.click(button("Fix this"));
    await userEvent.click(button("Skip for now"));
    await pickFixer();
    await userEvent.click(button("Same as this thread"));
    await userEvent.click(button("Fix only"));
    expect(lastAction()).toMatchObject({ fixModel: null });
  });

  it("says why automatic fixing left a bug alone", async () => {
    using _server = freshServer();
    const unsure = runFixture({
      outcome: "findings",
      tickets: [bugFixture("maybe", { confidence: "suspected" })],
    });
    patchState({ runs: [unsure] });
    await using screen = await show(360);
    await expect.element(screen.getByText("Worth a look")).toBeVisible();
    await expect.element(screen.getByText(/Not fixed automatically/)).not.toBeInTheDocument();
    patchState({
      runs: [{ ...unsure, setup: { ...unsure.setup, handoffMode: "auto-confirmed" } }],
    });
    await expect.element(screen.getByText(/Not fixed automatically/)).toBeVisible();
  });

  it("keeps what you decided about each bug after switching chats", async () => {
    using _server = freshServer();
    patchState({ runs: [withBugs] });
    {
      await using _screen = await show(960);
      await userEvent.click(button("Fix this"));
      await userEvent.click(button("Skip for now"));
      await userEvent.fill(page.getByLabelText("Note (optional)"), "Keep the layout");
    }
    await using screen = await show(960);
    await expect.element(screen.getByRole("heading", { name: "Fix 1 bug?" })).toBeVisible();
    await userEvent.click(button("Fix only"));
    expect(lastAction()).toMatchObject({ ticketIds: ["coupon"], note: "Keep the layout" });
  });

  it("runs only what's left after a limit", async () => {
    using _server = freshServer();
    patchState({
      runs: [
        runFixture({
          phase: "halted",
          outcome: "incomplete",
          phaseDetail: "Stopped at your 10-minute limit.",
          checks: [
            { id: "check-1-desktop", title: "Apply a coupon", result: "passed" },
            { id: "check-2-desktop", title: "Empty the cart", result: "not-reached" },
          ],
        }),
      ],
    });
    await using screen = await show();
    await expect.element(screen.getByText(/Stopped at your 10-minute limit/)).toBeVisible();
    await userEvent.click(button("Keep going"));
    expect(lastAction()).toMatchObject({ _tag: "start", setup: { checks: ["Empty the cart"] } });
  });

  it("offers to save a fixed bug as a test", async () => {
    using _server = freshServer();
    patchState({
      runs: [runFixture({ activeLoop: 2, tickets: [bugFixture("coupon", { status: "fixed" })] })],
    });
    await using screen = await show();
    await expect.element(screen.getByText("1 bug fixed and re-tested")).toBeVisible();
    await userEvent.click(button("Save as tests"));
    await expect.element(page.getByRole("dialog", { name: "Save as tests" })).toBeVisible();
    expect(lastAction()).toMatchObject({ _tag: "exportRegression", writeToWorkspace: false });
  });
});

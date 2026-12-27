import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { chromium } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultTesterSetup,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ModelSelection,
  type TesterSetup,
  type TesterState,
} from "@t3tools/contracts";
import { openOnceBrowserIsInstalled } from "./browserInstall.ts";
import { localAppAnswers } from "./LoopController.ts";
import {
  answersVisionQuestion,
  createVisionQuestion,
  drawDigitsPng,
  TesterModelError,
} from "./modelRoute.ts";
import { playwrightFilters } from "./providers/PlaywrightProvider.ts";
import { isCodingAgent, isInside, processFolders } from "./processFolders.ts";
import { shortTitle } from "./vision/planningProtocol.ts";
import { findSavedTests } from "./savedTests.ts";
import { StaleScreenError } from "./surfaces/WebSurface.ts";
import { createDefaultTesterRegistry, TesterService } from "./TesterService.ts";
import type {
  AdapterProbeContext,
  AtomicObservation,
  TargetSurface,
  TesterHostBridge,
  VlmMessageRequest,
} from "./types.ts";
import { askForChecks, suggestChecksForFiles } from "./vision/checkSuggestions.ts";
import { synthesizeRunFlows } from "./vision/planningProtocol.ts";
import { createWsTesterHostBridge, type WsTesterBridgeDeps } from "./wsHostBridge.ts";

const threadId = ThreadId.make("thread-1");
const claude: ModelSelection = { instanceId: ProviderInstanceId.make("claude"), model: "opus" };
const codex: ModelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt" };
const FRAME = Buffer.from("a picture of the app").toString("base64");

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tester-truth-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("seeing", () => {
  it("draws a readable picture and only accepts the digits that are in it", () => {
    const png = drawDigitsPng("71");
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    const width = png.readUInt32BE(16);
    const pixels = inflateSync(png.subarray(png.indexOf("IDAT") + 4, png.length - 16));
    expect(pixels.length).toBe((width + 1) * png.readUInt32BE(20));
    expect(pixels.includes(0, 1)).toBe(true);

    const question = createVisionQuestion();
    expect(question.request.userPrompt + question.request.systemPrompt).not.toContain(
      question.digits,
    );
    expect(answersVisionQuestion(`{"digits":"${question.digits}"}`, question.digits)).toBe(true);
    expect(answersVisionQuestion('{"digits":""}', question.digits)).toBe(false);
  });
});

describe("the model route", () => {
  const makeBridge = (overrides: Partial<Record<keyof WsTesterBridgeDeps, unknown>>) =>
    createWsTesterHostBridge({
      cwd: dir,
      workspaceRoot: dir,
      worktreePath: null,
      projectId: ProjectId.make("project-1"),
      threadId,
      modelSelection: claude,
      attachmentsDir: join(dir, "attachments"),
      checkpointStore: Option.none(),
      serverSettings: {
        getSettings: Effect.succeed({ providerInstances: {}, projectSettingsOverrides: {} }),
      },
      textGenerators: { runner: () => Effect.succeed(undefined) },
      providerInstances: { getInstance: () => Effect.succeed(undefined) },
      runEffect: (eff: Effect.Effect<unknown>) => Effect.runPromise(eff),
      ...overrides,
    } as unknown as WsTesterBridgeDeps);
  const request: VlmMessageRequest = {
    systemPrompt: "Look",
    userPrompt: "What is this?",
    imageBase64: FRAME,
    imageMime: "image/jpeg",
    modelSelection: codex,
  };
  const signal = new AbortController().signal;

  it("hands a coding agent the picture as a file, and removes it after the answer", async () => {
    let path = "";
    const generate = vi.fn(
      (input: { attachments: Array<{ id: string }>; modelSelection: unknown }) =>
        Effect.sync(() => {
          path = join(dir, "attachments", `${input.attachments[0]!.id}.jpg`);
          expect(readFileSync(path).toString("base64")).toBe(FRAME);
          expect(input.modelSelection).toEqual(codex);
          return { transcription: '{"type":"done"}' };
        }),
    );
    const bridge = makeBridge({
      providerInstances: {
        getInstance: () =>
          Effect.succeed({
            enabled: true,
            textGeneration: { generateTranscriptionPostProcessing: generate },
          }),
      },
    });
    const reply = await bridge.askModel(request, signal);
    expect(reply).toMatchObject({ text: '{"type":"done"}', usedVision: true });
    expect(path).not.toBe("");
    expect(existsSync(path)).toBe(false);

    const textOnly = await bridge
      .askModel({ ...request, imageBase64: null }, signal)
      .catch(() => null);
    expect(textOnly).toBeNull(); // the assertion on attachments throws: none were passed
    expect(generate.mock.calls[1]![0]).not.toHaveProperty("attachments");
  });

  it("puts the picture in the request for a model API", async () => {
    const run = vi.fn((_request: unknown) => Effect.succeed({ type: "done" }));
    const bridge = makeBridge({ textGenerators: { runner: () => Effect.succeed(run) } });
    expect((await bridge.askModel(request, signal)).text).toBe('{"type":"done"}');
    expect(run.mock.calls[0]![0]).toMatchObject({
      modelSelection: codex,
      inlineImages: [{ mimeType: "image/jpeg", base64: FRAME }],
    });
  });

  it("sends the bugs to the model that was picked to fix them", async () => {
    const dispatchMessage = vi.fn(async (_message: unknown) => {});
    const launchFixThread = vi.fn(async (_launch: unknown) => ThreadId.make("fix-thread"));
    const bridge = makeBridge({ dispatchMessage, launchFixThread });
    const fix = { commandId: "fix-1", text: "Fix it" };

    await bridge.dispatchFixTurn({
      ...fix,
      destination: "active-thread",
      modelSelection: codex,
    });
    expect(dispatchMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ threadId, modelSelection: codex }),
    );
    // Without a pick, this thread keeps whatever model it's on.
    await bridge.dispatchFixTurn({ ...fix, destination: "active-thread" });
    expect(dispatchMessage.mock.lastCall![0]).not.toHaveProperty("modelSelection");

    await bridge.dispatchFixTurn({ ...fix, destination: "fix-subthread", modelSelection: codex });
    expect(launchFixThread).toHaveBeenLastCalledWith(
      expect.objectContaining({ modelSelection: codex }),
    );
    // A later round goes to the same thread, and back to this thread's model once that's chosen.
    await bridge.dispatchFixTurn({
      ...fix,
      destination: "fix-subthread",
      fixThreadId: "fix-thread",
    });
    expect(dispatchMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ threadId: "fix-thread", modelSelection: claude }),
    );
  });

  it("reports a missing model instead of using another one", async () => {
    await expect(makeBridge({}).askModel(request, signal)).rejects.toMatchObject({
      name: "TesterModelError",
      kind: "missing",
    });
  });
});

/** Runs the real AI tester against a made-up screen. */
async function runVision(input: {
  readonly setup: Partial<TesterSetup>;
  readonly replies: (request: VlmMessageRequest) => string | Promise<string>;
  readonly during?: (service: TesterService, host: TesterHostBridge) => Promise<void>;
  readonly route?: () => string;
  /** Runs in place of a click, and may fail like a real one. */
  readonly click?: () => void;
  /** Makes it a screen read without a page, the way a phone is. */
  readonly screenText?: string | (() => string);
  /** The picture on screen, when a test needs it to change. */
  readonly frame?: () => string;
  /** Runs the real web surface in this browser instead of the made-up screen. */
  readonly openServerBrowser?: TesterHostBridge["openServerBrowser"];
}) {
  const registry = createDefaultTesterRegistry(dir);
  const actions: string[] = [];
  const observe = async (): Promise<AtomicObservation> => ({
    observationId: "obs",
    targetId: "web",
    generation: 1,
    screenshotBase64: input.frame?.() ?? FRAME,
    mime: "image/jpeg",
    shotSize: { width: 1280, height: 800 },
    logicalSize: { width: 1280, height: 800 },
    devicePixelRatio: 1,
    zoom: 1,
    orientation: "landscape",
    urlOrScreen: input.route?.() ?? "http://localhost:3000/",
    title: "Shop",
    sensitiveVisible: false,
    capturePausedReason: null,
    capturedAt: Date.now(),
  });
  const web = registry.getSurface("web")!;
  const { screenText } = input;
  const screen = () => (typeof screenText === "function" ? screenText() : screenText!);
  const madeUp = {
    ...web,
    open: async (): Promise<TargetSurface> => ({
      id: "web",
      kind: "web",
      tabId: "tab",
      capabilities: web.capabilities,
      getGeneration: () => 1,
      observe,
      click: async () => {
        input.click?.();
        actions.push("click");
      },
      type: async () => void actions.push("type"),
      keyPress: async () => void actions.push("press"),
      scroll: async () => void actions.push("scroll"),
      resetSessionState: async () => {},
      close: async () => {},
      ...(input.screenText === undefined
        ? {}
        : {
            readScreen: async () => ({
              headings: [],
              visibleText: screen(),
              controls: [],
            }),
            hasText: async (text: string) => screen().includes(text),
          }),
    }),
  };
  if (!input.openServerBrowser) registry.registerSurface(madeUp);

  const requests: VlmMessageRequest[] = [];
  const probe: AdapterProbeContext = {
    cwd: dir,
    projectId: "project-1",
    threadId,
    platform: process.platform,
    desktopLiveAvailable: true,
    discoveredPorts: [],
    bootedDevices: [],
  };
  const host = {
    cwd: dir,
    projectId: "project-1",
    threadId,
    askModel: async (request: VlmMessageRequest) => {
      requests.push(request);
      const text = await input.replies(request);
      return {
        text,
        estimatedCostUsd: 0,
        approxTokens: 100_000,
        usedVision: !!request.imageBase64,
      };
    },
    probeContext: async () => probe,
    getKnownSecrets: () => [],
    openServerBrowser: input.openServerBrowser,
  } as unknown as TesterHostBridge;

  const service = new TesterService(dir, () => true, registry);
  await service.command(
    {
      threadId,
      action: {
        _tag: "start",
        id: "run-1",
        setup: {
          ...createDefaultTesterSetup("http://localhost:3000"),
          testerModel: claude,
          ...input.setup,
        },
      },
    },
    host,
  );
  await input.during?.(service, host);
  const read = async () => (await service.readState(threadId, "project-1", probe)).runs[0]!;
  await vi.waitFor(async () => expect((await read()).finishedAt).not.toBeNull(), {
    timeout: 8_000,
  });
  return { run: await read(), requests, actions, service };
}

describe("an AI run", () => {
  it("shows the model the screen, and runs each check on each screen size", async () => {
    const { run, requests } = await runVision({
      setup: { checks: ["Apply a coupon", "Empty the cart"], viewport: "both", saveFrames: false },
      replies: () => '{"type":"done","summary":"works","rationale":""}',
    });
    expect(requests.every((r) => r.imageBase64 === FRAME)).toBe(true);
    expect(run).toMatchObject({ outcome: "passed", modelCalls: 4, modelCallsWithImage: 4 });
    expect(run.checks?.map((c) => `${c.title}: ${c.result}`)).toEqual([
      "Apply a coupon (desktop): passed",
      "Apply a coupon (phone): passed",
      "Empty the cart (desktop): passed",
      "Empty the cart (phone): passed",
    ]);
    // Not keeping screenshots only affects replay.
    expect(run.steps.some((s) => s.hasAfterFrame)).toBe(false);
  });

  // While looking around nobody said what should happen, so the model can't settle it alone.
  it.each([
    ["the person's own check fails", true, "goal", "app_defect confirmed"],
    ["it noticed something else", false, "goal", "visual_ux suspected"],
    ["it was only looking around", true, "exploratory", "visual_ux suspected"],
  ] as const)("when %s, knows how sure to be", async (_when, failsGoal, runMode, expected) => {
    const { run } = await runVision({
      setup: {
        checks: ["A wrong coupon shows a message"],
        continueOnError: false,
        viewport: "desktop",
        runMode,
      },
      replies: () =>
        JSON.stringify({ type: "report_defect", title: "No message", severity: "high", failsGoal }),
    });
    expect(run.tickets.map((bug) => `${bug.category} ${bug.confidence}`)).toEqual([expected]);
  });

  it("sends no picture when the user chose text only", async () => {
    const { requests } = await runVision({
      setup: { checks: ["Apply a coupon"], textOnly: true },
      replies: () => '{"type":"done","summary":"works","rationale":""}',
    });
    expect(requests.every((r) => r.imageBase64 === null)).toBe(true);
  });

  it("refuses to click, type or press when it may only look", async () => {
    const replies = [
      '{"type":"click","targetPrompt":"Delete account","rationale":""}',
      '{"type":"type","targetPrompt":"Name","text":"x","rationale":""}',
      '{"type":"press","key":"Enter","rationale":""}',
      '{"type":"scroll","direction":"down","amountPx":400,"rationale":""}',
      '{"type":"done","summary":"looked","rationale":""}',
    ];
    const { actions, requests } = await runVision({
      setup: { checks: ["Look at the page"], observationOnly: true },
      replies: () => replies.shift()!,
    });
    expect(actions).toEqual(["scroll"]);
    expect(requests[0]!.systemPrompt).not.toContain('"type":"click"');
  });

  it.each([
    {
      name: "running out of steps",
      setup: { stepLimit: 2 },
      reason: /Used all 2 steps/,
    },
    {
      name: "the spending limit",
      setup: { pricePerMillionTokens: 10, maxCostUsd: 1 },
      reason: /\$1\.00 spending limit/,
    },
    {
      name: "leaving the allowed site",
      setup: {},
      route: "https://elsewhere.example/",
      reason: /Sites it may visit/,
    },
  ])("$name is unfinished, not a pass and not a bug", async ({ setup, reason, route }) => {
    const { run } = await runVision({
      setup: { checks: ["Apply a coupon"], ...setup },
      replies: () => '{"type":"scroll","direction":"down","amountPx":400,"rationale":""}',
      ...(route ? { route: () => route } : {}),
    });
    expect(run.outcome).toBe("incomplete");
    expect(run.phaseDetail).toMatch(reason);
    expect(run.tickets).toEqual([]);
    expect(run.checks?.[0]?.result).toBe("blocked");
  });

  const CLICK = '{"type":"click","targetPrompt":"Pay","rationale":""}';
  const DONE = '{"type":"done","summary":"works","rationale":""}';
  const isPlan = (request: VlmMessageRequest) => request.role !== "locate";
  /** Finds everything in the middle of the screen, and plans with the given replies. */
  const answering = (plan: () => string) => (request: VlmMessageRequest) =>
    isPlan(request) ? plan() : '{"bbox":[400,400,600,600]}';

  it.each([
    { name: "the page changed while it was thinking", error: new StaleScreenError() },
    { name: "something covers the button", error: new Error("locator.click: Timeout 4000ms") },
  ])("looks again when $name", async ({ error }) => {
    const replies = [CLICK, CLICK, DONE];
    let failures = 1;
    const { run, actions, requests } = await runVision({
      setup: { checks: ["Pay for the cart"] },
      replies: answering(() => replies.shift()!),
      click: () => {
        if (failures-- > 0) throw error;
      },
    });
    expect(run.outcome).toBe("passed");
    expect(actions).toEqual(["click"]);
    const plans = requests.filter(isPlan);
    expect(plans).toHaveLength(3);
    // It is told what went wrong, so it can choose another way.
    expect(plans[1]!.userPrompt).toMatch(/"Pay" could be used|Couldn't use "Pay"|\\"Pay\\"/);
  });

  it("gives up on a check after missing again and again", async () => {
    const { run, requests } = await runVision({
      setup: { checks: ["Pay for the cart"] },
      replies: answering(() => CLICK),
      click: () => {
        throw new StaleScreenError();
      },
    });
    expect(run.outcome).toBe("incomplete");
    expect(run.tickets).toEqual([]);
    expect(requests.filter(isPlan)).toHaveLength(4);
  });

  it("says where its pointer is and what it's doing", async () => {
    const seen: string[] = [];
    const replies = [CLICK, DONE];
    await runVision({
      setup: { checks: ["Pay for the cart"] },
      replies: answering(() => replies.shift()!),
      during: async (service) => {
        service.subscribe(threadId, ({ state, live }) => {
          const activity = live?.activity ?? state?.runs[0]?.activity;
          if (!activity) return;
          const at = activity.point ? ` @${activity.point.x},${activity.point.y}` : "";
          const line = `${activity.kind}: ${activity.label}${at}`;
          if (seen.at(-1) !== line) seen.push(line);
        });
      },
    });
    expect(seen).toContain("clicking: Clicking Pay @640,400");
    // It stays where it clicked while it thinks about the next step.
    expect(seen).toContain("thinking: Deciding what to do next @640,400");
    expect(seen.at(-1)).toBe("passed: Check passed @640,400");
  });

  it.each([
    { failsGoal: true, expected: "bug: Bug found: No message @640,400" },
    { failsGoal: false, expected: "unsure: Worth a look: No message @640,400" },
  ])("colours its pointer by how sure it is ($expected)", async ({ failsGoal, expected }) => {
    const seen: string[] = [];
    const replies = [
      CLICK,
      JSON.stringify({ type: "report_defect", title: "No message", severity: "high", failsGoal }),
    ];
    await runVision({
      setup: { checks: ["Pay for the cart"] },
      replies: answering(() => replies.shift() ?? DONE),
      during: async (service) => {
        service.subscribe(threadId, ({ state, live }) => {
          const activity = live?.activity ?? state?.runs[0]?.activity;
          if (!activity?.point) return;
          seen.push(`${activity.kind}: ${activity.label} @${activity.point.x},${activity.point.y}`);
        });
      },
    });
    expect(seen).toContain(expected);
  });

  it("lists a goal missed on both screen sizes once, however it is worded", async () => {
    const missed = (title: string) =>
      JSON.stringify({ type: "report_defect", title, severity: "high", failsGoal: true });
    // Each screen size is its own check: it reports, then finishes.
    const replies = [missed("No message"), DONE, missed("Nothing happens"), DONE];
    const { run } = await runVision({
      setup: { checks: ["Pay for the cart"], viewport: "both", continueOnError: true },
      replies: answering(() => replies.shift() ?? DONE),
    });
    expect(run.tickets.map((bug) => bug.viewports)).toEqual([["desktop", "mobile-web"]]);
  });

  describe("a screen that draws its own text, like a game", () => {
    const VERIFY = '{"type":"verify","assertion":"Order placed","rationale":""}';
    const game = (visible: boolean, setup: Partial<TesterSetup> = {}) => {
      const replies = [CLICK, VERIFY];
      return runVision({
        setup: { checks: ["Place the order"], expectedText: "Order placed", ...setup },
        screenText: "Game view",
        replies: (request) =>
          request.userPrompt.startsWith("Is the text")
            ? JSON.stringify({ visible })
            : answering(() => replies.shift() ?? DONE)(request),
      });
    };

    it("is checked from the picture, not failed for having no text", async () => {
      const { run } = await game(true);
      expect(run.outcome).toBe("passed");
      expect(run.tickets).toEqual([]);
    });

    it("marks a miss as worth a look, not as a proven bug", async () => {
      const { run } = await game(false);
      expect(run.tickets.map((bug) => `${bug.category} ${bug.confidence}`)).toEqual([
        "visual_ux suspected",
      ]);
    });

    it("says so when the model can't see pictures", async () => {
      const { run, requests } = await game(true, { textOnly: true });
      expect(run.outcome).toBe("incomplete");
      expect(run.tickets).toEqual([]);
      expect(run.steps.at(-1)!.actionSummary).toMatch(/model that can see pictures/);
      expect(requests).toEqual([]);
    });
  });

  describe("text that changes while the model is thinking", () => {
    const verify = (expectedText: string) =>
      JSON.stringify({ type: "verify", assertion: "Trick counter", expectedText, rationale: "" });
    const summary = (run: Awaited<ReturnType<typeof runVision>>["run"]) =>
      run.tickets.map((bug) => `${bug.category} ${bug.confidence}`);

    it.each([
      ["was there when the model looked", "Trick 1 of 13", []],
      ["appeared after the model looked", "Trick 2 of 13", []],
      ["never showed", "Trick 3 of 13", ["app_defect confirmed"]],
    ])("judges text on a phone or desktop that %s", async (_, expectedText, bugs) => {
      let text = "Trick 1 of 13";
      const { run } = await runVision({
        setup: { checks: ["Watch the trick count"] },
        screenText: () => text,
        replies: () => {
          text = "Trick 2 of 13";
          return verify(expectedText);
        },
      });
      expect(summary(run)).toEqual(bugs);
    });

    it.each([
      ["was there when the model looked", "first", []],
      ["appeared after the model looked", "second", []],
      ["never showed", "third", ["visual_ux suspected"]],
    ])("judges drawn text that %s", async (_, shownIn, bugs) => {
      const picture = (name: string) => Buffer.from(name).toString("base64");
      let frame = picture("first");
      const { run } = await runVision({
        setup: { checks: ["Watch the trick count"] },
        screenText: "Game view",
        frame: () => frame,
        replies: (request) => {
          if (request.userPrompt.startsWith("Is the text")) {
            return JSON.stringify({ visible: request.imageBase64 === picture(shownIn) });
          }
          frame = picture("second");
          return verify("Trick 1 of 13");
        },
      });
      expect(summary(run)).toEqual(bugs);
    });

    it.each([
      ["was there when the model looked", "Trick 1 of 13", []],
      ["appeared after the model looked", "Trick 2 of 13", []],
      ["was only ever hidden", "Trick 3 of 13", ["app_defect confirmed"]],
    ])("judges text on a real page that %s", async (_, expectedText, bugs) => {
      const browser = await chromium.launch({ headless: true }).catch(() => null);
      // Skips only where no headless browser is installed.
      if (!browser) return;
      const app = createServer((_request, response) =>
        response
          .writeHead(200, { "content-type": "text/html" })
          .end('<h1>Cards</h1><p id="turn">Trick <b>1</b> of 13</p><p hidden>Trick 3 of 13</p>'),
      );
      await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
      const page = await browser.newPage();
      try {
        const { run } = await runVision({
          setup: {
            url: `http://127.0.0.1:${(app.address() as AddressInfo).port}/`,
            checks: ["Watch the trick count"],
          },
          openServerBrowser: async () => ({
            tabId: "tab",
            page,
            act: (work) => work(page),
            observe: (work) => work(page),
            releaseAgentOwnership: () => undefined,
            invalidateRefs: async () => undefined,
            close: async () => {},
          }),
          replies: async () => {
            await page.evaluate(() => {
              (globalThis as any).document.getElementById("turn").textContent = "Trick 2 of 13";
            });
            return verify(expectedText);
          },
        });
        expect(summary(run)).toEqual(bugs);
      } finally {
        await browser.close();
        app.close();
      }
    });
  });

  it("stops at the testing time limit and says so", async () => {
    // Each answer takes "five seconds" by the clock the run reads.
    const realNow = Date.now;
    let offset = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    const { run } = await runVision({
      setup: { checks: ["Apply a coupon", "Empty the cart"], timeoutMs: 10_000 },
      replies: async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        offset += 5_000;
        return '{"type":"scroll","direction":"down","amountPx":400,"rationale":""}';
      },
    });
    clock.mockRestore();
    expect(run).toMatchObject({
      outcome: "incomplete",
      phaseDetail: "Stopped at your 10-second limit.",
    });
    expect(run.checks?.map((c) => c.result)).toEqual(["not-reached", "not-reached"]);
  });

  it("pauses when the model gives out, and goes on only with the model the user picks", async () => {
    const { run, requests } = await runVision({
      setup: { checks: ["Apply a coupon"] },
      replies: (request) => {
        if (request.modelSelection?.instanceId === claude.instanceId) {
          throw new TesterModelError("Claude usage limit reached until 4:10 PM");
        }
        return '{"type":"done","summary":"works","rationale":""}';
      },
      during: async (service, host) => {
        await vi.waitFor(async () => {
          const run = (await service.readState(threadId, "project-1")).runs[0]!;
          expect(run.takeover).toMatchObject({
            reason: "model_unavailable",
            message: "Claude usage limit reached until 4:10 PM",
          });
        });
        await service.command(
          {
            threadId,
            action: { _tag: "control", runId: "run-1", mode: "resume", modelSelection: codex },
          },
          host,
        );
      },
    });
    expect(requests.map((r) => r.modelSelection)).toEqual([claude, codex]);
    expect(run).toMatchObject({ outcome: "passed", tickets: [], setup: { testerModel: codex } });
  });

  it("remembers whether a model can see", async () => {
    const service = new TesterService(dir, () => true);
    const ask = (text: string) =>
      ({
        projectId: "project-1",
        probeContext: async () => undefined,
        askModel: async () => ({ text, estimatedCostUsd: 0, usedVision: true }),
      }) as unknown as TesterHostBridge;
    const result = await service.command(
      { threadId, action: { _tag: "checkModel", modelSelection: claude } },
      ask('{"digits":""}'),
    );
    expect(result.modelCheck?.result).toBe("text-only");
    expect(new TesterService(dir, () => true).store.readModelChecks()).toMatchObject([
      { instanceId: "claude", model: "opus", result: "text-only" },
    ]);
  });
});

describe("who fixes the bugs", () => {
  /** A tester that finds the same bug every time, and a coding agent that never fixes it. */
  async function startRun(patch: Partial<TesterSetup>) {
    const app = createServer((_request, response) => response.end("<h1>Shop</h1>"));
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/`;
    const registry = createDefaultTesterRegistry(dir);
    const vision = registry.getProvider("omnitrix-vision")!;
    registry.registerProvider({
      ...vision,
      run: async (ctx) => {
        ctx.recordFinding({
          causalKey: "coupon",
          title: "The coupon does nothing",
          summary: "",
          category: "app_defect",
          severity: "high",
          confidence: "confirmed",
          expected: "A lower total",
          actual: "The same total",
          routeOrScreen: "/",
          reproSteps: ["Apply SAVE20"],
        });
        return {
          completedChecks: 1,
          passedChecks: 0,
          failedChecks: 1,
          blockedChecks: 0,
          skippedChecks: 0,
          summary: "1 failed",
        };
      },
    });
    const fixes: Array<ModelSelection | undefined> = [];
    const host = {
      cwd: dir,
      projectId: "project-1",
      threadId,
      worktreePath: null,
      isIsolatedWorktree: false,
      desktopLiveAvailable: true,
      dispatchFixTurn: async ({ modelSelection }) => {
        fixes.push(modelSelection);
        return { targetThreadId: threadId, alreadyDispatched: false };
      },
      isThreadBusy: async () => false,
      waitForFixTurnCompletion: async () => ({ completed: true, summary: "Done" }),
      captureCheckpoint: async () => false,
      listAuthoredPaths: async () => [],
      getGitDiff: async () => ({ diffText: "", touchedFiles: [] }),
      probeContext: async () => ({
        cwd: dir,
        projectId: "project-1",
        threadId,
        platform: process.platform,
        desktopLiveAvailable: true,
        discoveredPorts: [],
        bootedDevices: [],
      }),
      getKnownSecrets: () => [],
    } as Partial<TesterHostBridge> as TesterHostBridge;
    const service = new TesterService(dir, () => true, registry);
    const setup = { ...createDefaultTesterSetup(url), ...patch };
    await service.command({ threadId, action: { _tag: "start", id: "run-1", setup } }, host);
    const read = async () => (await service.readState(threadId, "project-1")).runs[0]!;
    await vi.waitFor(async () => expect((await read()).finishedAt).not.toBeNull(), {
      timeout: 15_000,
      interval: 50,
    });
    return {
      fixes,
      read,
      send: async (fixModel?: ModelSelection | null) => {
        const { tickets } = await read();
        await service.command(
          {
            threadId,
            action: {
              _tag: "review",
              runId: "run-1",
              ticketIds: tickets.map((bug) => bug.id),
              mode: "handoff",
              ...(fixModel === undefined ? {} : { fixModel }),
            },
          },
          host,
        );
        await vi.waitFor(async () => expect((await read()).loops[0]?.fixState).toBe("done"));
      },
      [Symbol.asyncDispose]: async () => {
        await service.shutdown();
        app.close();
      },
    };
  }

  it("keeps the chosen model for every round of the loop", async () => {
    await using run = await startRun({
      handoffMode: "auto-confirmed",
      maxLoops: 2,
      fixModel: codex,
    });
    expect(run.fixes).toEqual([codex]);
    expect((await run.read()).loops.map((round) => round.fixModel)).toEqual([codex, undefined]);
  }, 20_000);

  it("lets the person pick at the end, and try again with another model", async () => {
    await using run = await startRun({ fixModel: codex });
    await run.send();
    await run.send(claude);
    expect((await run.read()).loops[0]?.fixModel).toEqual(claude);
    await run.send(null);
    expect(run.fixes).toEqual([codex, claude, undefined]);
    expect((await run.read()).loops[0]?.fixModel).toBeUndefined();
    // The same model again is another try too, once the first one is over.
    await run.send(null);
    expect(run.fixes).toHaveLength(4);
  });
});

describe("the first test on a computer", () => {
  const installing = new Error(
    "T3 is installing its headless browser (79 of 105 MB downloaded). Try again in a minute.",
  );

  it("waits for the browser download and says so", async () => {
    const messages: string[] = [];
    let tries = 0;
    const opened = await openOnceBrowserIsInstalled({
      open: async () => {
        if (++tries === 1) throw installing;
        return "surface";
      },
      signal: new AbortController().signal,
      onWaiting: (message) => messages.push(message),
    });
    expect(opened).toBe("surface");
    expect(messages).toEqual([
      "Getting the test browser: 79 of 105 MB downloaded. This only happens once.",
    ]);
  });

  it("stops when the person does, and passes on every other failure", async () => {
    const stopped = new AbortController();
    const run = (error: Error, signal: AbortSignal) =>
      openOnceBrowserIsInstalled({
        open: () => Promise.reject(error),
        signal,
        onWaiting: () => stopped.abort(new Error("Stopped")),
      });
    await expect(run(installing, stopped.signal)).rejects.toThrow("Stopped");
    await expect(run(new Error("No network"), new AbortController().signal)).rejects.toThrow(
      "No network",
    );
  });
});

describe("titles", () => {
  it("keeps a normal goal whole and marks a longer one as cut", () => {
    const goal =
      "Enter the coupon WRONG, press Apply coupon, and check that the page says the coupon isn't valid";
    expect(shortTitle(goal)).toBe(goal);
    expect(shortTitle("Check that it isn't valid", 21)).toBe("Check that it isn't…");
  });
});

describe("what to check", () => {
  it("turns changed files into checks, ignoring tests and config", () => {
    expect(
      suggestChecksForFiles([
        "src/checkout/CouponForm.tsx",
        "src/checkout/CouponForm.test.tsx",
        "server/api/coupon.ts",
        "package.json",
      ]),
    ).toEqual([
      "Find the coupon form and use everything in it",
      "Do something that uses coupon, with valid and invalid input",
      "Open the app and check that it loads without errors",
    ]);
    expect(suggestChecksForFiles(["README.md"])).toEqual([]);
    expect(suggestChecksForFiles(["index.html", "src/App.tsx"])).toEqual([
      "Use everything on the home page",
      "Open the app and check that it loads without errors",
    ]);
  });

  it("asks the model for checks and keeps only usable lines", async () => {
    const checks = await askForChecks({
      goal: "",
      diff: { diffText: "", touchedFiles: ["a.tsx"] },
      ask: async () => ({
        text: '{"checks":[" Apply SAVE20 ",3,""]}',
        estimatedCostUsd: 0,
        usedVision: false,
      }),
    });
    expect(checks).toEqual(["Apply SAVE20"]);
  });

  it("only lets expected text prove a single check", () => {
    const setup = { ...createDefaultTesterSetup(), expectedText: "Saved" };
    expect(synthesizeRunFlows({ ...setup, checks: ["One"] })[0]).toMatchObject({
      expectedText: "Saved",
      requiresAction: true,
    });
    expect(synthesizeRunFlows({ ...setup, checks: ["One", "Two"] })[0]).not.toHaveProperty(
      "expectedText",
    );
  });

  it("finds saved tests and turns picked files into exact Playwright filters", () => {
    for (const [path, text] of [
      ["e2e/cart [new].spec.ts", ""],
      ["src/math.test.ts", 'import { it } from "vitest"'],
      ["src/login.test.ts", 'import { test } from "@playwright/test"'],
      [".maestro/buy.yaml", ""],
      ["node_modules/x/e2e/a.spec.ts", ""],
    ] as const) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    expect(findSavedTests(dir).map((t) => `${t.provider} ${t.path}`)).toEqual([
      "maestro-ad .maestro/buy.yaml",
      "playwright e2e/cart [new].spec.ts",
      "playwright src/login.test.ts",
    ]);
    expect(playwrightFilters("e2e/cart [new].spec.ts\nsrc/login.test.ts", dir)).toEqual([
      "e2e/cart \\[new\\]\\.spec\\.ts",
      "src/login\\.test\\.ts",
    ]);
    expect(playwrightFilters("checkout --config=evil.ts", dir)).toEqual(["checkout"]);
  });
});

describe("the list of testers", () => {
  it("describes itself, and never offers one that can't do a real run", async () => {
    const registry = createDefaultTesterRegistry(dir);
    const probe = {
      cwd: dir,
      platform: process.platform,
      desktopLiveAvailable: true,
      discoveredPorts: [],
      bootedDevices: [],
    } as unknown as AdapterProbeContext;
    const adapters = await registry.describeAdapters(probe);
    const status = Object.fromEntries(
      adapters.filter((a) => a.kind === "provider").map((a) => [a.id, a.status]),
    );
    expect(status).toEqual({
      "omnitrix-vision": "ready",
      playwright: "needs-setup",
      combined: "needs-setup",
      "maestro-ad": "needs-setup",
      "mcp-tester": "needs-setup",
      stagehand: "coming-next",
      "cloud-firebase": "needs-setup",
      "cloud-journeys": "needs-setup",
    });
    expect(adapters.filter((a) => a.kind === "provider").every((a) => a.summary)).toBe(true);
    expect(adapters.find((a) => a.id === "desktop")?.available).toBe(false);

    const setup = createDefaultTesterSetup("http://localhost:3000");
    const command = { ...setup, provider: "mcp-tester" as const };
    expect((await registry.resolveCapabilities(command, probe)).ready).toBe(false);
    expect(
      (
        await registry.resolveCapabilities(
          { ...command, providerOptions: { mcpCommand: "npm test" } },
          probe,
        )
      ).ready,
    ).toBe(true);
    expect(
      (await registry.resolveCapabilities({ ...setup, provider: "stagehand" }, probe)).ready,
    ).toBe(false);
  });
});

describe("looking for the app", () => {
  it("opens at once, shares one look, and reports what it finds", async () => {
    let finish = (_found: AdapterProbeContext) => {};
    const probeContext = vi.fn(
      () => new Promise<AdapterProbeContext>((resolve) => (finish = resolve)),
    );
    const host = {
      cwd: dir,
      projectId: "project-1",
      threadId,
      desktopLiveAvailable: true,
      probeContext,
      getKnownSecrets: () => [],
    } as unknown as TesterHostBridge;
    const service = new TesterService(dir, () => true);
    const found: TesterState[] = [];
    service.subscribe(threadId, ({ state }) => {
      if (state) found.push(state);
    });

    const first = await service.open(threadId, host);
    expect(first).toMatchObject({ looking: true, targets: [] });
    // The testers are known without looking, so the setup can be answered meanwhile.
    expect(first.adapters.length).toBeGreaterThan(0);
    await service.open(threadId, host);
    // A web address needs no look at what's running to be checked.
    await service.preflight(createDefaultTesterSetup("https://example.com"), host);
    expect(probeContext).toHaveBeenCalledTimes(1);

    finish({
      cwd: dir,
      projectId: "project-1",
      threadId,
      platform: process.platform,
      desktopLiveAvailable: true,
      discoveredPorts: [
        { url: "http://localhost:3000", port: 3000, label: "vite :3000", source: "thread-port" },
      ],
      bootedDevices: [],
    });
    await vi.waitFor(() => expect(found.at(-1)?.targets).toHaveLength(1));
    expect(found.at(-1)?.looking).toBeUndefined();
    // Opening again right away has nothing new to look for.
    expect((await service.open(threadId, host)).targets).toHaveLength(1);
    expect(probeContext).toHaveBeenCalledTimes(1);
  });

  it("stops saying it's looking when the look fails", async () => {
    const host = {
      cwd: dir,
      projectId: "project-1",
      threadId,
      desktopLiveAvailable: true,
      probeContext: async () => {
        throw new Error("lsof is gone");
      },
    } as unknown as TesterHostBridge;
    const service = new TesterService(dir, () => true);
    await service.open(threadId, host);
    await vi.waitFor(async () =>
      expect((await service.readState(threadId, "project-1")).looking).toBeUndefined(),
    );
  });

  it("notices a local app that stopped, and leaves other sites to the browser", async () => {
    const app = createServer((_request, response) => response.writeHead(500).end());
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/`;
    // An app that answers with an error is still there to be tested.
    expect(await localAppAnswers(url)).toBe(true);
    await new Promise((resolve) => app.close(resolve));
    expect(await localAppAnswers(url)).toBe(false);
    expect(await localAppAnswers("https://example.invalid/")).toBe(true);
  });

  it("tells a coding agent's own server from the app", () => {
    for (const name of ["agy-bin", "agy", "antigravi", "opencode-", "codex", "claude", "Claude"]) {
      expect(isCodingAgent(name), name).toBe(true);
    }
    for (const name of ["node", "bun", "Python", "agyle", "vite", null]) {
      expect(isCodingAgent(name), String(name)).toBe(false);
    }
  });

  it("knows which project a running app belongs to", async () => {
    const own = (await processFolders([process.pid])).get(process.pid);
    expect(own).toBeDefined();
    expect(isInside(process.cwd(), own!)).toBe(true);
    mkdirSync(join(dir, "shop/web"), { recursive: true });
    mkdirSync(join(dir, "shop-old"));
    expect(isInside(join(dir, "shop"), join(dir, "shop/web"))).toBe(true);
    expect(isInside(join(dir, "shop"), join(dir, "shop-old"))).toBe(false);
  });
});

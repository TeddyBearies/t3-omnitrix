import type { TesterSetup } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  migrateTesterPreferences,
  patchTesterSetup,
  resolveTesterPreferences,
  testerProjectKey,
  type TesterAnswer,
} from "~/testerPreferencesStore";
import {
  READY,
  TEST_MODEL,
  TEST_SUGGESTIONS,
  TEST_TARGET,
  TEST_TESTERS,
  testerFixture,
} from "../tester.test-fixtures";
import {
  depthOf,
  DEPTHS,
  firstIssue,
  groupTesters,
  handoffPatch,
  nextField,
  normalizeAddress,
  readySentence,
  resolveSetup,
  runnableSetup,
  type SetupFacts,
  stepIssue,
  stepSummary,
  targetPatch,
  type TesterPreflight,
  uncheckedModels,
} from "./setupFlow.logic";

const FACTS: SetupFacts = {
  targets: [TEST_TARGET],
  testers: TEST_TESTERS,
  suggestions: TEST_SUGGESTIONS,
  modelChecks: [],
  recommendedModel: { selection: TEST_MODEL, reason: "thread" },
  modelProblem: () => null,
  modelName: () => "Claude Test",
  fixerProblem: () => null,
  fixerName: () => "Codex Test",
};
const PASS: TesterPreflight = { status: "done", capabilities: READY };
const DEFAULTS = resolveTesterPreferences({}, "env:project");

function answers(
  patch: Partial<TesterSetup>,
  chosen: ReadonlyArray<TesterAnswer> = [],
  facts: SetupFacts = FACTS,
) {
  return resolveSetup({ setup: { ...DEFAULTS.setup, ...patch }, chosen }, facts);
}

describe("recommended answers", () => {
  it("fills every question from what was found, so nothing has to be typed", () => {
    const setup = answers({});
    expect(setup).toMatchObject({
      url: "http://localhost:5173",
      viewport: "both",
      runMode: "diff-sweep",
      checks: TEST_SUGGESTIONS.suggestedChecks,
      provider: "omnitrix-vision",
      testerModel: TEST_MODEL,
    });
    expect(firstIssue(setup, FACTS, PASS)).toBeNull();
  });

  it("explores when nothing changed, and keeps answers the person gave", () => {
    const facts = { ...FACTS, suggestions: { ...TEST_SUGGESTIONS, touchedFiles: [] } };
    expect(answers({}, [], facts).runMode).toBe("exploratory");
    expect(answers({ runMode: "goal", goal: "Log in" }, ["goal"], facts).runMode).toBe("goal");
    expect(answers({ checks: ["Mine"] }, ["checks"]).checks).toEqual(["Mine"]);
    expect(answers({ url: "https://example.com" }, ["app"]).url).toBe("https://example.com");
  });

  it("prefers this project's app, and asks instead of guessing between strangers", () => {
    const stranger = {
      ...TEST_TARGET,
      id: "a",
      urlOrRef: "http://localhost:8000",
      source: "configured" as const,
    };
    const other = { ...stranger, id: "b", urlOrRef: "http://localhost:9000" };
    const own = {
      ...stranger,
      id: "c",
      urlOrRef: "http://localhost:4000",
      source: "project-port" as const,
    };
    expect(answers({}, [], { ...FACTS, targets: [stranger, other, own] }).url).toBe(
      "http://localhost:4000",
    );
    expect(answers({}, [], { ...FACTS, targets: [stranger, other] }).url).toBe("");
    expect(answers({}, [], { ...FACTS, targets: [stranger] }).url).toBe("http://localhost:8000");
  });

  it("picks the tester that owns the saved tests", () => {
    expect(answers({ runMode: "regression-suite" }, ["goal"]).provider).toBe("playwright");
  });

  it("lists a tester the panel has never heard of", () => {
    const newcomer = testerFixture("brand-new", { goals: ["goal"] });
    const setup = answers({ runMode: "goal" }, ["goal"]);
    expect(groupTesters(setup, [newcomer]).ready).toEqual([newcomer]);
  });
});

describe("what stops a test from starting", () => {
  const issue = (setup: TesterSetup, preflight: TesterPreflight = PASS, facts = FACTS) =>
    firstIssue(setup, facts, preflight);

  it("asks before testing a site that isn't on this computer", () => {
    const setup = answers({ url: "example.com" }, ["app"]);
    expect(issue(setup)).toMatchObject({ step: "app", kind: "answer" });
    expect(issue({ ...setup, observationOnly: true })).toBeNull();
    expect(issue({ ...setup, allowedOrigins: ["https://example.com"] })).toBeNull();
  });

  it("puts a server's refusal on the step that can fix it", () => {
    const refusal = (blockedBy: "app" | "tester"): TesterPreflight => ({
      status: "done",
      capabilities: {
        ...READY,
        ready: false,
        setupReason: "No.",
        setupAction: "Fix it.",
        blockedBy,
      },
    });
    expect(issue(answers({}), refusal("app"))).toEqual({
      step: "app",
      kind: "check",
      message: "No. Fix it.",
    });
    expect(issue(answers({}), refusal("tester"))).toMatchObject({ step: "tester" });
  });

  it("needs a goal, a check, a command and a tester that fits", () => {
    expect(issue(answers({ runMode: "goal" }, ["goal"]))).toMatchObject({ step: "goal" });
    expect(issue(answers({ checks: [" "] }, ["checks"]))).toMatchObject({ step: "goal" });
    const command = answers({ runMode: "regression-suite", provider: "mcp-tester" }, [
      "goal",
      "tester",
    ]);
    expect(issue(command)).toMatchObject({ step: "tester", message: "Fill in: Command" });
    expect(issue({ ...command, providerOptions: { mcpCommand: "npm test" } })).toBeNull();
    expect(issue(answers({ provider: "stagehand" }, ["tester"]))).toMatchObject({
      step: "tester",
      message: "Running Stagehand scripts isn't built yet.",
    });
    expect(issue(answers({ provider: "maestro-ad" }, ["tester"]))).toMatchObject({
      step: "tester",
    });
  });

  it("says when a model is missing, gone or can't see, and lets text only pass on the web", () => {
    const setup = answers({});
    const { testerModel: _, ...without } = setup;
    expect(issue(without)).toMatchObject({ step: "ai", message: "Connect an AI first." });
    expect(issue(setup, PASS, { ...FACTS, modelProblem: () => "Signed out." })).toMatchObject({
      step: "ai",
      message: "Claude Test: Signed out.",
    });
    const blind: SetupFacts = {
      ...FACTS,
      modelChecks: [{ ...TEST_MODEL, result: "text-only", checkedAt: 1 }],
    };
    expect(issue(setup, PASS, blind)).toMatchObject({ step: "ai" });
    expect(issue({ ...setup, textOnly: true }, PASS, blind)).toBeNull();
  });

  it("doesn't call an unanswered question from the server a problem", () => {
    expect(issue(answers({}), { status: "checking" })).toBeNull();
    expect(stepIssue("rules", answers({}), FACTS, { status: "checking" })).toBeNull();
  });

  it("knows which models still have to be shown a picture", () => {
    const setup = answers({});
    expect(uncheckedModels(setup, FACTS)).toEqual([TEST_MODEL]);
    expect(uncheckedModels({ ...setup, textOnly: true }, FACTS)).toEqual([]);
    const seen: SetupFacts = {
      ...FACTS,
      modelChecks: [{ ...TEST_MODEL, result: "sees", checkedAt: 1 }],
    };
    expect(uncheckedModels(setup, seen)).toEqual([]);
  });
});

describe("what is sent", () => {
  it("leaves out answers to questions that weren't asked", () => {
    const setup = answers({
      goal: "old text",
      specFilter: "old.spec.ts",
      locatorModel: TEST_MODEL,
    });
    expect(runnableSetup(setup, TEST_TESTERS)).toMatchObject({ goal: "", specFilter: "" });
    const specs = runnableSetup(
      { ...setup, runMode: "regression-suite", provider: "playwright" },
      TEST_TESTERS,
    );
    expect(specs).not.toHaveProperty("testerModel");
    expect(specs).not.toHaveProperty("locatorModel");
    expect(specs).not.toHaveProperty("checks");
    expect(specs.specFilter).toBe("old.spec.ts");
  });

  it("drops blank checks and completes the address", () => {
    const setup = answers({ checks: [" Log in ", ""], url: "localhost:3000" }, ["checks", "app"]);
    expect(runnableSetup(setup, TEST_TESTERS)).toMatchObject({
      checks: ["Log in"],
      url: "http://localhost:3000/",
    });
    expect(normalizeAddress("example.com/a")).toBe("https://example.com/a");
  });
});

describe("rules and words", () => {
  it("gives automatic fixing rounds to work with, and takes them back", () => {
    const setup = answers({});
    const auto = patchTesterSetup(setup, handoffPatch(setup, "auto-confirmed"));
    expect(auto.maxLoops).toBe(3);
    expect(handoffPatch({ ...auto, maxLoops: 5 }, "auto-all")).toEqual({ handoffMode: "auto-all" });
    expect(patchTesterSetup(auto, handoffPatch(auto, "review")).maxLoops).toBe(1);
  });

  it("recognizes a preset and anything else as custom", () => {
    expect(depthOf(answers({}))).toBe("standard");
    expect(depthOf({ ...answers({}), ...DEPTHS.quick })).toBe("quick");
    expect(depthOf({ ...answers({}), stepLimit: 7 })).toBe("custom");
  });

  it("only promises a spending limit it can keep", () => {
    const setup = answers({});
    expect(readySentence(setup, FACTS)).toBe(
      "AI tester will run 2 checks on localhost:5173, desktop and phone. It uses Claude Test. It stops after 10 minutes. You decide what gets fixed.",
    );
    expect(readySentence({ ...setup, pricePerMillionTokens: 3 }, FACTS)).toContain(
      "10 minutes or $2.",
    );
  });

  it("names the AI that fixes the bugs, and asks again when it's gone", () => {
    const setup = { ...answers({}), fixModel: TEST_MODEL };
    const auto = { ...setup, handoffMode: "auto-confirmed" as const, maxLoops: 3 };
    expect(readySentence(auto, FACTS)).toContain(
      "Codex Test fixes the bugs and they're re-tested for you, up to 3 rounds.",
    );
    const gone = { ...FACTS, fixerProblem: () => "This account is turned off." };
    expect(stepIssue("rules", auto, gone, PASS)).toMatchObject({
      kind: "answer",
      message: "Codex Test: This account is turned off.",
    });
    expect(nextField("rules", auto, gone, PASS)).toBe("fixer");
    // Nobody fixes anything by themselves here, so it isn't in the way of the test.
    expect(stepIssue("rules", setup, gone, PASS)).toBeNull();
  });

  it("sums up each step in a line", () => {
    const setup = answers({});
    expect(stepSummary("app", setup, FACTS)).toBe("localhost:5173, desktop and phone");
    expect(stepSummary("goal", setup, FACTS)).toBe("What I just changed, 2 checks");
    expect(stepSummary("ai", { ...setup, provider: "playwright" }, FACTS)).toBe(
      "Not needed for Playwright",
    );
    expect(stepSummary("rules", setup, FACTS)).toBe("Show me first, standard");
  });
});

describe("saved answers", () => {
  it("keeps projects apart, starting each from the answers saved before that", () => {
    const { byProject = {} } = migrateTesterPreferences({
      byProject: { env: { setup: { ...DEFAULTS.setup, goal: "Old", timeoutMs: 180_000 } } },
    });
    const first = testerProjectKey("env", "one");
    const saved = {
      ...byProject,
      [first]: { ...DEFAULTS, setup: { ...DEFAULTS.setup, goal: "One" } },
    };
    expect(resolveTesterPreferences(saved, first).setup.goal).toBe("One");
    const second = resolveTesterPreferences(saved, testerProjectKey("env", "two"));
    expect(second.setup).toMatchObject({ goal: "Old", timeoutMs: 600_000 });
    expect(second.setupDone).toBe(false);
  });

  it("removes an answer that is patched away", () => {
    const setup = patchTesterSetup({ ...DEFAULTS.setup, textOnly: true }, { textOnly: undefined });
    expect(setup).not.toHaveProperty("textOnly");
  });
});

describe("an app on a phone", () => {
  const phone = {
    ...TEST_TARGET,
    id: "ios:local:sim-1",
    kind: "ios" as const,
    source: "device-service" as const,
    deviceId: "sim-1",
    deviceHostId: "local",
    suggestedAppId: "com.tiny.shop",
    suggestedBuildCommand: "npx expo run:ios",
  };
  const facts = { ...FACTS, targets: [phone] };

  it("fills in the app's id from the project, but never a command to run", () => {
    const patch = targetPatch(phone);
    expect(patch.appId).toBe("com.tiny.shop");
    expect(patch.buildCommand).toBeUndefined();
  });

  it("asks which app when the project doesn't say", () => {
    const setup = patchTesterSetup(DEFAULTS.setup, {
      ...targetPatch({ ...phone, suggestedAppId: undefined }),
    });
    expect(stepIssue("app", setup, facts, PASS)?.message).toBe(
      "Say which app on the phone to test.",
    );
    expect(nextField("app", setup, facts, PASS)).toBe("phoneApp");
    expect(stepIssue("app", { ...setup, appId: "com.tiny.shop" }, facts, PASS)).toBeNull();
  });

  it("takes the first phone that starts after Phone app was chosen", () => {
    const answers = {
      setup: patchTesterSetup(DEFAULTS.setup, { surfaceKind: "android", url: "" }),
      chosen: ["app" as const],
    };
    const waiting = { ...FACTS, targets: [] };
    expect(stepIssue("app", resolveSetup(answers, waiting), waiting, PASS)?.message).toBe(
      "Get a phone ready first.",
    );
    expect(resolveSetup(answers, facts)).toMatchObject({
      surfaceKind: "ios",
      deviceId: "sim-1",
      appId: "com.tiny.shop",
    });
  });
});

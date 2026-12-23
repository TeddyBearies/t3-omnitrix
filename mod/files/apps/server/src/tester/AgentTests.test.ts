import { createDefaultTesterSetup, type TesterCommand, type TesterSetup } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { agentSetupFrom, AgentTests, billingFromAuth, type Billing } from "./AgentTests.ts";
import type { TesterService } from "./TesterService.ts";
import type { TesterHostBridge } from "./types.ts";

const model = { instanceId: "claude", model: "sonnet" } as never;
const host = { projectId: "project-1" } as unknown as TesterHostBridge;

function harness(
  options: {
    readonly saved?: TesterSetup | null;
    readonly billing?: Billing;
    readonly enabled?: boolean;
    readonly fixing?: boolean;
    readonly approvalTimeoutMs?: number;
  } = {},
) {
  const commands: TesterCommand["action"][] = [];
  const saved =
    options.saved === undefined ? createDefaultTesterSetup("http://localhost:3000") : options.saved;
  const tester = {
    isFixing: () => options.fixing === true,
    isRunning: () => false,
    savedSetup: () => saved,
    preflight: async () => ({ ready: true }),
    needsModel: () => true,
    latestRun: () => undefined,
    command: async (command: TesterCommand) => void commands.push(command.action),
  } as unknown as TesterService;
  let ids = 0;
  const agentTests = new AgentTests(tester, {
    enabled: () => options.enabled !== false,
    billing: async () => options.billing ?? "plan",
    newId: () => `id-${++ids}`,
    ...(options.approvalTimeoutMs ? { approvalTimeoutMs: options.approvalTimeoutMs } : {}),
  });
  const start = (userSpokeAt = 1, extra: { askFirst?: boolean; checks?: string[] } = {}) =>
    agentTests.start({ threadId: "thread-1", host, threadModel: model, userSpokeAt, ...extra });
  return { agentTests, commands, start };
}

describe("tests an agent starts", () => {
  it("runs on a plan at once, with fixing turned off", async () => {
    const { commands, start } = harness();
    await expect(start(1, { checks: ["Apply a coupon"] })).resolves.toMatch(/has started/);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      _tag: "start",
      setup: { startedBy: "agent", handoffMode: "review", checks: ["Apply a coupon"] },
    });
  });

  it.each(["paid", "unknown"] as const)(
    "asks before a %s model, and runs nothing until the person says yes",
    async (billing) => {
      const { agentTests, commands, start } = harness({ billing });
      await start();
      expect(commands).toEqual([]);
      expect(agentTests.asking()).toMatchObject([{ kind: "ask", billing }]);
      await agentTests.answer(agentTests.asking()[0]!.requestId!, true);
      expect(commands).toHaveLength(1);
      expect(agentTests.asking()).toEqual([]);
    },
  );

  it("asks outside Full access even on a plan", async () => {
    const { commands, start, agentTests } = harness();
    await start(1, { askFirst: true });
    expect(commands).toEqual([]);
    expect(agentTests.asking()).toHaveLength(1);
  });

  it("asks every time, even after a yes", async () => {
    const { agentTests, commands, start } = harness({ billing: "paid" });
    await start();
    await agentTests.answer(agentTests.asking()[0]!.requestId!, true);
    await start();
    expect(commands).toHaveLength(1);
    expect(agentTests.asking()).toHaveLength(1);
  });

  it("runs nothing on a no, and tells the agent", async () => {
    const { agentTests, commands, start } = harness({ billing: "paid" });
    await start();
    await agentTests.answer(agentTests.asking()[0]!.requestId!, false);
    expect(commands).toEqual([]);
    expect(agentTests.results("thread-1")).toBe("The person said not to run it.");
  });

  it("runs nothing when nobody answers", async () => {
    const { agentTests, commands, start } = harness({ billing: "paid", approvalTimeoutMs: 5 });
    await start();
    const late = agentTests.asking()[0]!.requestId!;
    const said = await agentTests.wait("thread-1", new AbortController().signal);
    expect(said).toMatch(/Nobody answered/);
    await agentTests.answer(late, true);
    expect(commands).toEqual([]);
  });

  it("stops at three until the person writes again", async () => {
    const { commands, start } = harness();
    for (let i = 0; i < 3; i++) await start(1);
    await expect(start(1)).rejects.toThrow(/3 tests/);
    await start(2);
    expect(commands).toHaveLength(4);
  });

  it.each([
    { name: "when turned off", options: { enabled: false }, says: /turned off/ },
    { name: "from the agent fixing the bugs", options: { fixing: true }, says: /fixing bugs/ },
    { name: "before the person has set it up", options: { saved: null }, says: /no saved setup/ },
    {
      name: "against a website",
      options: { saved: createDefaultTesterSetup("https://shop.example.com") },
      says: /apps on this computer/,
    },
  ])("is refused $name", async ({ options, says }) => {
    const { commands, start } = harness(options);
    await expect(start()).rejects.toThrow(says);
    expect(commands).toEqual([]);
  });

  it("allows a website the person added to the allowed sites", async () => {
    const saved = createDefaultTesterSetup("https://shop.example.com");
    const { commands, start } = harness({
      saved: { ...saved, allowedOrigins: ["https://shop.example.com"] },
    });
    await start();
    expect(commands).toHaveLength(1);
  });

  it("never carries over automatic fixing or saved tests to write", () => {
    const saved = {
      ...createDefaultTesterSetup("http://localhost:3000"),
      handoffMode: "auto-all" as const,
      maxLoops: 5,
      promoteFixedToTests: true,
      fixModel: model,
    };
    const setup = agentSetupFrom(saved, []);
    expect(setup).toMatchObject({
      handoffMode: "review",
      maxLoops: 1,
      promoteFixedToTests: false,
    });
    expect(setup).not.toHaveProperty("fixModel");
  });

  it.each([
    [{ type: "max", label: "Claude Max Subscription" }, "plan"],
    [{ type: "chatgpt", label: "ChatGPT Plus" }, "plan"],
    [{ type: "apiKey", label: "Claude API Key" }, "paid"],
    [{ type: "bedrock", label: "Amazon Bedrock" }, "paid"],
    [{ type: "pi", label: undefined }, "unknown"],
  ] as const)("knows how %j is billed", (auth, billing) => {
    expect(billingFromAuth(auth)).toBe(billing);
  });
});

import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { usageReserveDraft, usageReserveKey } from "@t3tools/shared/usageLimits";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { fakeTimers, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  atom: { sentinel: "usageReserveEnvironmentsAtom" },
  environments: [] as unknown[],
  update: vi.fn(),
}));

vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: ((atom: unknown) =>
      atom === state.atom
        ? state.environments
        : (actual.useAtomValue as (value: unknown) => unknown)(atom)) as never,
  };
});
vi.mock("./usageReserveState", () => ({
  usageReserveEnvironmentsAtom: state.atom,
  usageReserveEntries: (
    envs: Array<{
      environmentId: EnvironmentId;
      label: string;
      connected: boolean;
      editable: boolean;
      providers: ServerProvider[];
      rules: Record<
        string,
        { instanceId: string; label: string; minimumRemaining: number; revision: string }
      >;
    }>,
  ) =>
    envs.flatMap((environment) =>
      Object.entries(environment.rules).map(([id, rule]) => ({
        environment,
        id,
        rule,
        provider: environment.providers.find((p) => p.instanceId === rule.instanceId),
        status: "active" as const,
        remaining: 70,
      })),
    ),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.update }));

import { scrollToUsageReserve } from "./UsageReserves";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-11-30T09:00:00.000Z";
const now = Date.parse(checkedAt);
const environmentId = EnvironmentId.make("local");
const weekly = { id: "weekly", kind: "weekly", label: "Weekly" } as const;

function codex(name: string, email: string, usedPercent: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(name),
    driver: ProviderDriverKind.make("codex"),
    displayName: name,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated", email },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows: [{ ...weekly, usedPercent }] },
  };
}

function presentations(providers: readonly ServerProvider[]) {
  return new Map([
    [environmentId, { entry: { target: { label: "Local" } }, serverConfig: { providers } }],
  ]) as never;
}

function arrange(
  providers: readonly ServerProvider[],
  options: Parameters<typeof setEnvironment>[1] = {},
) {
  state.update.mockReset();
  state.update.mockResolvedValue({ _tag: "Success" });
  setEnvironment(providers, options);
}

function setEnvironment(
  providers: readonly ServerProvider[],
  options: {
    readonly rules?: Record<string, unknown>;
    readonly readOnlyReason?: string | null;
  } = {},
) {
  const readOnlyReason = options.readOnlyReason ?? null;
  state.environments = [
    {
      environmentId,
      label: "Local",
      connected: true,
      providers,
      rules: options.rules ?? {},
      readOnlyReason,
      editable: readOnlyReason === null,
    },
  ];
}

const ruleFor = (provider: ServerProvider, minimumRemaining: number, revision = "r1") => {
  const draft = usageReserveDraft(provider, weekly)!;
  return {
    id: usageReserveKey(provider.instanceId, weekly),
    rule: { ...draft, minimumRemaining, revision },
  };
};

const slideIn = (name: string) => {
  const button = page.getByRole("button", { name }).query();
  return button !== null && button.closest("[inert]") === null;
};
const slider = () => page.getByRole("slider", { name: "Weekly usage limit" });
const limitTrigger = () =>
  page.getByRole("button", { name: /^(Limit|Stop ≤|Paused ≤|Editing)/ }).first();
const ui = (providers: readonly ServerProvider[]) => (
  <UsageLimitsPooled presentations={presentations(providers)} now={now} />
);

describe("explicit usage limit editing and guardrails", () => {
  it("hides the ghost handle when no limit is set and never creates a limit on a casual bar click", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider]);
    await using _screen = await render(ui([provider]));
    expect(slider().query()).toBeNull();
    expect(slideIn("Save")).toBe(false);

    const bar = page.getByRole("button", { name: /70% left/ }).first();
    const { width, height } = bar.element().getBoundingClientRect();
    await bar.click({ position: { x: width / 3, y: height / 2 } });

    expect(slider().query()).toBeNull();
    expect(slideIn("Save")).toBe(false);
    expect(state.update).not.toHaveBeenCalled();
  });

  it("opens the inline editor on + Limit, supports presets & keyboard steps, and saves only on Save", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider]);
    await using screen = await render(ui([provider]));

    await limitTrigger().click();
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "20");
    await page.getByRole("button", { name: "10%" }).click();
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "10");

    slider().element().focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "16");
    await expect
      .element(page.getByText("Pauses new work at 16% left · 54% still usable."))
      .toBeVisible();
    expect(state.update).not.toHaveBeenCalled();

    await page.getByRole("button", { name: "Save" }).click();
    const { id } = ruleFor(provider, 16);
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update.mock.calls[0]?.[0]).toMatchObject({
      environmentId,
      input: {
        patch: {
          usageReserveEdits: {
            [id]: { expectedRevision: null, value: { minimumRemaining: 16, windowId: "weekly" } },
          },
        },
      },
    });
    await screen.rerender(ui([provider]));
  });

  it("drops the draft on Cancel and on Escape", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider]);
    await using _screen = await render(ui([provider]));
    await limitTrigger().click();
    await page.getByRole("button", { name: "30%" }).click();
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "30");
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(slider().query()).toBeNull();

    await limitTrigger().click();
    slider().element().focus();
    await userEvent.keyboard("{Escape}");
    expect(slider().query()).toBeNull();
    expect(state.update).not.toHaveBeenCalled();
  });

  it("allows dragging the bar while editing and warns when saving pauses immediately", async () => {
    using _timers = fakeTimers();
    const provider = codex("codex", "me@example.test", 90);
    arrange([provider]);
    await using _screen = await render(ui([provider]));
    await limitTrigger().click();
    const warning = page.getByText("Saving pauses new work now (10% left).");
    await expect.element(warning).toBeVisible();
    await expect.element(warning).toHaveClass(/text-warning/);

    const bar = page.getByRole("button", { name: /10% left/ }).first();
    const { width, height } = bar.element().getBoundingClientRect();
    await userEvent.dragAndDrop(slider(), bar, {
      targetPosition: { x: width * 0.6, y: height / 2 },
    });
    const value = Number(slider().element().getAttribute("aria-valuenow"));
    expect(Math.abs(value - 60)).toBeLessThanOrEqual(3);
    await vi.advanceTimersByTimeAsync(800);
    expect(state.update).not.toHaveBeenCalled();
  });

  it("removes a saved limit in 1 click from either the guardrail chip or inline Remove", async () => {
    const provider = codex("codex", "me@example.test", 30);
    const { id, rule } = ruleFor(provider, 20);
    arrange([provider], { rules: { [id]: rule } });
    await using _screen = await render(ui([provider]));
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "20");
    // Compact guardrail strip shows the chip without repeating single environment label.
    await expect.element(page.getByText("Usage guardrails")).toBeVisible();

    await page.getByRole("button", { name: /Remove codex · Weekly limit/ }).click();
    expect(state.update.mock.calls[0]?.[0]).toMatchObject({
      input: { patch: { usageReserveEdits: { [id]: { expectedRevision: "r1", value: null } } } },
    });
  });

  it("keeps the draft after a failed save and retries it", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider]);
    state.update.mockResolvedValueOnce({ _tag: "Failure" });
    await using _screen = await render(ui([provider]));
    await limitTrigger().click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect.element(page.getByText("Could not save the limit for codex.")).toBeVisible();
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "20");
    await page.getByRole("button", { name: "Retry" }).click();
    expect(state.update).toHaveBeenCalledTimes(2);
    await expect.poll(() => slideIn("Save")).toBe(false);
  });

  it("blocks Save when the limit changed while editing", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider]);
    await using screen = await render(ui([provider]));
    await limitTrigger().click();
    const { id, rule } = ruleFor(provider, 40, "elsewhere");
    setEnvironment([provider], { rules: { [id]: rule } });
    await screen.rerender(ui([provider]));
    await expect.element(page.getByText("The limit changed while you were editing.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Save" })).toBeDisabled();
    await page.getByRole("button", { name: "Use current limit" }).click();
    await expect.element(slider()).toHaveAttribute("aria-valuenow", "40");
  });

  it("disables the trigger when limits cannot be changed here", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider], { readOnlyReason: "permission" });
    await using _screen = await render(ui([provider]));
    await expect.element(limitTrigger()).toBeDisabled();
  });

  it("applies one editor to every account in a pooled row and names them before Save", async () => {
    const work = codex("Work", "work@example.test", 30);
    const home = codex("Home", "home@example.test", 50);
    arrange([work, home]);
    await using _screen = await render(ui([work, home]));
    await limitTrigger().click();
    expect(page.getByRole("slider").elements()).toHaveLength(1);
    await expect.element(page.getByText("Applies to 2 accounts: Home, Work")).toBeVisible();
    await page.getByRole("button", { name: "Save" }).click();
    const edits = state.update.mock.calls[0]?.[0].input.patch.usageReserveEdits as object;
    expect(Object.keys(edits)).toHaveLength(2);
  });

  it("keeps the row label on one line when the Paused badge is showing", async () => {
    const label = "Gemini · Weekly";
    const base = codex("codex", "me@example.test", 88);
    const provider: ServerProvider = {
      ...base,
      usageLimits: { checkedAt, windows: [{ ...weekly, label, usedPercent: 88 }] },
    };
    arrange([provider], { rules: { [ruleFor(provider, 20).id]: ruleFor(provider, 20).rule } });
    // The label column is only a fixed 11rem at md+, which is where it was being crushed.
    await page.viewport(1200, 800);
    await using _screen = await render(ui([provider]));
    await expect.element(page.getByRole("button", { name: /^Paused ≤ 20%/ })).toBeVisible();
    await expect
      .element(page.getByText("Paused: 12% left is below your 20% floor.").first())
      .toBeVisible();
    const el = page.getByText(label, { exact: true }).element() as HTMLElement;
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
    expect(el.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight * 1.5);
  });

  it("says the limit was reached, not just passed, when quota sits exactly on the floor", async () => {
    const provider = codex("codex", "me@example.test", 80);
    arrange([provider], { rules: { [ruleFor(provider, 20).id]: ruleFor(provider, 20).rule } });
    await using _screen = await render(ui([provider]));
    await expect
      .element(page.getByText("Paused: 20% left has reached your 20% floor.").first())
      .toBeVisible();
  });

  it("scrolls to the bar and opens its editor from scrollToUsageReserve", async () => {
    const provider = codex("codex", "me@example.test", 30);
    arrange([provider]);
    await using _screen = await render(ui([provider]));
    expect(scrollToUsageReserve(usageReserveKey(provider.instanceId, weekly))).toBe(true);
    await expect.element(slider()).toBeVisible();
    expect(scrollToUsageReserve("missing")).toBe(false);
  });
});

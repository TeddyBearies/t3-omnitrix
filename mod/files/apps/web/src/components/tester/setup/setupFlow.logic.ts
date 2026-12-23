import type {
  ModelSelection,
  ResolvedRunCapabilities,
  TesterAdapterDescriptor,
  TesterCustomTester,
  TesterModelCheck,
  TesterRunMode,
  TesterSetup,
  TesterSuggestionsResult,
  TesterSurfaceKind,
  TesterTargetDescriptor,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";
import type { TesterProjectPreferences, TesterSetupPatch } from "~/testerPreferencesStore";

export const SETUP_STEPS = ["app", "goal", "tester", "ai", "rules"] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];

/** Whether the server says this setup can run. */
export type TesterPreflight =
  | { readonly status: "checking" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "done"; readonly capabilities: ResolvedRunCapabilities };

export type ModelReason = "last" | "default" | "thread" | "first";

/** Everything Tester found out for itself. The person's answers are kept apart from it. */
export interface SetupFacts {
  readonly targets: ReadonlyArray<TesterTargetDescriptor>;
  readonly testers: ReadonlyArray<TesterAdapterDescriptor>;
  readonly customTesters?: ReadonlyArray<TesterCustomTester>;
  readonly suggestions: TesterSuggestionsResult | null;
  readonly modelChecks: ReadonlyArray<TesterModelCheck>;
  readonly recommendedModel: {
    readonly selection: ModelSelection;
    readonly reason: ModelReason;
  } | null;
  /** Why a model can't be used right now, or null. */
  readonly modelProblem: (selection: ModelSelection) => string | null;
  readonly modelName: (selection: ModelSelection) => string;
  /** The same for the coding agents, which are the ones that can fix bugs. */
  readonly fixerProblem: (selection: ModelSelection) => string | null;
  readonly fixerName: (selection: ModelSelection) => string;
}

export interface StepIssue {
  readonly step: SetupStepId;
  readonly message: string;
  /** `answer` needs a different answer here; `check` can pass on another try. */
  readonly kind: "answer" | "check";
}

const MAX_SUGGESTED_CHECKS = 6;

export function hasAddress(kind: TesterSurfaceKind): boolean {
  return kind === "web" || kind === "mobile-web" || kind === "electron" || kind === "tauri";
}

export function isDevice(kind: TesterSurfaceKind): boolean {
  return kind === "ios" || kind === "android";
}

/** Reads an address the way a person types one: "localhost:3000" is enough. */
export function normalizeAddress(input: string): string {
  const text = input.trim();
  if (!text || /^[a-z][a-z\d+.-]*:\/\//i.test(text)) return text;
  const host = text.split(/[/:?#]/)[0] ?? "";
  return `${isLoopbackHost(host) ? "http" : "https"}://${text}`;
}

export function parseAddress(input: string): URL | null {
  try {
    const url = new URL(normalizeAddress(input));
    return /^https?:$/.test(url.protocol) && url.hostname ? url : null;
  } catch {
    return null;
  }
}

/** The site a setup needs permission for, or null when it's on this computer. */
export function outsideSite(setup: TesterSetup): string | null {
  if (!hasAddress(setup.surfaceKind)) return null;
  const url = parseAddress(setup.url);
  return url && !isLoopbackHost(url.hostname) ? url.origin : null;
}

export function targetPatch(target: TesterTargetDescriptor): TesterSetupPatch {
  return {
    surfaceKind: target.kind,
    url: target.urlOrRef,
    targetId: target.id,
    deviceHostId: target.deviceHostId,
    deviceId: target.deviceId,
    // Only the app's id is filled in. A command from the project is offered, never taken.
    ...(target.suggestedAppId ? { appId: target.suggestedAppId } : {}),
  };
}

/** This thread's app, the one used last time, or this project's. Anything else would be a guess. */
export function recommendTarget(
  targets: ReadonlyArray<TesterTargetDescriptor>,
  lastTargetId: string | undefined,
): TesterTargetDescriptor | null {
  const usable = targets.filter((target) => target.available && !target.isCodingAgent);
  return (
    usable.find((target) => target.source === "thread-port") ??
    usable.find((target) => target.id === lastTargetId) ??
    usable.find((target) => target.source === "project-port") ??
    (usable.length === 1 ? usable[0]! : null)
  );
}

function supports(tester: TesterAdapterDescriptor, runMode: TesterRunMode): boolean {
  return tester.goals === undefined || tester.goals.includes(runMode);
}

/** The AI tester runs saved tests only when they are Android Journeys, which it can read. */
function followsJourney(tester: TesterAdapterDescriptor, setup: TesterSetup): boolean {
  return (
    tester.id === "omnitrix-vision" &&
    setup.runMode === "regression-suite" &&
    setup.surfaceKind === "android" &&
    (setup.specFilter === "" || /\.xml$/im.test(setup.specFilter))
  );
}

function fits(tester: TesterAdapterDescriptor, setup: TesterSetup): boolean {
  return (
    tester.supportedSurfaces.includes(setup.surfaceKind) &&
    (supports(tester, setup.runMode) || followsJourney(tester, setup))
  );
}

export interface TesterGroups {
  readonly ready: ReadonlyArray<TesterAdapterDescriptor>;
  readonly needsSetup: ReadonlyArray<TesterAdapterDescriptor>;
  readonly comingNext: ReadonlyArray<TesterAdapterDescriptor>;
  readonly otherKinds: ReadonlyArray<TesterAdapterDescriptor>;
}

export function groupTesters(
  setup: TesterSetup,
  testers: ReadonlyArray<TesterAdapterDescriptor>,
): TesterGroups {
  const ready: TesterAdapterDescriptor[] = [];
  const needsSetup: TesterAdapterDescriptor[] = [];
  const comingNext: TesterAdapterDescriptor[] = [];
  const otherKinds: TesterAdapterDescriptor[] = [];
  for (const tester of testers) {
    if (tester.status === "coming-next") comingNext.push(tester);
    else if (!fits(tester, setup)) otherKinds.push(tester);
    else if (tester.available) ready.push(tester);
    else needsSetup.push(tester);
  }
  return { ready, needsSetup, comingNext, otherKinds };
}

function savedTestProvider(setup: TesterSetup, suggestions: TesterSuggestionsResult | null) {
  const picked = new Set(setup.specFilter.split("\n"));
  const fitting = savedTestsFor(setup.surfaceKind, suggestions);
  return (fitting.find((test) => picked.has(test.path)) ?? fitting[0])?.provider;
}

export function savedTestsFor(
  surface: TesterSurfaceKind,
  suggestions: TesterSuggestionsResult | null,
) {
  return (suggestions?.savedTests ?? []).filter((test) =>
    // Journeys are Android's own, and the only saved tests the AI tester runs.
    test.provider === "omnitrix-vision"
      ? surface === "android"
      : (test.provider === "maestro-ad") === isDevice(surface),
  );
}

export function recommendTester(
  setup: TesterSetup,
  facts: Pick<SetupFacts, "testers" | "suggestions">,
) {
  const { ready, needsSetup } = groupTesters(setup, facts.testers);
  const forSavedTests =
    setup.runMode === "regression-suite" ? savedTestProvider(setup, facts.suggestions) : undefined;
  return ready.find((tester) => tester.id === forSavedTests) ?? ready[0] ?? needsSetup[0] ?? null;
}

export function currentTester(
  setup: TesterSetup,
  testers: ReadonlyArray<TesterAdapterDescriptor>,
): TesterAdapterDescriptor | null {
  return testers.find((tester) => tester.id === setup.provider) ?? null;
}

/** A project's own tester goes by the name its file gives it. */
function testerName(setup: TesterSetup, facts: SetupFacts): string {
  const custom =
    setup.provider === "mcp-tester"
      ? facts.customTesters?.find((tester) => tester.id === setup.providerOptions.customTester)
      : undefined;
  return custom?.name ?? currentTester(setup, facts.testers)?.displayName ?? setup.provider;
}

/** The person's answers, with Tester's own findings where they haven't given one. */
export function resolveSetup(
  preferences: Pick<TesterProjectPreferences, "setup" | "chosen">,
  facts: SetupFacts,
): TesterSetup {
  const chosen = new Set(preferences.chosen);
  const next: Record<string, unknown> = { ...preferences.setup };
  const setup = next as unknown as TesterSetup;
  const { suggestions } = facts;

  if (!chosen.has("app")) {
    const target = recommendTarget(facts.targets, setup.targetId);
    if (target) Object.assign(next, targetPatch(target));
    else if (!setup.targetId) next.url = "";
  }
  // "Phone app" was chosen before a phone was running: take the first one that comes up.
  if (isDevice(setup.surfaceKind) && !setup.deviceId) {
    const phone = facts.targets.find((target) => isDevice(target.kind) && target.available);
    if (phone) {
      Object.assign(next, targetPatch(phone), setup.appId ? { appId: setup.appId } : {});
    }
  }
  if (!hasAddress(setup.surfaceKind)) next.viewport = "desktop";
  else if (!chosen.has("screen"))
    next.viewport = suggestions?.touchesInterface ? "both" : "desktop";

  if (!chosen.has("goal")) {
    next.runMode = suggestions?.touchedFiles?.length ? "diff-sweep" : "exploratory";
  }
  if (!chosen.has("checks")) {
    next.checks = suggestions?.suggestedChecks?.slice(0, MAX_SUGGESTED_CHECKS) ?? [];
  }
  if (!chosen.has("tester")) {
    const tester = recommendTester(setup, facts);
    if (tester) next.provider = tester.id;
  }
  if (!chosen.has("model")) next.testerModel = facts.recommendedModel?.selection;

  for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
  return setup;
}

/** What is sent to the server: only the answers that belong to the chosen goal and tester. */
export function runnableSetup(
  setup: TesterSetup,
  testers: ReadonlyArray<TesterAdapterDescriptor>,
): TesterSetup {
  const { checks, testerModel, locatorModel, textOnly, pricePerMillionTokens, ...rest } = setup;
  const usesModel = currentTester(setup, testers)?.needsModel === true;
  const lines = (checks ?? []).map((check) => check.trim()).filter(Boolean);
  const ownGoal = setup.runMode === "goal" || setup.runMode === "exploratory";
  return {
    ...rest,
    url: hasAddress(setup.surfaceKind) ? (parseAddress(setup.url)?.href ?? setup.url) : setup.url,
    goal: ownGoal ? setup.goal.trim() : "",
    specFilter: setup.runMode === "regression-suite" ? setup.specFilter : "",
    ...(setup.runMode === "diff-sweep" && lines.length > 0 ? { checks: lines } : {}),
    ...(usesModel && testerModel ? { testerModel } : {}),
    ...(usesModel && locatorModel && !textOnly ? { locatorModel } : {}),
    ...(usesModel && textOnly ? { textOnly } : {}),
    ...(usesModel && pricePerMillionTokens ? { pricePerMillionTokens } : {}),
  };
}

export type ModelSight = "sees" | "text-only" | "unknown";

export function modelSight(
  selection: ModelSelection,
  checks: ReadonlyArray<TesterModelCheck>,
): ModelSight {
  return (
    checks.find(
      (check) => check.instanceId === selection.instanceId && check.model === selection.model,
    )?.result ?? "unknown"
  );
}

/** Models a run will show pictures to that haven't been checked yet. */
export function uncheckedModels(
  setup: TesterSetup,
  facts: SetupFacts,
): ReadonlyArray<ModelSelection> {
  if (!currentTester(setup, facts.testers)?.needsModel || setup.textOnly) return [];
  return [setup.testerModel, setup.locatorModel].filter(
    (selection): selection is ModelSelection =>
      selection !== undefined && modelSight(selection, facts.modelChecks) === "unknown",
  );
}

export function stepIssue(
  step: SetupStepId,
  setup: TesterSetup,
  facts: SetupFacts,
  preflight: TesterPreflight,
  resolve: MessageResolver = m,
): StepIssue | null {
  const answer = (message: string): StepIssue => ({ step, message, kind: "answer" });
  const blocked = (by: "app" | "tester"): StepIssue | null => {
    if (preflight.status !== "done" || preflight.capabilities.ready) return null;
    const { setupReason, setupAction, blockedBy = "tester" } = preflight.capabilities;
    if (blockedBy !== by) return null;
    return { step, message: [setupReason, setupAction].filter(Boolean).join(" "), kind: "check" };
  };

  switch (step) {
    case "app": {
      if (setup.surfaceKind === "desktop") {
        const own = facts.targets.find((target) => target.kind === "desktop");
        if (own?.available) return blocked("app");
        return answer(
          resolve(
            own
              ? msg("Turn on Desktop control first.")
              : msg("Choose an app or enter its address."),
          ),
        );
      }
      if (!hasAddress(setup.surfaceKind)) {
        const running = facts.targets.some(
          (target) => target.kind === setup.surfaceKind && target.available,
        );
        if (!running) {
          return answer(
            resolve(
              setup.deviceId
                ? msg("That device isn't running anymore.")
                : msg("Get a phone ready first."),
            ),
          );
        }
        if (isDevice(setup.surfaceKind) && !setup.appId?.trim()) {
          return answer(resolve(msg("Say which app on the phone to test.")));
        }
        return blocked("app");
      }
      if (!setup.url.trim()) return answer(resolve(msg("Choose an app or enter its address.")));
      if (!parseAddress(setup.url)) {
        return answer(resolve(msg("That doesn't look like a web address.")));
      }
      const site = outsideSite(setup);
      if (site && !setup.observationOnly && !setup.allowedOrigins.includes(site)) {
        return answer(resolve(msg("Choose what Juryrigg may do on this site.")));
      }
      return blocked("app");
    }
    case "goal":
      if (setup.runMode === "goal" && !setup.goal.trim()) {
        return answer(resolve(msg("Describe what to check first.")));
      }
      if (setup.runMode === "diff-sweep" && !setup.checks?.some((check) => check.trim())) {
        return answer(resolve(msg("Add at least one check.")));
      }
      return null;
    case "tester": {
      const tester = currentTester(setup, facts.testers);
      if (!tester) return answer(resolve(msg("Choose a tester.")));
      if (tester.status === "coming-next") {
        return answer(
          tester.unavailableReason ??
            resolve(msg("{name} isn't ready yet.", { name: tester.displayName })),
        );
      }
      if (!tester.supportedSurfaces.includes(setup.surfaceKind)) {
        return answer(
          resolve(msg("{name} can't test this kind of app.", { name: tester.displayName })),
        );
      }
      if (!supports(tester, setup.runMode) && !followsJourney(tester, setup)) {
        return answer(
          resolve(msg("{name} can't work toward that goal.", { name: tester.displayName })),
        );
      }
      const missing = missingField(setup, tester);
      if (missing) return answer(resolve(msg("Fill in: {field}", { field: missing.label })));
      return blocked("tester");
    }
    case "ai": {
      if (!currentTester(setup, facts.testers)?.needsModel) return null;
      if (!setup.testerModel) return answer(resolve(msg("Connect an AI first.")));
      const problem = facts.modelProblem(setup.testerModel);
      if (problem) {
        return answer(`${facts.modelName(setup.testerModel)}: ${problem}`);
      }
      if (setup.textOnly) {
        return hasAddress(setup.surfaceKind)
          ? null
          : answer(resolve(msg("This kind of app needs a model that can see screenshots.")));
      }
      const blind = [setup.testerModel, setup.locatorModel].find(
        (selection) => selection && modelSight(selection, facts.modelChecks) === "text-only",
      );
      return blind
        ? answer(resolve(msg("{model} can't see screenshots.", { model: facts.modelName(blind) })))
        : null;
    }
    case "rules": {
      // Someone who goes through the bugs first picks who fixes them then.
      if (setup.handoffMode === "review" || !setup.fixModel) return null;
      const problem = facts.fixerProblem(setup.fixModel);
      return problem ? answer(`${facts.fixerName(setup.fixModel)}: ${problem}`) : null;
    }
  }
}

/** The control on a step that needs the person now, or null when the step can go on as it is. */
export type NextField =
  | "app"
  | "address"
  | "site"
  | "phoneApp"
  | "goal"
  | "checks"
  | "tester"
  | "model"
  | "fixer"
  | { readonly setupField: string };

export function nextField(
  step: SetupStepId,
  setup: TesterSetup,
  facts: SetupFacts,
  preflight: TesterPreflight,
): NextField | null {
  if (stepIssue(step, setup, facts, preflight)?.kind !== "answer") return null;
  switch (step) {
    case "app": {
      if (!hasAddress(setup.surfaceKind)) {
        const running = facts.targets.some((t) => t.kind === setup.surfaceKind && t.available);
        return isDevice(setup.surfaceKind) && running ? "phoneApp" : "app";
      }
      if (parseAddress(setup.url)) return "site";
      const canPick = facts.targets.some((target) => target.available && !target.isCodingAgent);
      return !setup.url.trim() && canPick ? "app" : "address";
    }
    case "goal":
      return setup.runMode === "goal" ? "goal" : "checks";
    case "tester": {
      const tester = currentTester(setup, facts.testers);
      if (!tester || tester.status === "coming-next" || !fits(tester, setup)) return "tester";
      const missing = missingField(setup, tester);
      return missing ? { setupField: missing.key } : "tester";
    }
    case "ai":
      return "model";
    case "rules":
      return "fixer";
  }
}

function missingField(setup: TesterSetup, tester: TesterAdapterDescriptor) {
  return tester.setupFields?.find(
    (field) => field.required && !(setup.providerOptions[field.key] ?? field.defaultValue)?.trim(),
  );
}

export function firstIssue(
  setup: TesterSetup,
  facts: SetupFacts,
  preflight: TesterPreflight,
  resolve: MessageResolver = m,
): StepIssue | null {
  for (const step of SETUP_STEPS) {
    const issue = stepIssue(step, setup, facts, preflight, resolve);
    if (issue) return issue;
  }
  return null;
}

export const DEPTHS = {
  quick: { stepLimit: 10, timeoutMs: 300_000, maxCostUsd: 0.5 },
  standard: { stepLimit: 25, timeoutMs: 600_000, maxCostUsd: 2 },
  thorough: { stepLimit: 60, timeoutMs: 1_800_000, maxCostUsd: 5 },
} as const;
export type Depth = keyof typeof DEPTHS | "custom";

export function depthOf(setup: TesterSetup): Depth {
  for (const [name, limits] of Object.entries(DEPTHS)) {
    if (
      setup.stepLimit === limits.stepLimit &&
      setup.timeoutMs === limits.timeoutMs &&
      setup.maxCostUsd === limits.maxCostUsd
    ) {
      return name as Depth;
    }
  }
  return "custom";
}

/** Turning automatic fixing on without rounds would stop before the first re-test. */
export function handoffPatch(
  setup: TesterSetup,
  handoffMode: TesterSetup["handoffMode"],
): TesterSetupPatch {
  if (handoffMode === "review") return { handoffMode, maxLoops: 1, pauseBetweenLoops: false };
  return { handoffMode, ...(setup.handoffMode === "review" ? { maxLoops: 3 } : {}) };
}

/** Which limits a run will really obey. A spending limit needs a known price. */
export function activeLimits(setup: TesterSetup, tester: TesterAdapterDescriptor | null) {
  const limits = tester?.limits ?? [];
  return {
    steps: limits.includes("steps"),
    cost: limits.includes("cost") && setup.pricePerMillionTokens !== undefined,
  };
}

export function formatMoney(value: number): string {
  return `$${value % 1 === 0 ? value : value.toFixed(2)}`;
}

export function screenLabel(
  viewport: TesterSetup["viewport"],
  resolve: MessageResolver = m,
): string {
  if (viewport === "both") return resolve(msg("desktop and phone"));
  return viewport === "mobile-web" ? resolve(msg("phone")) : resolve(msg("desktop"));
}

export function appLabel(setup: TesterSetup, facts: Pick<SetupFacts, "targets">): string {
  const target = facts.targets.find((candidate) => candidate.id === setup.targetId);
  if (target) return target.label;
  const url = parseAddress(setup.url);
  return url ? `${url.host}${url.pathname === "/" ? "" : url.pathname}` : setup.url;
}

export function goalLabel(runMode: TesterRunMode, resolve: MessageResolver = m): string {
  switch (runMode) {
    case "diff-sweep":
      return resolve(msg("What I just changed"));
    case "goal":
      return resolve(msg("Something specific"));
    case "exploratory":
      return resolve(msg("Look around for bugs"));
    case "regression-suite":
      return resolve(msg("Run my saved tests"));
  }
}

function checkCount(setup: TesterSetup): number {
  return (setup.checks ?? []).filter((check) => check.trim()).length;
}

/** One line that says what a finished step was answered with. */
export function stepSummary(
  step: SetupStepId,
  setup: TesterSetup,
  facts: SetupFacts,
  resolve: MessageResolver = m,
): string {
  switch (step) {
    case "app":
      return hasAddress(setup.surfaceKind)
        ? `${appLabel(setup, facts)}, ${screenLabel(setup.viewport, resolve)}`
        : appLabel(setup, facts);
    case "goal": {
      if (setup.runMode === "goal" && setup.goal.trim()) return setup.goal.trim();
      const label = goalLabel(setup.runMode, resolve);
      if (setup.runMode === "diff-sweep") {
        return `${label}, ${resolve(msg("{count, plural, one {# check} other {# checks}}", { count: checkCount(setup) }))}`;
      }
      const picked = setup.specFilter.split("\n").filter(Boolean).length;
      return setup.runMode === "regression-suite" && picked > 0
        ? `${label}, ${resolve(msg("{count} picked", { count: picked }))}`
        : label;
    }
    case "tester":
      return testerName(setup, facts);
    case "ai": {
      const tester = currentTester(setup, facts.testers);
      if (!tester?.needsModel) {
        return resolve(
          msg("Not needed for {tester}", { tester: tester?.displayName ?? setup.provider }),
        );
      }
      if (!setup.testerModel) return resolve(msg("None connected"));
      const name = facts.modelName(setup.testerModel);
      return setup.textOnly ? resolve(msg("{model}, page text only", { model: name })) : name;
    }
    case "rules":
      return `${handoffLabel(setup.handoffMode, resolve)}, ${depthLabel(depthOf(setup), resolve).toLowerCase()}`;
  }
}

export function handoffLabel(
  mode: TesterSetup["handoffMode"],
  resolve: MessageResolver = m,
): string {
  switch (mode) {
    case "review":
      return resolve(msg("Show me first"));
    case "auto-confirmed":
      return resolve(msg("Fix confirmed bugs and re-test"));
    case "auto-all":
      return resolve(msg("Fix everything it reports"));
  }
}

export function depthLabel(depth: Depth, resolve: MessageResolver = m): string {
  switch (depth) {
    case "quick":
      return resolve(msg("Quick"));
    case "standard":
      return resolve(msg("Standard"));
    case "thorough":
      return resolve(msg("Thorough"));
    case "custom":
      return resolve(msg("Custom"));
  }
}

/** What Start test will do, in a few plain sentences. */
export function readySentence(
  setup: TesterSetup,
  facts: SetupFacts,
  resolve: MessageResolver = m,
): string {
  const tester = currentTester(setup, facts.testers);
  const where = stepSummary("app", setup, facts, resolve);
  const name = tester?.displayName ?? setup.provider;
  const values = { name, where };
  const what =
    setup.runMode === "diff-sweep"
      ? resolve(
          msg("{name} will run {count, plural, one {# check} other {# checks}} on {where}.", {
            ...values,
            count: checkCount(setup),
          }),
        )
      : setup.runMode === "exploratory"
        ? resolve(msg("{name} will look for bugs on {where}.", values))
        : setup.runMode === "regression-suite"
          ? resolve(msg("{name} will run your saved tests on {where}.", values))
          : resolve(msg("{name} will check your goal on {where}.", values));

  const model =
    tester?.needsModel && setup.testerModel
      ? resolve(msg("It uses {model}.", { model: facts.modelName(setup.testerModel) }))
      : "";
  const minutes = Math.round((setup.timeoutMs / 60_000) * 10) / 10;
  const stop = activeLimits(setup, tester).cost
    ? resolve(
        msg("It stops after {minutes, plural, one {# minute} other {# minutes}} or {cost}.", {
          minutes,
          cost: formatMoney(setup.maxCostUsd),
        }),
      )
    : resolve(
        msg("It stops after {minutes, plural, one {# minute} other {# minutes}}.", { minutes }),
      );
  const after =
    setup.handoffMode === "review"
      ? resolve(msg("You decide what gets fixed."))
      : setup.fixModel
        ? resolve(
            msg(
              "{model} fixes the bugs and they're re-tested for you, up to {rounds, plural, one {# round} other {# rounds}}.",
              { model: facts.fixerName(setup.fixModel), rounds: setup.maxLoops },
            ),
          )
        : resolve(
            msg(
              "Bugs are fixed and re-tested for you, up to {rounds, plural, one {# round} other {# rounds}}.",
              { rounds: setup.maxLoops },
            ),
          );
  return [what, model, stop, after].filter(Boolean).join(" ");
}

// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as childProcess from "node:child_process";
import { promisify } from "node:util";

import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
  TextGeneratorError,
  TrimmedNonEmptyString,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  type TextGeneratorConfig,
} from "@t3tools/contracts";
import { lockPromptTokens, restorePromptTokens } from "@t3tools/shared/enhancePromptTokens";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  buildEnhancePromptInstruction,
  classifyDraftShape,
  parseEnhancePromptOutput,
  type EnhancePromptContext,
  type EnhancePromptCreativity,
  type EnhancePromptDraftShape,
  type EnhancePromptRefinement,
  type EnhancePromptSelectionContext,
  type EnhancePromptStyle,
  type EnhancePromptWorkspaceSnapshot,
} from "../enhancePromptBuilder.ts";
import { readOmnitrixServerConfig } from "../omnitrixConfig.ts";
import type * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import type * as TextGenerators from "../textGeneration/TextGenerators.ts";
import type * as UsageReserveGate from "../usage/UsageReserveGate.ts";
import type * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";

const execFileAsync = promisify(childProcess.execFile);

const EnhanceStructuredOutputSchema = Schema.Struct({
  transcription: Schema.String,
  clarifications: Schema.optional(Schema.Array(Schema.String)),
  notes: Schema.optional(Schema.String),
});

export interface EnhancePromptRequestInput {
  readonly prompt: string;
  readonly projectId?: ProjectId | undefined;
  readonly creativity?: EnhancePromptCreativity | undefined;
  readonly style?: EnhancePromptStyle | undefined;
  readonly customInstructions?: string | undefined;
  readonly preferredInstanceId?: ProviderInstanceId | undefined;
  readonly preferredModel?: string | undefined;
  readonly allowFallback?: boolean | undefined;
  readonly refinement?: EnhancePromptRefinement | undefined;
  readonly selection?: EnhancePromptSelectionContext | undefined;
  readonly includeWorkspaceContext?: boolean | undefined;
  readonly includeClarifications?: boolean | undefined;
  readonly context?: Omit<EnhancePromptContext, "workspaceSnapshot"> | undefined;
}

export interface EnhancePromptResponse {
  readonly text: typeof TrimmedNonEmptyString.Type;
  readonly model: string;
  readonly providerLabel?: string | undefined;
  readonly fallbackUsed?: boolean | undefined;
  readonly skippedReasons?: ReadonlyArray<string> | undefined;
  readonly draftShape?: EnhancePromptDraftShape | undefined;
  readonly clarifications?: ReadonlyArray<string> | undefined;
  readonly notes?: string | undefined;
  readonly warnings?: ReadonlyArray<string> | undefined;
}

export interface PromptEnhancerDeps {
  readonly stateDir: string;
  readonly getSettings: Effect.Effect<ServerSettings, TextGeneratorError>;
  readonly getProviders: Effect.Effect<ReadonlyArray<ServerProvider>>;
  readonly getProviderInstance: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]["getInstance"];
  readonly textGenerators: TextGenerators.TextGenerators["Service"];
  readonly usageReserveGate: Context.Service.Shape<typeof UsageReserveGate.UsageReserveGate>;
  readonly resolveProjectWorkspaceRoot?: (
    projectId: ProjectId,
  ) => Effect.Effect<Option.Option<string>>;
  readonly searchWorkspaceEntries?: (input: {
    readonly cwd: string;
    readonly query: string;
    readonly limit: number;
  }) => Effect.Effect<{ readonly entries: ReadonlyArray<{ readonly path: string }> }>;
  readonly fileSystem: FileSystem.FileSystem;
  readonly readGitSnapshot?: (cwd: string) => Promise<{
    readonly branch?: string | undefined;
    readonly dirtyFiles?: ReadonlyArray<string> | undefined;
  }>;
}

type Candidate =
  | {
      readonly kind: "textGenerator";
      readonly instanceId: ProviderInstanceId;
      readonly providerLabel: string;
      readonly modelSlug: string;
      readonly modelName: string;
      readonly isPreferred: boolean;
    }
  | {
      readonly kind: "provider";
      readonly instanceId: ProviderInstanceId;
      readonly provider: ServerProvider;
      readonly providerLabel: string;
      readonly modelSlug: string;
      readonly modelName: string;
      readonly isPreferred: boolean;
    };

const NON_TEXT_GEN_DRIVERS = new Set(["fx", "kiro"]);
const PREFERRED_DRIVER_RANK = new Map<string, number>([
  ["antigravity", 0],
  ["opencode", 1],
  ["claudeAgent", 2],
  ["cursor", 3],
  ["muse", 4],
  ["codex", 5],
  ["openDesign", 20],
]);
const FLASH_PATTERN = /(?:^|[^a-z])(?:flash(?:x|lite|eco)?|argon)(?:[^a-z]|$)/i;
const FAST_PATTERN =
  /(?:^|[^a-z])(?:mini|haiku|fast|nano|lite|argon|flash|8b|7b|4b|3b)(?:[^a-z]|$)/i;
const MAX_AUTO_PROVIDERS = 3;
const WORKSPACE_CACHE_TTL_MS = 5_000;

interface CachedGitSnapshot {
  readonly expiresAt: number;
  readonly branch?: string | undefined;
  readonly dirtyFiles: ReadonlyArray<string>;
}

const gitSnapshotCache = new Map<string, CachedGitSnapshot>();

function generatorDisplayName(id: string, config: TextGeneratorConfig): string {
  if (config.label?.trim()) return config.label.trim();
  try {
    return new URL(config.baseUrl).host || id;
  } catch {
    return id;
  }
}

function providerDisplayName(provider: ServerProvider): string {
  return provider.displayName?.trim() || provider.driver;
}

async function defaultReadGitSnapshot(cwd: string): Promise<{
  readonly branch?: string | undefined;
  readonly dirtyFiles: ReadonlyArray<string>;
}> {
  const now = Date.now();
  const cached = gitSnapshotCache.get(cwd);
  if (cached && cached.expiresAt > now) {
    return { branch: cached.branch, dirtyFiles: cached.dirtyFiles };
  }

  let branch: string | undefined;
  let dirtyFiles: string[] = [];

  try {
    const branchRes = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      timeout: 800,
      maxBuffer: 32 * 1024,
    });
    const rawBranch = branchRes.stdout.trim();
    if (rawBranch && rawBranch !== "HEAD") branch = rawBranch;
  } catch {
    // Not a git checkout or git unavailable
  }

  try {
    const statusRes = await execFileAsync("git", ["status", "--short", "--untracked-files=no"], {
      cwd,
      timeout: 800,
      maxBuffer: 64 * 1024,
    });
    dirtyFiles = statusRes.stdout
      .split("\n")
      .map((line) => line.slice(3).trim())
      .filter((entry) => entry.length > 0)
      .map((entry) => {
        const arrow = entry.indexOf(" -> ");
        return arrow >= 0 ? entry.slice(arrow + 4).trim() : entry;
      })
      .slice(0, 6);
  } catch {
    // Ignore git status failures
  }

  gitSnapshotCache.set(cwd, {
    expiresAt: now + WORKSPACE_CACHE_TTL_MS,
    branch,
    dirtyFiles,
  });
  return { branch, dirtyFiles };
}

function extractFuzzyPathQueries(prompt: string): ReadonlyArray<string> {
  const cleaned = prompt
    .replace(/\[\[[A-Z]+_\d+(?::[^\]]*)?\]\]/g, " ")
    .replace(/```[\s\S]*?```/g, " ");
  const matches = cleaned.match(/[A-Za-z][A-Za-z0-9._/-]{3,48}/g) ?? [];
  const ranked: string[] = [];
  const seen = new Set<string>();
  for (const token of matches) {
    const looksPathLike =
      token.includes("/") ||
      /\.[a-z]{1,6}$/i.test(token) ||
      /[a-z][A-Z]/.test(token) ||
      token.includes("-");
    if (!looksPathLike) continue;
    const normalized = token.replace(/^[@./]+/, "").replace(/[.,:;!?)]+$/, "");
    if (normalized.length < 4 || seen.has(normalized.toLowerCase())) continue;
    seen.add(normalized.toLowerCase());
    ranked.push(normalized);
    if (ranked.length >= 2) break;
  }
  return ranked;
}

const resolveWorkspaceSnapshot = Effect.fn("PromptEnhancer.resolveWorkspaceSnapshot")(function* (
  deps: PromptEnhancerDeps,
  projectId: ProjectId | undefined,
  prompt: string,
) {
  if (!projectId || !deps.resolveProjectWorkspaceRoot) return undefined;
  const cwdOption = yield* deps
    .resolveProjectWorkspaceRoot(projectId)
    .pipe(Effect.orElseSucceed(() => Option.none<string>()));
  if (Option.isNone(cwdOption)) return undefined;
  const cwd = cwdOption.value;

  const gitReader = deps.readGitSnapshot ?? defaultReadGitSnapshot;
  const git = yield* Effect.tryPromise({
    try: () => gitReader(cwd),
    catch: () => new TextGeneratorError({ detail: "git snapshot unavailable" }),
  }).pipe(
    Effect.timeout("1200 millis"),
    Effect.orElseSucceed(() => ({ branch: undefined, dirtyFiles: [] as ReadonlyArray<string> })),
  );

  const matchedFiles: string[] = [];
  if (deps.searchWorkspaceEntries) {
    const queries = extractFuzzyPathQueries(prompt);
    const seen = new Set<string>();
    for (const query of queries) {
      const searchRes = yield* deps.searchWorkspaceEntries({ cwd, query, limit: 3 }).pipe(
        Effect.timeout("450 millis"),
        Effect.orElseSucceed(() => ({ entries: [] as ReadonlyArray<{ readonly path: string }> })),
      );
      for (const entry of searchRes.entries) {
        if (!entry.path || seen.has(entry.path)) continue;
        seen.add(entry.path);
        matchedFiles.push(entry.path);
        if (matchedFiles.length >= 6) break;
      }
      if (matchedFiles.length >= 6) break;
    }
  }

  if (!git.branch && (git.dirtyFiles?.length ?? 0) === 0 && matchedFiles.length === 0) {
    return undefined;
  }

  const snapshot: EnhancePromptWorkspaceSnapshot = {
    ...(git.branch ? { branch: git.branch } : {}),
    ...(git.dirtyFiles && git.dirtyFiles.length > 0 ? { dirtyFiles: git.dirtyFiles } : {}),
    ...(matchedFiles.length > 0 ? { matchedFiles } : {}),
  };
  return snapshot;
});

export const runEnhancePrompt = (
  deps: PromptEnhancerDeps,
  input: EnhancePromptRequestInput,
): Effect.Effect<EnhancePromptResponse, TextGeneratorError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const omnitrix = readOmnitrixServerConfig(deps.stateDir);
      if (!omnitrix.modules.promptEnhancer.enabled) {
        return yield* new TextGeneratorError({
          detail:
            "Prompt Enhancer is disabled in T3 Omnitrix Settings. Enable it under Settings → Omnitrix.",
        });
      }

      const hasContextForEmptyPrompt =
        input.context?.chipOnly === true ||
        (input.context?.composerSnippets?.length ?? 0) > 0 ||
        (input.context?.attachedFiles?.length ?? 0) > 0;
      if (!input.prompt.trim() && !hasContextForEmptyPrompt) {
        return yield* new TextGeneratorError({
          detail: "Type a prompt or attach context before enhancing.",
        });
      }

      const settings = yield* deps.getSettings.pipe(
        Effect.mapError(
          () => new TextGeneratorError({ detail: "Could not read project provider settings." }),
        ),
      );
      const providers = yield* deps.getProviders;
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const allowFallback = input.allowFallback !== false;

      // Apply server-side token locking cleanly if raw chips/mentions/slash/code weren't pre-locked by caller.
      const creativity = input.creativity ?? "medium";
      const serverLocked = lockPromptTokens(input.prompt, {
        lockCodeBlocks: creativity !== "high",
      });
      const effectivePrompt = serverLocked.maskedText;
      const draftShape = classifyDraftShape(effectivePrompt, input.context);

      // Resolve cached deterministic workspace grounding when opted in (default true).
      const workspaceSnapshot =
        input.includeWorkspaceContext === false
          ? undefined
          : yield* resolveWorkspaceSnapshot(deps, input.projectId, effectivePrompt);

      const eligibleProviders = providers
        .filter(
          (provider) =>
            provider.enabled &&
            provider.installed &&
            provider.status !== "error" &&
            provider.auth.status !== "unauthenticated" &&
            isProviderAvailable(provider) &&
            (provider.driver === "openDesign" || isProviderTextGenerationCapable(provider)) &&
            resolveProjectProviderInstanceEnabled(
              settings,
              input.projectId ?? null,
              provider.instanceId,
            ),
        )
        .toSorted((a, b) => {
          const aRank = NON_TEXT_GEN_DRIVERS.has(a.driver)
            ? 100
            : (PREFERRED_DRIVER_RANK.get(a.driver) ?? 50);
          const bRank = NON_TEXT_GEN_DRIVERS.has(b.driver)
            ? 100
            : (PREFERRED_DRIVER_RANK.get(b.driver) ?? 50);
          return aRank - bRank;
        });

      const enabledGenerators = (
        Object.entries(settings.textGenerators ?? {}) as Array<
          [ProviderInstanceId, TextGeneratorConfig]
        >
      ).filter(([, cfg]) => cfg.enabled);

      const skippedReasons: Array<string> = [];
      const seenSkipped = new Set<string>();
      const noteSkip = (reason: string) => {
        if (seenSkipped.has(reason)) return;
        seenSkipped.add(reason);
        skippedReasons.push(reason);
      };

      const preferredGeneratorEntry =
        input.preferredInstanceId !== undefined
          ? (settings.textGenerators ?? {})[input.preferredInstanceId]
          : undefined;
      const preferredProvider =
        input.preferredInstanceId !== undefined
          ? providers.find((provider) => provider.instanceId === input.preferredInstanceId)
          : undefined;

      const describePreferredProblem = (): string | null => {
        if (input.preferredInstanceId === undefined) return null;
        if (preferredGeneratorEntry !== undefined) {
          const label = generatorDisplayName(input.preferredInstanceId, preferredGeneratorEntry);
          if (!preferredGeneratorEntry.enabled) {
            return `${label} is turned off in Settings -> Providers.`;
          }
          return `${label} could not enhance the prompt.`;
        }
        if (preferredProvider === undefined) {
          return "The enhancer provider saved in Settings -> Chat is no longer connected.";
        }
        const name = providerDisplayName(preferredProvider);
        if (!eligibleProviders.some((p) => p.instanceId === preferredProvider.instanceId)) {
          return `${name} is not available right now (disabled, signed out, or turned off for this project).`;
        }
        if (
          input.preferredModel !== undefined &&
          !preferredProvider.models.some((model) => model.slug === input.preferredModel)
        ) {
          return `${name} no longer offers ${input.preferredModel}.`;
        }
        return `${name} could not enhance the prompt.`;
      };
      const preferredProblem = describePreferredProblem();

      const orderedCandidates: Array<Candidate> = [];
      const seenKeys = new Set<string>();

      const pushGeneratorCandidate = (
        id: ProviderInstanceId,
        cfg: TextGeneratorConfig,
        modelSlug: string,
        modelName: string,
        isPreferred: boolean,
      ) => {
        const key = `tg:${id}:${modelSlug}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        orderedCandidates.push({
          kind: "textGenerator",
          instanceId: id,
          providerLabel: generatorDisplayName(id, cfg),
          modelSlug,
          modelName,
          isPreferred,
        });
      };

      const checkAndPushProviderCandidate = Effect.fn("PromptEnhancer.checkProviderCandidate")(
        function* (
          provider: ServerProvider,
          model: ServerProvider["models"][number] | undefined,
          isPreferred: boolean,
        ) {
          if (
            !model ||
            (provider.driver !== "openDesign" && model.supportsTextGeneration === false)
          ) {
            return;
          }
          const key = `prov:${provider.instanceId}:${model.slug}`;
          if (seenKeys.has(key)) return;

          const label = providerDisplayName(provider);
          if (exhaustedUsageWindow(provider, now, model.slug)) {
            noteSkip(`${label} (quota exhausted)`);
            if (isPreferred && !allowFallback) {
              return yield* new TextGeneratorError({
                detail: `${label} (${model.name}) has reached its usage limit. Enable Automatic fallback or choose another provider in Settings -> Chat -> Prompt Enhancer.`,
              });
            }
            return;
          }

          const reserveCheck = yield* deps.usageReserveGate
            .check({ instanceId: provider.instanceId, model: model.slug }, false)
            .pipe(Effect.result);
          if (reserveCheck._tag === "Failure") {
            const detail = reserveCheck.failure.waiting
              ? `${label} (waiting for quota reading)`
              : `${label} (at ${reserveCheck.failure.minimum}% usage reserve)`;
            noteSkip(detail);
            if (isPreferred && !allowFallback) {
              return yield* new TextGeneratorError({
                detail: `${reserveCheck.failure.message} Enable Automatic fallback or choose another enhancer model in Settings -> Chat -> Prompt Enhancer.`,
              });
            }
            return;
          }

          seenKeys.add(key);
          orderedCandidates.push({
            kind: "provider",
            instanceId: provider.instanceId,
            provider,
            providerLabel: label,
            modelSlug: model.slug,
            modelName: model.name,
            isPreferred,
          });
        },
      );

      const pickFastGeneratorModel = Effect.fn("PromptEnhancer.pickFastGeneratorModel")(function* (
        id: ProviderInstanceId,
        cfg: TextGeneratorConfig,
        requestedModel: string | undefined,
      ) {
        if (requestedModel?.trim()) {
          return { slug: requestedModel.trim(), name: requestedModel.trim() };
        }
        const listed = yield* deps.textGenerators
          .listModels({ id })
          .pipe(Effect.timeout("3 seconds"), Effect.result);
        if (listed._tag === "Failure") {
          noteSkip(`${generatorDisplayName(id, cfg)} (model list unavailable)`);
          return null;
        }
        const models = listed.success.models;
        if (models.length === 0) return null;
        const fast =
          models.find((m) => FAST_PATTERN.test(m.id) || FAST_PATTERN.test(m.name)) ?? models[0]!;
        return { slug: fast.id, name: fast.name || fast.id };
      });

      // Tier 0: Exact user-configured TextGenerator or Provider/Model
      if (input.preferredInstanceId && preferredGeneratorEntry?.enabled) {
        const picked = yield* pickFastGeneratorModel(
          input.preferredInstanceId,
          preferredGeneratorEntry,
          input.preferredModel,
        );
        if (picked) {
          pushGeneratorCandidate(
            input.preferredInstanceId,
            preferredGeneratorEntry,
            picked.slug,
            picked.name,
            true,
          );
        }
      } else if (input.preferredInstanceId || input.preferredModel) {
        const matchingProviders = input.preferredInstanceId
          ? eligibleProviders.filter((p) => p.instanceId === input.preferredInstanceId)
          : eligibleProviders;
        for (const provider of matchingProviders) {
          if (input.preferredModel) {
            const exact = provider.models.find(
              (m) =>
                m.slug === input.preferredModel &&
                (provider.driver === "openDesign" || m.supportsTextGeneration !== false),
            );
            if (exact) {
              yield* checkAndPushProviderCandidate(provider, exact, true);
              continue;
            }
          }
          if (input.preferredInstanceId) {
            const fallbackOnProvider =
              provider.models.find(
                (m) =>
                  (FLASH_PATTERN.test(m.slug) || FAST_PATTERN.test(m.slug)) &&
                  (provider.driver === "openDesign" || m.supportsTextGeneration !== false),
              ) ??
              provider.models.find(
                (m) =>
                  m.isDefault &&
                  (provider.driver === "openDesign" || m.supportsTextGeneration !== false),
              ) ??
              provider.models.find(
                (m) => provider.driver === "openDesign" || m.supportsTextGeneration !== false,
              );
            yield* checkAndPushProviderCandidate(provider, fallbackOnProvider, true);
          }
        }
      }

      if (allowFallback || orderedCandidates.length === 0) {
        // Tier 1: Fast direct API Text Generators (OpenAI, OpenRouter, Anthropic, Ollama, custom)
        for (const [id, cfg] of enabledGenerators) {
          const picked = yield* pickFastGeneratorModel(id, cfg, undefined);
          if (picked) {
            pushGeneratorCandidate(id, cfg, picked.slug, picked.name, false);
          }
        }

        // Tier 2: Antigravity Flash / Argon
        for (const provider of eligibleProviders) {
          if (provider.driver !== "antigravity") continue;
          const preferred =
            provider.models.find(
              (m) => FLASH_PATTERN.test(m.slug) && m.supportsTextGeneration !== false,
            ) ??
            provider.models.find((m) => m.isDefault && m.supportsTextGeneration !== false) ??
            provider.models.find((m) => m.supportsTextGeneration !== false);
          yield* checkAndPushProviderCandidate(provider, preferred, false);
        }

        // Tier 3: Fast / default model on OpenCode / Claude / Cursor / Muse / Codex
        for (const provider of eligibleProviders) {
          if (
            provider.driver === "antigravity" ||
            provider.driver === "openDesign" ||
            NON_TEXT_GEN_DRIVERS.has(provider.driver)
          ) {
            continue;
          }
          const fast =
            provider.models.find(
              (m) => FAST_PATTERN.test(m.slug) && m.supportsTextGeneration !== false,
            ) ??
            provider.models.find((m) => m.isDefault && m.supportsTextGeneration !== false) ??
            provider.models.find((m) => m.supportsTextGeneration !== false);
          yield* checkAndPushProviderCandidate(provider, fast, false);
        }

        // Tier 4: Open Design last resort
        for (const provider of eligibleProviders) {
          if (provider.driver !== "openDesign") continue;
          const preferred =
            provider.models.find((m) => m.slug.startsWith("antigravity:")) ??
            provider.models.find((m) => m.slug.startsWith("codex:")) ??
            provider.models.find((m) => FLASH_PATTERN.test(m.slug)) ??
            provider.models.find((m) => m.isDefault) ??
            provider.models[0];
          yield* checkAndPushProviderCandidate(provider, preferred, false);
        }
      }

      // Limit Auto mode to at most MAX_AUTO_PROVIDERS distinct instances to bound worst-case latency.
      const candidatesToTry: Candidate[] = [];
      const usedInstances = new Set<string>();
      const limit = allowFallback ? MAX_AUTO_PROVIDERS : 1;
      for (const candidate of orderedCandidates) {
        if (candidatesToTry.length >= limit) break;
        if (usedInstances.has(candidate.instanceId) && !candidate.isPreferred) continue;
        usedInstances.add(candidate.instanceId);
        candidatesToTry.push(candidate);
      }

      if (candidatesToTry.length === 0) {
        const skipNote = skippedReasons.length > 0 ? ` Skipped: ${skippedReasons.join("; ")}.` : "";
        return yield* new TextGeneratorError({
          detail: `${preferredProblem ?? "No connected provider is available to enhance prompts."}${skipNote} Configure a provider in Settings -> Chat -> Prompt Enhancer.`,
        });
      }

      const enhanceInstruction = buildEnhancePromptInstruction({
        prompt: effectivePrompt,
        creativity,
        style: input.style,
        customInstructions: input.customInstructions,
        refinement: input.refinement,
        selection: input.selection,
        includeClarifications: input.includeClarifications,
        hasLockedTokens:
          serverLocked.tokens.length > 0 ||
          /\[\[(?:CTX|FILE|SKILL|SLASH|CODE|CITE)_\d+/.test(effectivePrompt),
        context:
          input.context || workspaceSnapshot
            ? {
                ...(input.context ?? {}),
                ...(workspaceSnapshot ? { workspaceSnapshot } : {}),
              }
            : undefined,
      });

      let tempCwd: string | null = null;
      const getTempCwd = Effect.fn("PromptEnhancer.getTempCwd")(function* () {
        if (tempCwd !== null) return tempCwd;
        tempCwd = yield* deps.fileSystem
          .makeTempDirectoryScoped({ prefix: "t3-enhance-" })
          .pipe(
            Effect.mapError(
              () => new TextGeneratorError({ detail: "Could not prepare the prompt editor." }),
            ),
          );
        return tempCwd;
      });

      const failureSummaries: Array<string> = [];

      for (const [index, candidate] of candidatesToTry.entries()) {
        const isFirst = index === 0;

        if (candidate.kind === "textGenerator") {
          const runner = yield* deps.textGenerators.runner(candidate.instanceId);
          if (!runner) {
            failureSummaries.push(`${candidate.providerLabel} is no longer configured.`);
            continue;
          }
          const timeoutDuration = candidate.isPreferred || isFirst ? "15 seconds" : "10 seconds";
          const attempt = yield* runner({
            operation: "generateTranscriptionPostProcessing",
            cwd: ".",
            prompt: enhanceInstruction,
            outputSchema: EnhanceStructuredOutputSchema,
            modelSelection: {
              instanceId: candidate.instanceId,
              model: candidate.modelSlug,
            },
          }).pipe(
            Effect.timeout(timeoutDuration),
            Effect.mapError((error) =>
              error._tag === "TimeoutError"
                ? `${candidate.providerLabel} (${candidate.modelName}) timed out after ${timeoutDuration}.`
                : `${candidate.providerLabel} (${candidate.modelName}): ${error.detail}`,
            ),
            Effect.result,
          );
          if (attempt._tag === "Failure") {
            failureSummaries.push(attempt.failure);
            continue;
          }
          const parsed = parseEnhancePromptOutput(attempt.success.transcription, input.prompt);
          const clarifications =
            parsed.clarifications.length > 0
              ? parsed.clarifications
              : (attempt.success.clarifications ?? [])
                  .map((item) => item.replace(/\s+/g, " ").trim().slice(0, 96))
                  .filter(Boolean)
                  .slice(0, 3);
          const notes =
            parsed.notes ??
            (attempt.success.notes?.trim()
              ? attempt.success.notes.trim().slice(0, 180)
              : undefined);
          const restored = restorePromptTokens(parsed.transcription, serverLocked);
          const finalText = restored.text.trim();
          if (!finalText || finalText.length > 32000) {
            failureSummaries.push(`${candidate.modelName} returned an empty draft.`);
            continue;
          }
          return {
            text: TrimmedNonEmptyString.make(finalText),
            model: candidate.modelName,
            providerLabel: candidate.providerLabel,
            fallbackUsed: index > 0 || skippedReasons.length > 0,
            ...(skippedReasons.length > 0 ? { skippedReasons } : {}),
            draftShape,
            ...(clarifications.length > 0 ? { clarifications } : {}),
            ...(notes ? { notes } : {}),
            ...(restored.warnings.length > 0 ? { warnings: restored.warnings } : {}),
          };
        }

        const instance = yield* deps.getProviderInstance(candidate.instanceId);
        if (!instance) continue;
        const cwd = yield* getTempCwd();
        const timeoutDuration = candidate.isPreferred || isFirst ? "20 seconds" : "12 seconds";
        const attempt = yield* instance.textGeneration
          .generateTranscriptionPostProcessing({
            cwd,
            modelSelection: {
              instanceId: instance.instanceId,
              model: candidate.modelSlug,
            },
            prompt: enhanceInstruction,
          })
          .pipe(
            Effect.timeout(timeoutDuration),
            Effect.mapError((error) =>
              error._tag === "TimeoutError"
                ? `${candidate.modelName} timed out after ${timeoutDuration}.`
                : `${candidate.modelName}: ${error.detail}`,
            ),
            Effect.result,
          );
        if (attempt._tag === "Failure") {
          failureSummaries.push(attempt.failure);
          continue;
        }
        const parsed = parseEnhancePromptOutput(attempt.success.transcription, input.prompt);
        const restored = restorePromptTokens(parsed.transcription, serverLocked);
        const finalText = restored.text.trim();
        if (!finalText || finalText.length > 32000) {
          failureSummaries.push(`${candidate.modelName} returned an empty draft.`);
          continue;
        }
        return {
          text: TrimmedNonEmptyString.make(finalText),
          model: candidate.modelName,
          providerLabel: candidate.providerLabel,
          fallbackUsed: index > 0 || skippedReasons.length > 0,
          ...(skippedReasons.length > 0 ? { skippedReasons } : {}),
          draftShape,
          ...(parsed.clarifications.length > 0 ? { clarifications: parsed.clarifications } : {}),
          ...(parsed.notes ? { notes: parsed.notes } : {}),
          ...(restored.warnings.length > 0 ? { warnings: restored.warnings } : {}),
        };
      }

      const skipNote = skippedReasons.length > 0 ? ` Skipped: ${skippedReasons.join("; ")}.` : "";
      const detail =
        failureSummaries.length > 0
          ? `${failureSummaries[0]}${failureSummaries.length > 1 ? ` (tried ${failureSummaries.length} models)` : ""}${skipNote} Change your enhancer model in Settings -> Chat.`
          : `${preferredProblem === null ? "" : `${preferredProblem} `}No provider could enhance the prompt.${skipNote} Configure one in Settings -> Chat.`;
      return yield* new TextGeneratorError({ detail });
    }),
  );

export type WorkspaceEntriesService = WorkspaceEntries.WorkspaceEntries["Service"];

// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGeneratorError,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { UsageReserveBlocked } from "../usage/UsageReserveGate.ts";
import { runEnhancePrompt, type PromptEnhancerDeps } from "./PromptEnhancerService.ts";

let tempStateDir: string;

beforeEach(() => {
  tempStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-enhancer-svc-"));
});

afterEach(() => {
  fs.rmSync(tempStateDir, { recursive: true, force: true });
});

function makeMockProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date().toISOString(),
    supportsTextGeneration: true,
    models: [
      { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5", isDefault: true, isCustom: false, capabilities: null },
    ],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function makeFakeFileSystem(): FileSystem.FileSystem {
  return {
    makeTempDirectoryScoped: () => Effect.succeed(tempStateDir),
  } as unknown as FileSystem.FileSystem;
}

function makeDeps(overrides: Partial<PromptEnhancerDeps> = {}): PromptEnhancerDeps {
  const defaultSettings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
  };
  return {
    stateDir: tempStateDir,
    getSettings: Effect.succeed(defaultSettings),
    getProviders: Effect.succeed([makeMockProvider()]),
    getProviderInstance: () => Effect.undefined,
    textGenerators: {
      runner: () => Effect.undefined,
      listModels: () => Effect.succeed({ models: [] }),
    },
    usageReserveGate: {
      check: () => Effect.void,
      admit: (_, op) => op,
    },
    fileSystem: makeFakeFileSystem(),
    ...overrides,
  };
}

describe("PromptEnhancerService", () => {
  it("prioritizes direct TextGenerators ahead of coding agents in Auto mode and returns structured output", async () => {
    const openRouterId = ProviderInstanceId.make("openrouter");
    let capturedPrompt = "";
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      textGenerators: {
        [openRouterId]: {
          enabled: true,
          kind: "openaiCompatible",
          label: "OpenRouter",
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: "test-key",
        },
      },
    };

    const deps = makeDeps({
      getSettings: Effect.succeed(settings),
      textGenerators: {
        listModels: () =>
          Effect.succeed({
            models: [
              { id: "openai/gpt-4o", name: "GPT-4o" },
              { id: "openai/gpt-4o-mini", name: "GPT-4o Mini" },
            ],
          }),
        runner: (id) =>
          Effect.succeed(
            id === openRouterId
              ? (req) => {
                  capturedPrompt = req.prompt;
                  return Effect.succeed({
                    transcription: "Fix the sidebar layout overlap on narrow screens.",
                    clarifications: ["Desktop only or mobile too?"],
                    notes: "Tightened wording.",
                  } as never);
                }
              : undefined,
          ),
      },
      resolveProjectWorkspaceRoot: () => Effect.succeedSome("/repo"),
      readGitSnapshot: async () => ({
        branch: "feat/sidebar-fix",
        dirtyFiles: ["apps/web/src/components/Sidebar.tsx"],
      }),
      searchWorkspaceEntries: () =>
        Effect.succeed({ entries: [{ path: "apps/web/src/components/Sidebar.tsx" }] }),
    });

    const result = await Effect.runPromise(
      runEnhancePrompt(deps, {
        prompt: "fix Sidebar overlap",
        projectId: ProjectId.make("proj_1"),
        includeClarifications: true,
        includeWorkspaceContext: true,
      }),
    );

    expect(result.text).toBe("Fix the sidebar layout overlap on narrow screens.");
    expect(result.model).toBe("GPT-4o Mini");
    expect(result.providerLabel).toBe("OpenRouter");
    expect(result.clarifications).toEqual(["Desktop only or mobile too?"]);
    expect(result.notes).toBe("Tightened wording.");
    expect(result.draftShape).toBe("short");
    expect(capturedPrompt).toContain("Git branch: feat/sidebar-fix");
    expect(capturedPrompt).toContain("apps/web/src/components/Sidebar.tsx");
  });

  it("skips providers blocked by UsageReserveGate in Auto mode and records skippedReasons", async () => {
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const codexId = ProviderInstanceId.make("codex");
    const claude = makeMockProvider({ instanceId: claudeId, displayName: "Claude" });
    const codex = makeMockProvider({
      instanceId: codexId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      models: [
        { slug: "gpt-5-mini", name: "GPT-5 Mini", isDefault: true, isCustom: false, capabilities: null },
      ],
    });

    const deps = makeDeps({
      getProviders: Effect.succeed([claude, codex]),
      usageReserveGate: {
        check: (model) =>
          model.instanceId === claudeId
            ? Effect.fail(
                new UsageReserveBlocked({ label: "Claude", minimum: 20, waiting: false }),
              )
            : Effect.void,
        admit: (_, op) => op,
      },
      getProviderInstance: (id) =>
        Effect.succeed(
          id === codexId
            ? ({
                instanceId: codexId,
                textGeneration: {
                  generateTranscriptionPostProcessing: () =>
                    Effect.succeed({ transcription: "Enhanced via Codex." }),
                },
              } as never)
            : undefined,
        ),
    });

    const result = await Effect.runPromise(runEnhancePrompt(deps, { prompt: "clean up tests" }));
    expect(result.text).toBe("Enhanced via Codex.");
    expect(result.providerLabel).toBe("Codex");
    expect(result.fallbackUsed).toBe(true);
    expect(result.skippedReasons).toEqual(["Claude (at 20% usage reserve)"]);
  });

  it("fails clearly when a pinned provider is at its Usage Reserve and allowFallback is false", async () => {
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const deps = makeDeps({
      getProviders: Effect.succeed([makeMockProvider({ instanceId: claudeId })]),
      usageReserveGate: {
        check: () =>
          Effect.fail(new UsageReserveBlocked({ label: "Claude", minimum: 25, waiting: false })),
        admit: (_, op) => op,
      },
    });

    const exit = await Effect.runPromise(
      Effect.result(
        runEnhancePrompt(deps, {
          prompt: "refactor auth",
          preferredInstanceId: claudeId,
          allowFallback: false,
        }),
      ),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      expect(exit.failure.detail).toContain("25% reserve");
    }
  });

  it("preserves raw inline t3-context chips transparently when called without pre-locking", async () => {
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const chip = "[terminal: test log](t3-context://v1/terminal/term_7)";
    let sentPrompt = "";
    const deps = makeDeps({
      getProviders: Effect.succeed([makeMockProvider({ instanceId: claudeId })]),
      getProviderInstance: () =>
        Effect.succeed({
          instanceId: claudeId,
          textGeneration: {
            generateTranscriptionPostProcessing: (input: { prompt: string }) => {
              sentPrompt = input.prompt;
              return Effect.succeed({
                transcription: "Investigate the failure shown in [[CTX_1]] and fix it.",
              });
            },
          },
        } as never),
    });

    const result = await Effect.runPromise(
      runEnhancePrompt(deps, { prompt: `fix ${chip}` }),
    );
    expect(sentPrompt).not.toContain("t3-context://");
    expect(result.text).toBe(`Investigate the failure shown in ${chip} and fix it.`);
  });

  it("rejects empty prompts with no attached context", async () => {
    const exit = await Effect.runPromise(
      Effect.result(runEnhancePrompt(makeDeps(), { prompt: "   " })),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      expect(exit.failure).toBeInstanceOf(TextGeneratorError);
      expect(exit.failure.detail).toContain("Type a prompt or attach context");
    }
  });
});

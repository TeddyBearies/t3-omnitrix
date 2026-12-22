import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DraftId } from "./composerDraftStore";
import {
  acceptPromptEnhancement,
  applyPendingConflictEnhancement,
  cancelPromptEnhancement,
  clearPromptEnhancerStoreForTesting,
  getPromptEnhancerEntry,
  registerPromptEnhancerViewer,
  revertPromptEnhancement,
  setPromptEnhancerStoreRuntimeForTesting,
  startPromptEnhancement,
  stepPromptEnhancementHistory,
  type EnhanceRpcResponse,
} from "./promptEnhancerStore";

const ENV_ID = EnvironmentId.make("env-local");

describe("promptEnhancerStore (background persistence, token safety, conflicts, abort)", () => {
  let drafts: Map<string, string>;

  beforeEach(() => {
    drafts = new Map();
    clearPromptEnhancerStoreForTesting();
    setPromptEnhancerStoreRuntimeForTesting({
      readDraft: (target) => drafts.get(String(target)) ?? "",
      writeDraft: (target, prompt) => {
        drafts.set(String(target), prompt);
      },
    });
  });

  afterEach(() => {
    clearPromptEnhancerStoreForTesting();
    setPromptEnhancerStoreRuntimeForTesting(null);
  });

  it("keeps enhancing in the background after leaving the chat and persists the result for that thread", async () => {
    const threadA = DraftId.make("draft-thread-a");
    drafts.set(String(threadA), "fix sidebar");

    let resolveRpc!: (val: EnhanceRpcResponse) => void;
    let signalAborted = false;
    setPromptEnhancerStoreRuntimeForTesting({
      readDraft: (target) => drafts.get(String(target)) ?? "",
      writeDraft: (target, prompt) => {
        drafts.set(String(target), prompt);
      },
      executeRpc: (_env, _input, signal) =>
        new Promise<EnhanceRpcResponse>((resolve) => {
          signal.addEventListener("abort", () => {
            signalAborted = true;
          });
          resolveRpc = resolve;
        }),
    });

    const detachViewer = registerPromptEnhancerViewer(String(threadA), threadA, {
      readPrompt: () => drafts.get(String(threadA)) ?? "",
      applyPrompt: (next) => {
        drafts.set(String(threadA), next);
        return true;
      },
    });

    const onBackgroundComplete = vi.fn();
    const runPromise = startPromptEnhancement({
      environmentId: ENV_ID,
      target: threadA,
      currentPrompt: "fix sidebar",
      context: { threadTitle: "Sidebar polish" },
      onBackgroundComplete,
    });

    expect(getPromptEnhancerEntry(String(threadA))?.status).toBe("running");

    // User switches away to another chat — unmounts composer viewer!
    detachViewer();
    expect(signalAborted).toBe(false);
    expect(getPromptEnhancerEntry(String(threadA))?.status).toBe("running");

    // Server resolves while user is away in another chat
    resolveRpc({
      text: "Fix the sidebar width collapse and preserve scroll position.",
      model: "GPT-4o Mini",
      providerLabel: "OpenRouter",
      clarifications: ["Include mobile breakpoint?"],
    });
    await runPromise;

    // Result persisted directly into thread A's draft store AND review state survives!
    expect(drafts.get(String(threadA))).toBe(
      "Fix the sidebar width collapse and preserve scroll position.",
    );
    const entry = getPromptEnhancerEntry(String(threadA));
    expect(entry?.status).toBe("review");
    expect(entry?.originalPrompt).toBe("fix sidebar");
    expect(entry?.history[entry.historyIndex]?.clarifications).toEqual([
      "Include mobile breakpoint?",
    ]);
    expect(onBackgroundComplete).toHaveBeenCalledTimes(1);
  });

  it("aborts the AbortSignal when the user explicitly clicks Stop", async () => {
    const thread = DraftId.make("draft-abort");
    drafts.set(String(thread), "rewrite this");
    let aborted = false;

    setPromptEnhancerStoreRuntimeForTesting({
      readDraft: (target) => drafts.get(String(target)) ?? "",
      writeDraft: (target, prompt) => {
        drafts.set(String(target), prompt);
      },
      executeRpc: (_env, _input, signal) =>
        new Promise<EnhanceRpcResponse>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });

    const runPromise = startPromptEnhancement({
      environmentId: ENV_ID,
      target: thread,
      currentPrompt: "rewrite this",
    });

    cancelPromptEnhancement(String(thread));
    await runPromise;

    expect(aborted).toBe(true);
    expect(getPromptEnhancerEntry(String(thread))).toBeUndefined();
    expect(drafts.get(String(thread))).toBe("rewrite this");
  });

  it("enters conflict mode instead of dropping or overwriting when user edits mid-flight", async () => {
    const thread = DraftId.make("draft-conflict");
    drafts.set(String(thread), "initial draft");
    let resolveRpc!: (val: EnhanceRpcResponse) => void;

    setPromptEnhancerStoreRuntimeForTesting({
      readDraft: (target) => drafts.get(String(target)) ?? "",
      writeDraft: (target, prompt) => {
        drafts.set(String(target), prompt);
      },
      executeRpc: () =>
        new Promise<EnhanceRpcResponse>((resolve) => {
          resolveRpc = resolve;
        }),
    });

    const runPromise = startPromptEnhancement({
      environmentId: ENV_ID,
      target: thread,
      currentPrompt: "initial draft",
    });

    // User types more text while request is still running
    drafts.set(String(thread), "initial draft with manual edits");
    resolveRpc({ text: "Enhanced initial draft.", model: "Haiku" });
    await runPromise;

    expect(drafts.get(String(thread))).toBe("initial draft with manual edits");
    expect(getPromptEnhancerEntry(String(thread))?.status).toBe("conflict");
    expect(getPromptEnhancerEntry(String(thread))?.pendingConflict?.text).toBe(
      "Enhanced initial draft.",
    );

    applyPendingConflictEnhancement(String(thread));
    expect(drafts.get(String(thread))).toBe("Enhanced initial draft.");
    expect(getPromptEnhancerEntry(String(thread))?.status).toBe("review");
  });

  it("supports selection-scoped enhancement, chained history stepping, and full revert", async () => {
    const thread = DraftId.make("draft-selection");
    const full = "Keep prefix. fix this part. Keep suffix.";
    drafts.set(String(thread), full);

    setPromptEnhancerStoreRuntimeForTesting({
      readDraft: (target) => drafts.get(String(target)) ?? "",
      writeDraft: (target, prompt) => {
        drafts.set(String(target), prompt);
      },
      executeRpc: async (_env, input) => {
        if (input.refinement === "shorter") {
          return { text: "Tighter full prompt.", model: "Flash" };
        }
        expect(input.selection?.surroundingBefore).toContain("Keep prefix.");
        expect(input.selection?.surroundingAfter).toContain("Keep suffix.");
        return { text: "refine this middle section thoroughly", model: "Flash" };
      },
    });

    await startPromptEnhancement({
      environmentId: ENV_ID,
      target: thread,
      currentPrompt: full,
      selection: { start: 13, end: 26 },
    });

    expect(drafts.get(String(thread))).toBe(
      "Keep prefix. refine this middle section thoroughly. Keep suffix.",
    );

    // Chain a one-shot Shorter refinement
    await startPromptEnhancement({
      environmentId: ENV_ID,
      target: thread,
      currentPrompt: drafts.get(String(thread))!,
      override: { refinement: "shorter" },
    });

    expect(drafts.get(String(thread))).toBe("Tighter full prompt.");
    expect(getPromptEnhancerEntry(String(thread))?.history).toHaveLength(3);

    // Step back to v1
    expect(stepPromptEnhancementHistory(String(thread), -1)).toBe(true);
    expect(drafts.get(String(thread))).toBe(
      "Keep prefix. refine this middle section thoroughly. Keep suffix.",
    );

    // Revert restores v0 even after stepping
    expect(revertPromptEnhancement(String(thread))).toBe(true);
    expect(drafts.get(String(thread))).toBe(full);
    expect(getPromptEnhancerEntry(String(thread))).toBeUndefined();

    acceptPromptEnhancement(String(thread));
  });
});

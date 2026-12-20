import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  addCustomBranch,
  addCustomSlashAction,
  applyOmnitrixWheelPreset,
  DEFAULT_OMNITRIX_WHEEL_IDS,
  exportOmnitrixWheelLoadoutJson,
  getOmnitrixWheelActions,
  getOmnitrixWheelActionsForContext,
  importOmnitrixWheelLoadoutJson,
  MAX_WHEEL_SLOTS,
  MIN_WHEEL_SLOTS,
  moveWheelActionId,
  OMNITRIX_BUILT_IN_ACTIONS,
  OMNITRIX_WHEEL_PRESETS,
  readOmnitrixWheelLoadout,
  removeCustomBranch,
  removeCustomSlashAction,
  reorderWheelActiveIds,
  resetOmnitrixWheelLoadout,
  resolveSmartDefaultSlotIndex,
  setContextWheelLoadout,
  toggleWheelActionId,
  type OmnitrixBuiltInActionId,
  type OmnitrixCustomSlashAction,
  type OmnitrixWheelActionId,
  type OmnitrixWheelLoadout,
} from "./omnitrixWheelLoadout";
import {
  assertAllBuiltInHandlersCovered,
  type BuiltInActionHandlerMap,
} from "./useOmnitrixActions";

const STORAGE_KEY = "t3.omnitrixWheelLoadout.v1";

let values: Map<string, string>;
let storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;

beforeEach(() => {
  values = new Map();
  storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
  vi.stubGlobal("window", { localStorage: storage });
  resetOmnitrixWheelLoadout();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function loadoutWith(
  ids: ReadonlyArray<OmnitrixWheelActionId>,
  customSlashActions: ReadonlyArray<OmnitrixCustomSlashAction> = [],
): OmnitrixWheelLoadout {
  return {
    schemaVersion: 2,
    activeIds: ids,
    customSlashActions,
    customBranches: [],
    contextOverrides: {},
  };
}

function removeMany(ids: ReadonlyArray<OmnitrixBuiltInActionId>): OmnitrixWheelLoadout {
  let loadout = readOmnitrixWheelLoadout();
  for (const id of ids) loadout = toggleWheelActionId(id);
  return loadout;
}

describe("default wheel loadout & v1->v2 migration", () => {
  it("starts with the six calm default nested actions in order", () => {
    const loadout = readOmnitrixWheelLoadout();
    expect(loadout.schemaVersion).toBe(2);
    expect(loadout.activeIds).toEqual([...DEFAULT_OMNITRIX_WHEEL_IDS]);
    expect(loadout.activeIds).toHaveLength(6);
    expect(loadout.customSlashActions).toEqual([]);
    expect(loadout.customBranches).toEqual([]);
  });

  it("migrates untouched legacy 8-slot defaults to the calm 6-slot loadout", () => {
    values.set(
      STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 2,
        activeIds: [
          "next-waiting",
          "live-threads",
          "new-thread",
          "slash-hub",
          "model-picker",
          "mode-switch",
          "pull-requests",
          "tools-hub",
        ],
        customSlashActions: [],
        customBranches: [],
        contextOverrides: {},
      }),
    );
    expect(readOmnitrixWheelLoadout().activeIds).toEqual([...DEFAULT_OMNITRIX_WHEEL_IDS]);
  });

  it("migrates v1 stored loadouts cleanly to schemaVersion 2", () => {
    values.set(
      STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        activeIds: ["next-waiting", "quick-chat", "artifacts", "settings"],
        customSlashActions: [
          { id: "custom-slash:ship", label: "Ship", command: "/ship", description: "Ship it" },
        ],
      }),
    );
    const migrated = readOmnitrixWheelLoadout();
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.activeIds).toEqual(["next-waiting", "quick-chat", "artifacts", "settings"]);
    expect(migrated.customSlashActions).toHaveLength(1);
    expect(migrated.customBranches).toEqual([]);
    expect(migrated.contextOverrides).toEqual({});
  });

  it("defines every built-in action once with crisp copy and branch/leaf kind", () => {
    expect(OMNITRIX_BUILT_IN_ACTIONS).toHaveLength(17);
    const ids = OMNITRIX_BUILT_IN_ACTIONS.map((action) => action.id);
    expect(new Set(ids).size).toBe(17);
    for (const action of OMNITRIX_BUILT_IN_ACTIONS) {
      expect(action.label.length).toBeGreaterThan(0);
      expect(action.description.length).toBeGreaterThan(0);
      expect(action.description).not.toContain("—");
      expect(action.label).not.toContain("—");
      expect(["leaf", "branch"]).toContain(action.kind);
    }
  });

  it("verifies handler exhaustiveness helper detects missing ids", () => {
    const complete = Object.fromEntries(
      OMNITRIX_BUILT_IN_ACTIONS.map((a) => [a.id, () => {}]),
    ) as unknown as BuiltInActionHandlerMap;
    expect(assertAllBuiltInHandlersCovered(complete)).toEqual([]);
  });

  it("falls back to defaults when storage is empty or corrupt", () => {
    values.clear();
    expect(readOmnitrixWheelLoadout().activeIds).toEqual([...DEFAULT_OMNITRIX_WHEEL_IDS]);

    values.set(STORAGE_KEY, "{not json");
    expect(readOmnitrixWheelLoadout().activeIds).toEqual([...DEFAULT_OMNITRIX_WHEEL_IDS]);

    values.set(STORAGE_KEY, JSON.stringify({ schemaVersion: 2 }));
    expect(readOmnitrixWheelLoadout().activeIds).toEqual([...DEFAULT_OMNITRIX_WHEEL_IDS]);
  });

  it("filters unknown and duplicate ids and refills to the minimum", () => {
    values.set(
      STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 2,
        activeIds: ["not-an-action", "next-waiting", "next-waiting"],
        customSlashActions: [],
      }),
    );
    expect(readOmnitrixWheelLoadout().activeIds).toHaveLength(MIN_WHEEL_SLOTS);
    expect(readOmnitrixWheelLoadout().activeIds[0]).toBe("next-waiting");
  });

  it("caps an oversized stored loadout at the maximum", () => {
    values.set(
      STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 2,
        activeIds: OMNITRIX_BUILT_IN_ACTIONS.map((action) => action.id),
        customSlashActions: [],
      }),
    );
    expect(readOmnitrixWheelLoadout().activeIds).toHaveLength(MAX_WHEEL_SLOTS);
  });

  it("maps active ids to definitions and drops orphaned ids", () => {
    const actions = getOmnitrixWheelActions(
      loadoutWith(["settings", "custom-slash:gone" as OmnitrixWheelActionId]),
    );
    expect(actions.map((action) => action.id)).toEqual(["settings"]);
  });
});

describe("toggle, move, reorder & presets", () => {
  it("adds and removes slots respecting MIN_WHEEL_SLOTS and MAX_WHEEL_SLOTS", () => {
    const added = toggleWheelActionId("stop-run");
    expect(added.activeIds).toContain("stop-run");

    toggleWheelActionId("next-waiting");
    toggleWheelActionId("mode-switch");
    const atMax = toggleWheelActionId("pull-requests");
    expect(atMax.activeIds).toHaveLength(MAX_WHEEL_SLOTS);

    const blockedMax = toggleWheelActionId("settings");
    expect(blockedMax.activeIds).toHaveLength(MAX_WHEEL_SLOTS);
    expect(blockedMax.activeIds).not.toContain("settings");

    resetOmnitrixWheelLoadout();
    const four = removeMany(["quick-chat", "live-threads"]);
    expect(four.activeIds).toHaveLength(MIN_WHEEL_SLOTS);
    const blockedMin = toggleWheelActionId("tools-hub");
    expect(blockedMin.activeIds).toHaveLength(MIN_WHEEL_SLOTS);
  });

  it("moves and drag-reorders active slots", () => {
    const moved = moveWheelActionId("quick-chat", "down");
    expect(moved.activeIds[1]).toBe("quick-chat");

    const reordered = reorderWheelActiveIds([
      "tools-hub",
      "mode-switch",
      "model-picker",
      "live-threads",
    ]);
    expect(reordered.activeIds).toEqual([
      "tools-hub",
      "mode-switch",
      "model-picker",
      "live-threads",
    ]);
  });

  it("applies starter wheel presets", () => {
    for (const preset of OMNITRIX_WHEEL_PRESETS) {
      const next = applyOmnitrixWheelPreset(preset.id);
      expect(next.activeIds).toEqual([...preset.activeIds]);
    }
  });
});

describe("custom slash actions, custom branches, context loadouts & import/export", () => {
  it("normalizes custom slash actions with optional acceptsArgs and removes cleanly", () => {
    const loadout = addCustomSlashAction({
      label: "Deep review",
      command: "review-all",
      acceptsArgs: true,
    });
    expect(loadout.customSlashActions[0]).toMatchObject({
      id: "custom-slash:review-all",
      label: "Deep review",
      command: "/review-all",
      acceptsArgs: true,
    });
    expect(loadout.activeIds).toContain("custom-slash:review-all");

    const removed = removeCustomSlashAction("custom-slash:review-all");
    expect(removed.customSlashActions).toEqual([]);
    expect(removed.activeIds).not.toContain("custom-slash:review-all");
  });

  it("creates and deletes custom branches", () => {
    const added = addCustomBranch({
      label: "Ship Ops",
      glyphId: "tools",
      childIds: ["pull-requests", "slash-compact", "usage-quotas"],
    });
    expect(added.customBranches).toHaveLength(1);
    expect(added.customBranches[0]?.id).toBe("custom-branch:ship-ops");
    expect(added.activeIds).toContain("custom-branch:ship-ops");

    const defs = getOmnitrixWheelActions(added);
    const branchDef = defs.find((d) => d.id === "custom-branch:ship-ops");
    expect(branchDef?.kind).toBe("branch");

    const removed = removeCustomBranch("custom-branch:ship-ops");
    expect(removed.customBranches).toEqual([]);
    expect(removed.activeIds).not.toContain("custom-branch:ship-ops");
  });

  it("applies per-context overrides and dynamically surfaces approvals/stop-run", () => {
    const withOverride = setContextWheelLoadout("waiting", [
      "approvals",
      "next-waiting",
      "live-threads",
      "quick-chat",
    ]);
    const waitingSlots = getOmnitrixWheelActionsForContext(withOverride, {
      waitingCount: 2,
      activeThreadRunning: false,
      hasPendingApproval: true,
    });
    expect(waitingSlots.map((s) => s.id)).toEqual([
      "approvals",
      "next-waiting",
      "live-threads",
      "quick-chat",
    ]);

    const runningSlots = getOmnitrixWheelActionsForContext(resetOmnitrixWheelLoadout(), {
      waitingCount: 0,
      activeThreadRunning: true,
      hasPendingApproval: false,
    });
    expect(runningSlots[0]?.id).toBe("stop-run");
  });

  it("exports and imports loadout JSON with validation", () => {
    applyOmnitrixWheelPreset("reviewer");
    addCustomSlashAction({ label: "Ship", command: "/ship" });
    const exported = exportOmnitrixWheelLoadoutJson();

    resetOmnitrixWheelLoadout();
    expect(readOmnitrixWheelLoadout().customSlashActions).toEqual([]);

    const imported = importOmnitrixWheelLoadoutJson(exported);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.loadout.customSlashActions).toHaveLength(1);
    }

    const bad = importOmnitrixWheelLoadoutJson("{invalid");
    expect(bad.ok).toBe(false);
  });
});

describe("resolveSmartDefaultSlotIndex", () => {
  it("prioritizes approvals, then next-waiting, then stop-run, then lastSelectedId", () => {
    const slots = getOmnitrixWheelActions(
      loadoutWith(["quick-chat", "approvals", "next-waiting", "stop-run"]),
    );
    expect(
      resolveSmartDefaultSlotIndex(slots, {
        waitingCount: 1,
        activeThreadRunning: true,
        hasPendingApproval: true,
      }),
    ).toBe(1);
    expect(
      resolveSmartDefaultSlotIndex(slots, {
        waitingCount: 1,
        activeThreadRunning: true,
        hasPendingApproval: false,
      }),
    ).toBe(2);
    expect(
      resolveSmartDefaultSlotIndex(slots, {
        waitingCount: 0,
        activeThreadRunning: true,
        hasPendingApproval: false,
      }),
    ).toBe(3);
    expect(
      resolveSmartDefaultSlotIndex(slots, {
        waitingCount: 0,
        activeThreadRunning: false,
        lastSelectedId: "quick-chat",
      }),
    ).toBe(0);
  });
});

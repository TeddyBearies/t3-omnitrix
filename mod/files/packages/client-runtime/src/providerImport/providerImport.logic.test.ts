import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderImportProjectCandidate,
  type ProviderImportScanResult,
  type ProviderImportSourceSummary,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderImportStartPayload,
  canRunLocalRemediation,
  computeSelectionTotals,
  computeSmartDefaultProjectSelection,
  filterProjectsByActiveSources,
  selectMostRecentPaths,
  hasDetectedMigrationData,
  hasUnifiedProviderImportCapability,
  partitionImportSources,
  resolveWelcomeSetupPath,
} from "./providerImport.logic.ts";

const claudeId = ProviderInstanceId.make("claudeAgent");
const codexId = ProviderInstanceId.make("codex");
const openCodeId = ProviderInstanceId.make("opencode");
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const codexDriver = ProviderDriverKind.make("codex");
const openCodeDriver = ProviderDriverKind.make("opencode");

const NOW = Date.parse("2026-09-15T12:00:00.000Z");

function makeSource(
  overrides: Partial<ProviderImportSourceSummary> & {
    readonly instanceId: ProviderInstanceId;
    readonly driver: ProviderDriverKind;
  },
): ProviderImportSourceSummary {
  return {
    displayName: String(overrides.driver),
    enabled: true,
    status: "ready",
    capabilities: {
      passiveDiscovery: true,
      liveSessionListing: false,
      chatResumability: "native",
      discoversSkillsInventory: true,
      suggestsModelPreferences: false,
    },
    projectCount: 1,
    chatCount: 5,
    newChatCount: 5,
    inventoryCount: 0,
    inventory: [],
    modelSuggestionCount: 0,
    lastImportedAt: null,
    ...overrides,
  };
}

function makeProject(
  overrides: Partial<ProviderImportProjectCandidate> & { readonly path: string },
): ProviderImportProjectCandidate {
  return {
    title: overrides.path.split("/").at(-1) ?? "project",
    sources: [
      {
        instanceId: claudeId,
        driver: claudeDriver,
        chatCount: 4,
        newChatCount: 4,
        resumability: "native",
      },
    ],
    threadCount: 4,
    newThreadCount: 4,
    lastActiveAt: "2026-09-10T10:00:00.000Z",
    alreadyImported: false,
    git: { remoteKey: "github.com/org/repo", repository: "org/repo" },
    ...overrides,
  };
}

describe("providerImport.logic", () => {
  it("gates unified flow on server capability and local remediation on desktop+primary", () => {
    expect(hasUnifiedProviderImportCapability(undefined)).toBe(false);
    expect(hasUnifiedProviderImportCapability({ environment: { capabilities: {} } } as never)).toBe(
      false,
    );
    expect(
      hasUnifiedProviderImportCapability({
        environment: { capabilities: { providerImport: true } },
      } as never),
    ).toBe(true);
    expect(canRunLocalRemediation({ isDesktopApp: true, isPrimaryLocalEnvironment: true })).toBe(
      true,
    );
    expect(canRunLocalRemediation({ isDesktopApp: true, isPrimaryLocalEnvironment: false })).toBe(
      false,
    );
    expect(canRunLocalRemediation({ isDesktopApp: false, isPrimaryLocalEnvironment: true })).toBe(
      false,
    );
  });

  it("auto-skips the onboarding fork on clean machines and defaults to migrate when history is detected", () => {
    const emptyScan: ProviderImportScanResult = {
      sources: [],
      projects: [],
      modelSuggestions: [],
      scannedAt: "2026-09-15T12:00:00.000Z",
      truncated: false,
    };
    expect(hasDetectedMigrationData(emptyScan)).toBe(false);
    expect(resolveWelcomeSetupPath({ scan: emptyScan, userChoice: null })).toEqual({
      showFork: false,
      activePath: "fresh",
    });

    const disabledOnlyScan: ProviderImportScanResult = {
      sources: [
        makeSource({
          instanceId: codexId,
          driver: codexDriver,
          enabled: false,
          status: "disabled_detected",
          chatCount: 3,
        }),
      ],
      projects: [],
      modelSuggestions: [],
      scannedAt: "2026-09-15T12:00:00.000Z",
      truncated: false,
    };
    expect(hasDetectedMigrationData(disabledOnlyScan)).toBe(true);
    expect(resolveWelcomeSetupPath({ scan: disabledOnlyScan, userChoice: null })).toEqual({
      showFork: true,
      activePath: "migrate",
    });
    expect(resolveWelcomeSetupPath({ scan: disabledOnlyScan, userChoice: "fresh" })).toEqual({
      showFork: true,
      activePath: "fresh",
    });
  });

  it("preserves the >=3 conversations / 30d git repo default and flags low-yield scans", () => {
    const recentBig = makeProject({ path: "/work/recent-big", threadCount: 4 });
    const recentSmall = makeProject({
      path: "/work/recent-small",
      sources: [
        {
          instanceId: claudeId,
          driver: claudeDriver,
          chatCount: 2,
          newChatCount: 2,
          resumability: "native",
        },
      ],
      threadCount: 2,
      newThreadCount: 2,
    });
    const oldBig = makeProject({
      path: "/work/old-big",
      lastActiveAt: "2026-05-01T10:00:00.000Z",
    });
    const nonGit = makeProject({ path: "/work/scratch", git: null });

    const allRows = filterProjectsByActiveSources([recentBig, recentSmall, oldBig, nonGit], null);
    expect(computeSmartDefaultProjectSelection(allRows, NOW)).toEqual({
      selectedPaths: ["/work/recent-big"],
      isLowYield: false,
    });

    const lowYieldRows = filterProjectsByActiveSources([recentSmall, oldBig, nonGit], null);
    expect(computeSmartDefaultProjectSelection(lowYieldRows, NOW)).toEqual({
      selectedPaths: [],
      isLowYield: true,
    });
  });

  it("pre-selects a project that already exists only when it has new chats, and never a mirror folder", () => {
    const hasNew = makeProject({
      path: "/work/has-new",
      alreadyImported: true,
      projectId: "p1" as never,
    });
    const upToDate = makeProject({
      path: "/work/up-to-date",
      alreadyImported: true,
      projectId: "p2" as never,
      sources: [
        {
          instanceId: claudeId,
          driver: claudeDriver,
          chatCount: 4,
          newChatCount: 0,
          resumability: "native",
        },
      ],
      newThreadCount: 0,
    });
    const mirror = makeProject({ path: "/home/.codex/.chatgpt-projects/g-p-1", mirror: true });
    const rows = filterProjectsByActiveSources([hasNew, upToDate, mirror], null);
    expect(computeSmartDefaultProjectSelection(rows, NOW).selectedPaths).toEqual(["/work/has-new"]);
  });

  it("offers the most recent folders that still have chats to bring in", () => {
    const newest = makeProject({ path: "/work/newest", lastActiveAt: "2026-09-14T10:00:00.000Z" });
    const middle = makeProject({ path: "/work/middle", lastActiveAt: "2026-08-01T10:00:00.000Z" });
    const oldest = makeProject({ path: "/work/oldest", lastActiveAt: "2026-01-01T10:00:00.000Z" });
    const mirror = makeProject({
      path: "/home/.codex/.chatgpt-projects/g-p-1",
      mirror: true,
      lastActiveAt: "2026-09-15T10:00:00.000Z",
    });
    const nothingNew = makeProject({
      path: "/work/nothing-new",
      lastActiveAt: "2026-09-15T09:00:00.000Z",
      sources: [
        {
          instanceId: claudeId,
          driver: claudeDriver,
          chatCount: 4,
          newChatCount: 0,
          resumability: "native",
        },
      ],
    });
    const rows = filterProjectsByActiveSources([oldest, mirror, middle, nothingNew, newest], null);
    expect(selectMostRecentPaths(rows, 2)).toEqual(["/work/newest", "/work/middle"]);
    expect(selectMostRecentPaths(rows)).toEqual(["/work/newest", "/work/middle", "/work/oldest"]);
  });

  it("counts archived projects that importing will restore", () => {
    const archived = makeProject({ path: "/work/old", alreadyImported: true, archived: true });
    const live = makeProject({ path: "/work/live", alreadyImported: true });
    const rows = filterProjectsByActiveSources([archived, live], null);
    expect(
      computeSelectionTotals(rows, new Set(["/work/old", "/work/live"])).archivedProjectCount,
    ).toBe(1);
    expect(computeSelectionTotals(rows, new Set(["/work/live"])).archivedProjectCount).toBe(0);
  });

  it("partitions sources cleanly into ready, disabled-detected, blocked, probe, and shared-home duplicates", () => {
    const partitioned = partitionImportSources([
      makeSource({ instanceId: claudeId, driver: claudeDriver, status: "ready" }),
      makeSource({
        instanceId: ProviderInstanceId.make("claudeAgent_work"),
        driver: claudeDriver,
        sharedHomeWithInstanceId: claudeId,
      }),
      makeSource({
        instanceId: codexId,
        driver: codexDriver,
        enabled: false,
        status: "disabled_detected",
      }),
      makeSource({
        instanceId: openCodeId,
        driver: openCodeDriver,
        status: "blocked_app_running",
        remediation: { kind: "quit_app", appName: "OpenCode" },
      }),
    ]);
    expect(partitioned.enabledReady).toHaveLength(1);
    expect(partitioned.sharedHomeDuplicates).toHaveLength(1);
    expect(partitioned.disabledDetected).toHaveLength(1);
    expect(partitioned.blocked).toHaveLength(1);
  });

  it("computes mixed resumability totals and builds start payload accurately", () => {
    const project = makeProject({
      path: "/work/app",
      sources: [
        {
          instanceId: claudeId,
          driver: claudeDriver,
          chatCount: 3,
          newChatCount: 2,
          resumability: "native",
        },
        {
          instanceId: openCodeId,
          driver: openCodeDriver,
          chatCount: 2,
          newChatCount: 2,
          resumability: "portable_handoff",
        },
      ],
    });
    const rows = filterProjectsByActiveSources([project], null);
    expect(rows[0]?.resumability).toBe("mixed");

    const selected = new Set(["/work/app"]);
    expect(computeSelectionTotals(rows, selected)).toEqual({
      projectCount: 1,
      newProjectCount: 1,
      archivedProjectCount: 0,
      chatCount: 5,
      newChatCount: 4,
      hasNativeResume: true,
      hasPortableHandoff: true,
    });

    const payload = buildProviderImportStartPayload({
      rows,
      selectedPaths: selected,
      activeInstanceIds: [claudeId, openCodeId],
      windowDays: 30,
      applyModelSuggestionIds: ["fav:1"],
    });
    expect(payload).toEqual({
      projects: [
        {
          path: "/work/app",
          title: "app",
          instanceIds: [claudeId, openCodeId],
        },
      ],
      instanceIds: [claudeId, openCodeId],
      windowDays: 30,
      applyModelSuggestionIds: ["fav:1"],
    });
  });
});

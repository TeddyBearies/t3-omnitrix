import {
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderImportJobId,
  ProviderInstanceId,
  type ProviderImportJobSnapshot,
  type ProviderImportScanResult,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const mocks = vi.hoisted(() => ({
  scanAtom: null as unknown,
  jobsAtom: null as unknown,
  start: vi.fn(),
  cancel: vi.fn(),
  undo: vi.fn(),
  listProjectChats: vi.fn(),
  persistInstance: vi.fn(),
  openProject: vi.fn(),
}));

vi.mock(import("../../state/providerImport"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    providerImportEnvironment: {
      ...actual.providerImportEnvironment,
      scan: (() => mocks.scanAtom) as never,
      start: "start" as never,
      cancel: "cancel" as never,
      undo: "undo" as never,
      listProjectChats: "listProjectChats" as never,
    },
    useEnvironmentProviderImportJobs: () => {
      return mocks.jobsAtom as ReadonlyArray<ProviderImportJobSnapshot>;
    },
  };
});

vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((tag: string) => {
    if (tag === "start") return mocks.start;
    if (tag === "cancel") return mocks.cancel;
    if (tag === "undo") return mocks.undo;
    if (tag === "listProjectChats") return mocks.listProjectChats;
    return vi.fn();
  }) as never,
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() =>
        Atom.make({ environment: { capabilities: { providerImport: true } } })) as never,
    },
  };
});

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("env-1"),
}));

vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: ((
    _environmentId: EnvironmentId,
    select?: (settings: typeof DEFAULT_UNIFIED_SETTINGS) => unknown,
  ) => (select ? select(DEFAULT_UNIFIED_SETTINGS) : DEFAULT_UNIFIED_SETTINGS)) as never,
  usePersistEnvironmentProviderInstanceMutation: () => mocks.persistInstance,
}));

vi.mock(import("../../hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: () => mocks.openProject,
}));

import { ProviderImportSection } from "../settings/ProviderImportSection";
import { SettingsPageContainer } from "../settings/settingsLayout";
import { ProviderImportDialogHost } from "./ProviderImportDialog";
import { ProviderImportFlow } from "./ProviderImportFlow";

const envId = EnvironmentId.make("env-1");
const claudeId = ProviderInstanceId.make("claudeAgent");
const codexId = ProviderInstanceId.make("codex");

const FIXED_NOW_ISO = "2026-12-10T12:00:00.000Z";

function makeScanResult(overrides?: Partial<ProviderImportScanResult>): ProviderImportScanResult {
  const nowIso = FIXED_NOW_ISO;
  return {
    sources: [
      {
        instanceId: claudeId,
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude Code",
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
        chatCount: 4,
        newChatCount: 4,
        inventoryCount: 1,
        inventory: [{ name: "refactor-helper", scope: "user", kind: "skill" }],
        modelSuggestionCount: 0,
        lastImportedAt: null,
      },
      {
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex",
        enabled: false,
        status: "disabled_detected",
        capabilities: {
          passiveDiscovery: true,
          liveSessionListing: false,
          chatResumability: "native",
          discoversSkillsInventory: true,
          suggestsModelPreferences: false,
        },
        projectCount: 1,
        chatCount: 2,
        newChatCount: 2,
        inventoryCount: 0,
        inventory: [],
        modelSuggestionCount: 0,
        lastImportedAt: null,
        remediation: { kind: "enable_provider" },
      },
    ],
    projects: [
      {
        path: "/work/my-app",
        title: "my-app",
        sources: [
          {
            instanceId: claudeId,
            driver: ProviderDriverKind.make("claudeAgent"),
            chatCount: 4,
            newChatCount: 4,
            resumability: "native",
          },
        ],
        threadCount: 4,
        newThreadCount: 4,
        lastActiveAt: nowIso,
        alreadyImported: false,
        git: { remoteKey: "github.com/org/my-app", repository: "org/my-app" },
      },
    ],
    modelSuggestions: [
      {
        id: "fav:claude:sonnet",
        instanceId: claudeId,
        driver: ProviderDriverKind.make("claudeAgent"),
        kind: "favorite_model",
        modelSlug: "claude-sonnet-4-5",
        modelName: "Claude Sonnet 4.5",
        alreadyApplied: false,
      },
    ],
    scannedAt: nowIso,
    truncated: false,
    ...overrides,
  };
}

it("renders detected sources, explicit Turn on for disabled harnesses, Customize drawer with lazy chat drill-down, and Undo receipt", async () => {
  const scanResult = makeScanResult();
  mocks.scanAtom = Atom.make(AsyncResult.success(scanResult));
  mocks.jobsAtom = [];
  mocks.persistInstance.mockResolvedValue({ _tag: "Success", value: undefined });
  mocks.listProjectChats.mockResolvedValue({
    _tag: "Success",
    value: {
      chats: [
        {
          sessionId: "11111111-1111-4111-8111-111111111111",
          instanceId: claudeId,
          driver: ProviderDriverKind.make("claudeAgent"),
          title: "Fix authentication flow",
          updatedAt: new Date().toISOString(),
          resumability: "native",
          alreadyImported: false,
          worktreeBranch: null,
        },
      ],
      nextCursor: null,
    },
  });
  const jobId = ProviderImportJobId.make("import-job:test-1");
  mocks.start.mockResolvedValue({ _tag: "Success", value: { jobId } });
  mocks.undo.mockResolvedValue({
    _tag: "Success",
    value: { removedThreads: 4, keptActiveThreads: 0, removedProjects: 1, revertedStateCount: 0 },
  });

  await using screen = await render(
    <ProviderImportFlow environmentId={envId} surface="settings" />,
  );

  await expect.element(screen.getByText(/Ready to import 1 project/)).toBeVisible();
  await expect.element(screen.getByText("Native resume")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).toBeVisible();

  // Expand Customize… and lazy-load per-project chats
  await screen.getByRole("button", { name: "Customize…" }).click();
  await expect.element(screen.getByText("my-app")).toBeVisible();
  await expect.element(screen.getByText("Claude Sonnet 4.5")).toBeVisible();

  await screen.getByRole("button", { name: "Show chats in my-app" }).click();
  await expect.element(screen.getByText("Fix authentication flow")).toBeVisible();

  // Start import and verify completion receipt + Undo action
  mocks.jobsAtom = [
    {
      jobId,
      phase: "done",
      instanceIds: [claudeId],
      drivers: [ProviderDriverKind.make("claudeAgent")],
      totalProjects: 1,
      completedProjects: 1,
      importedProjectsCount: 1,
      importedChatsCount: 4,
      skippedAlreadyImportedCount: 0,
      failedChatsCount: 0,
      appliedStateCount: 0,
      percent: 100,
      currentProjectTitle: null,
      detail: null,
      error: null,
      landingProjectId: ProjectId.make("proj-1"),
      hasMoreOlderChats: true,
      canUndo: true,
      failures: [],
      startedAt: FIXED_NOW_ISO,
      endedAt: FIXED_NOW_ISO,
      sequence: 2,
    },
  ];
  await screen.getByRole("button", { name: "Import selected" }).click();

  await expect.element(screen.getByText("Import complete")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Undo import" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Import older chats" })).toBeVisible();

  await screen.getByRole("button", { name: "Undo import" }).click();
  expect(mocks.undo).toHaveBeenCalledWith({ environmentId: envId, input: { jobId } });
});

it("offers Choose projects and Select all when nothing is auto-selected", async () => {
  const lowYieldScan = makeScanResult({
    projects: [
      {
        path: "/work/small-repo",
        title: "small-repo",
        sources: [
          {
            instanceId: claudeId,
            driver: ProviderDriverKind.make("claudeAgent"),
            chatCount: 1,
            newChatCount: 1,
            resumability: "native",
          },
        ],
        threadCount: 1,
        newThreadCount: 1,
        lastActiveAt: FIXED_NOW_ISO,
        alreadyImported: false,
        git: { remoteKey: "github.com/org/small-repo", repository: "org/small-repo" },
      },
    ],
  });
  mocks.scanAtom = Atom.make(AsyncResult.success(lowYieldScan));
  mocks.jobsAtom = [];

  await using screen = await render(
    <ProviderImportFlow environmentId={envId} surface="onboarding" />,
  );

  await expect.element(screen.getByText("Found 1 project")).toBeVisible();
  await expect.element(screen.getByText(/None are selected yet/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Choose projects" })).toBeVisible();
  await screen.getByRole("button", { name: "Select all" }).click();
  await expect.element(screen.getByText(/Ready to import 1 project/)).toBeVisible();
});

it("starts from an empty selection when the user chooses projects themselves", async () => {
  const lowYieldScan = makeScanResult({
    projects: [
      {
        path: "/work/small-repo",
        title: "small-repo",
        sources: [
          {
            instanceId: claudeId,
            driver: ProviderDriverKind.make("claudeAgent"),
            chatCount: 1,
            newChatCount: 1,
            resumability: "native",
          },
        ],
        threadCount: 1,
        newThreadCount: 1,
        lastActiveAt: FIXED_NOW_ISO,
        alreadyImported: false,
        git: { remoteKey: "github.com/org/small-repo", repository: "org/small-repo" },
      },
    ],
  });
  mocks.scanAtom = Atom.make(AsyncResult.success(lowYieldScan));
  mocks.jobsAtom = [];

  await using screen = await render(
    <ProviderImportFlow environmentId={envId} surface="onboarding" />,
  );

  await screen.getByRole("button", { name: "Choose projects" }).click();
  await expect.element(screen.getByText("No projects selected for import")).toBeVisible();
  await expect.element(screen.getByRole("checkbox", { name: "Select small-repo" })).toBeVisible();
});

it("keeps agents with nothing to import out of the way", async () => {
  const base = makeScanResult();
  const [claude, codexOff] = base.sources;
  if (!claude || !codexOff) throw new Error("fixture needs two sources");
  const scan = makeScanResult({
    sources: [
      claude,
      // Enabled with skills only: counts as ready but has no chats, so it is not a filter.
      {
        ...claude,
        instanceId: ProviderInstanceId.make("antigravity"),
        driver: ProviderDriverKind.make("antigravity"),
        displayName: "Antigravity",
        projectCount: 0,
        chatCount: 0,
        newChatCount: 0,
        inventoryCount: 1,
      },
      // Turned off with a skills folder but no chats (the common real case): skills are read-only,
      // so there is nothing to import and no Turn on button.
      {
        ...codexOff,
        instanceId: ProviderInstanceId.make("pi"),
        driver: ProviderDriverKind.make("pi"),
        displayName: "Pi",
        projectCount: 0,
        chatCount: 0,
        newChatCount: 0,
        inventoryCount: 1,
        inventory: [{ name: "my-skill", scope: "user", kind: "skill" }],
      },
    ],
  });
  mocks.scanAtom = Atom.make(AsyncResult.success(scan));
  mocks.jobsAtom = [];

  await using screen = await render(
    <ProviderImportFlow environmentId={envId} surface="settings" />,
  );

  await expect
    .element(screen.getByText("Also detected, with nothing to import yet: Pi"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /Antigravity/ })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /Claude Code/ })).toBeVisible();
});

it.each([
  ["360px", false],
  ["760px", true],
] as const)(
  "lays out the Settings import cards and opens the provider walkthrough at %s",
  async (width, sideBySide) => {
    mocks.scanAtom = Atom.make(AsyncResult.success(makeScanResult()));
    mocks.jobsAtom = [];

    await using screen = await render(
      <div style={{ width }}>
        <SettingsPageContainer className="@container/providers">
          <ProviderImportSection environmentId={envId} />
        </SettingsPageContainer>
        <ProviderImportDialogHost />
      </div>,
    );
    const claude = screen.getByRole("listitem").filter({ hasText: "Claude Code" });
    const codex = screen.getByRole("listitem").filter({ hasText: "Codex" });
    await expect.element(claude).toBeVisible();
    await expect.element(codex.getByRole("button", { name: "Turn on" })).toBeVisible();
    expect(
      claude.element().getBoundingClientRect().top === codex.element().getBoundingClientRect().top,
    ).toBe(sideBySide);

    await claude.getByRole("button", { name: "Import…" }).click();
    const dialog = page.getByRole("dialog", { name: "Import from Claude Code" });
    await expect.element(dialog.getByText(/Ready to import 1 project/)).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(claude.getByRole("button", { name: "Import…" })).toBeVisible();
  },
);

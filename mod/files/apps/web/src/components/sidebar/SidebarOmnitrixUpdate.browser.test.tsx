import type { ServerCustomUpdateResult } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { omnitrixUpdateStateAtom, resetOmnitrixUpdateState } from "../../state/omnitrixUpdate";
import { SidebarOmnitrixUpdateControl } from "./SidebarOmnitrixUpdate";

const mocks = vi.hoisted(() => ({
  run: vi.fn(async (_action: string) => null as unknown),
  watch: vi.fn(async (_since?: number) => {}),
  checkProviders: vi.fn(async () => {}),
  hasUpdates: false,
}));

vi.mock("../../state/omnitrixUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/omnitrixUpdate")>()),
  runOmnitrixUpdateAction: (action: string) => mocks.run(action),
}));
vi.mock("./omnitrixUpdateLifecycle", () => ({
  watchOmnitrixUpdate: (since?: number) => mocks.watch(since),
}));
vi.mock("../ProviderUpdatesAction", () => ({
  useCheckProviderUpdates: () => mocks.checkProviders,
}));
vi.mock("./useUpdateEverything", () => ({
  useUpdateEverything: () => ({
    hasUpdates: mocks.hasUpdates,
    summary: "Update everything",
    version: null,
    providerCount: 0,
    rows: [],
    restarts: [],
    run: vi.fn(),
  }),
}));

function snapshot(patch: Partial<ServerCustomUpdateResult> = {}): ServerCustomUpdateResult {
  return {
    officialInstalled: "0.1.11",
    officialLatest: "0.1.11",
    omnitrixInstalledTag: "v0.3.1",
    omnitrixInstalledBase: "0.1.11",
    omnitrixLatestTag: "v0.3.1",
    omnitrixBuiltFor: "0.1.11",
    releaseRepo: "TeddyBearies/t3-omnitrix",
    officialRunning: false,
    isolatedIdentity: true,
    updateRunning: false,
    started: false,
    lastUpdate: null,
    summary: "",
    hasUpdate: false,
    localBuild: false,
    officialAheadHold: false,
    officialUpdateAvailable: false,
    ...patch,
  };
}

const AVAILABLE = {
  hasUpdate: true,
  omnitrixLatestTag: "v0.3.2",
  omnitrixBuiltFor: "0.1.17",
  omnitrixReleaseNotes: "Smarter updates.\n\n- Adds a restore button\n- Quieter checks",
} satisfies Partial<ServerCustomUpdateResult>;

function publish(next: ServerCustomUpdateResult | null, patch: { busy?: "check" } = {}) {
  return act(() => {
    appAtomRegistry.set(omnitrixUpdateStateAtom, {
      snapshot: next,
      busy: patch.busy ?? null,
      error: null,
      checkedAt: null,
      watching: false,
    });
  });
}

const renderControl = () =>
  render(
    <AppAtomRegistryProvider>
      <SidebarOmnitrixUpdateControl />
    </AppAtomRegistryProvider>,
  );

function reset() {
  resetOmnitrixUpdateState();
  mocks.run.mockReset();
  mocks.run.mockResolvedValue(null);
  mocks.watch.mockClear();
  mocks.checkProviders.mockClear();
  mocks.hasUpdates = false;
}

describe("SidebarOmnitrixUpdateControl", () => {
  it("offers a newer Omnitrix release and updates only Omnitrix by default", async () => {
    reset();
    await publish(snapshot(AVAILABLE));
    mocks.run.mockResolvedValue(snapshot({ started: true }));
    await using screen = await renderControl();

    await userEvent.click(screen.getByRole("button", { name: "Omnitrix v0.3.2 is ready" }));
    const dialog = page.getByRole("alertdialog", { name: "Update Omnitrix to v0.3.2?" });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText("Adds a restore button")).toBeVisible();
    // Official T3 Code is current here, so there is nothing to opt into.
    await expect.element(dialog.getByText(/Also update official T3 Code/)).not.toBeInTheDocument();

    await userEvent.click(dialog.getByRole("button", { name: "Update and restart" }));
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledWith("update-omnitrix"));
    await vi.waitFor(() => expect(mocks.watch).toHaveBeenCalledTimes(1));
  });

  it("updates official T3 Code too only when asked", async () => {
    reset();
    await publish(
      snapshot({ ...AVAILABLE, officialUpdateAvailable: true, officialLatest: "0.1.17" }),
    );
    mocks.run.mockResolvedValue(snapshot({ started: true }));
    await using screen = await renderControl();

    await userEvent.click(screen.getByRole("button", { name: "Omnitrix v0.3.2 is ready" }));
    const dialog = page.getByRole("alertdialog", { name: "Update Omnitrix to v0.3.2?" });
    const official = dialog.getByRole("checkbox");
    await expect.element(official).not.toBeChecked();
    await userEvent.click(official);
    await expect.element(official).toBeChecked();
    await userEvent.click(dialog.getByRole("button", { name: "Update and restart" }));
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledWith("update"));
  });

  it("keeps official T3 Code out of the update when it would be held back anyway", async () => {
    reset();
    await publish(
      snapshot({
        ...AVAILABLE,
        officialUpdateAvailable: true,
        officialLatest: "0.1.17",
        isolatedIdentity: false,
        omnitrixBuiltFor: "0.1.11",
      }),
    );
    await using screen = await renderControl();

    await userEvent.click(screen.getByRole("button", { name: "Omnitrix v0.3.2 is ready" }));
    const dialog = page.getByRole("alertdialog", { name: "Update Omnitrix to v0.3.2?" });
    await expect.element(dialog.getByRole("checkbox")).toBeDisabled();
    await expect.element(dialog.getByText(/Held back: this install shares data/)).toBeVisible();
  });

  it("starts with no countdown and says why when the update cannot start", async () => {
    reset();
    await publish(snapshot(AVAILABLE));
    mocks.run.mockResolvedValue(
      snapshot({ started: false, summary: "An update is already running." }),
    );
    await using screen = await renderControl();

    await userEvent.click(screen.getByRole("button", { name: "Omnitrix v0.3.2 is ready" }));
    await userEvent.click(
      page
        .getByRole("alertdialog", { name: "Update Omnitrix to v0.3.2?" })
        .getByRole("button", { name: "Update and restart" }),
    );
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled());
    expect(mocks.watch).not.toHaveBeenCalled();
  });

  it("checks Omnitrix and the providers when nothing is waiting", async () => {
    reset();
    await publish(snapshot());
    await using screen = await renderControl();

    await userEvent.click(screen.getByRole("button", { name: /Omnitrix v0.3.1/ }));
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledWith("check"));
    expect(mocks.checkProviders).toHaveBeenCalledTimes(1);
  });

  it("does not claim a local build is behind a release", async () => {
    reset();
    await publish(
      snapshot({ omnitrixInstalledTag: null, localBuild: true, omnitrixLatestTag: "v0.3.1" }),
    );
    await using screen = await renderControl();

    await expect
      .element(
        screen.getByRole("button", { name: /Omnitrix \(local build\): Latest release: v0.3.1/ }),
      )
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: /is ready/ })).not.toBeInTheDocument();
  });

  it("explains why official T3 Code is held back on a shared install", async () => {
    reset();
    await publish(
      snapshot({
        officialAheadHold: true,
        officialLatest: "0.1.17",
        isolatedIdentity: false,
        officialInstalled: "0.1.11",
      }),
    );
    await using screen = await renderControl();

    await expect
      .element(
        screen.getByRole("button", { name: /T3 Code 0.1.17 is out, but Omnitrix is built on/ }),
      )
      .toBeVisible();
  });

  it("stays quiet about official T3 Code being ahead when Omnitrix keeps its own data", async () => {
    reset();
    await publish(
      snapshot({ officialAheadHold: true, officialLatest: "0.1.17", isolatedIdentity: true }),
    );
    await using screen = await renderControl();

    await expect
      .element(screen.getByRole("button", { name: /Omnitrix v0.3.1: Up to date/ }))
      .toBeVisible();
  });

  it("shows the step a running update is on instead of an update button", async () => {
    reset();
    await publish(
      snapshot({
        updateRunning: true,
        lastUpdate: {
          state: "running",
          finishedAt: null,
          summary: null,
          error: null,
          steps: ["Checking for updates", "Downloading Omnitrix v0.3.2"],
          kind: "update",
          targetTag: "v0.3.2",
        },
      }),
    );
    await using screen = await renderControl();

    await expect
      .element(screen.getByRole("button", { name: "Downloading Omnitrix v0.3.2" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: /is ready/ })).not.toBeInTheDocument();
  });
});

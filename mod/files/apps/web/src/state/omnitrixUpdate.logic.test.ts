import { describe, expect, it } from "vite-plus/test";

import {
  availableOmnitrixRelease,
  currentOmnitrixUpdateStep,
  isOfficialHeldBack,
  OMNITRIX_NOTICE_MAX_AGE_MS,
  type OmnitrixUpdateSnapshot,
  officialUpdateOffer,
  omnitrixServerTargetVersion,
  pickOmnitrixBootNotice,
  safeOmnitrixReleaseUrl,
  summarizeOmnitrixReleaseNotes,
} from "./omnitrixUpdate.logic";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");

function snapshot(patch: Partial<OmnitrixUpdateSnapshot> = {}): OmnitrixUpdateSnapshot {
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

const finished = (patch: Partial<NonNullable<OmnitrixUpdateSnapshot["lastUpdate"]>>) => ({
  state: "done",
  finishedAt: new Date(NOW - 60_000).toISOString(),
  summary: null,
  error: null,
  steps: [],
  kind: "update" as const,
  targetTag: "v0.3.2",
  startedAt: new Date(NOW - 120_000).toISOString(),
  ...patch,
});

describe("availableOmnitrixRelease", () => {
  it("offers the latest release only when the server says it is newer", () => {
    expect(availableOmnitrixRelease(snapshot())).toBeNull();
    expect(
      availableOmnitrixRelease(
        snapshot({ hasUpdate: true, omnitrixLatestTag: "v0.3.2", omnitrixBuiltFor: "0.1.17" }),
      ),
    ).toEqual({ tag: "v0.3.2", builtFor: "0.1.17" });
  });

  it("never claims a local build is behind a release", () => {
    expect(
      availableOmnitrixRelease(
        snapshot({ omnitrixInstalledTag: null, localBuild: true, omnitrixLatestTag: "v0.3.1" }),
      ),
    ).toBeNull();
  });

  it("offers nothing while an update is already running", () => {
    expect(
      availableOmnitrixRelease(
        snapshot({ hasUpdate: true, omnitrixLatestTag: "v0.3.2", updateRunning: true }),
      ),
    ).toBeNull();
  });

  it("offers nothing before the first answer", () => {
    expect(availableOmnitrixRelease(null)).toBeNull();
  });
});

describe("isOfficialHeldBack", () => {
  it("is a hold only while this install shares data with official T3 Code", () => {
    const ahead = { officialAheadHold: true, officialLatest: "0.1.17" };
    expect(isOfficialHeldBack(snapshot({ ...ahead, isolatedIdentity: false }))).toBe(true);
    expect(isOfficialHeldBack(snapshot({ ...ahead, isolatedIdentity: true }))).toBe(false);
  });

  it("says nothing when official T3 Code is not installed", () => {
    expect(
      isOfficialHeldBack(
        snapshot({ officialAheadHold: true, isolatedIdentity: false, officialInstalled: null }),
      ),
    ).toBe(false);
  });
});

describe("officialUpdateOffer", () => {
  const behind = { officialUpdateAvailable: true, officialLatest: "0.1.17" };

  it("offers official T3 Code when it is newer and free to move", () => {
    expect(officialUpdateOffer(snapshot(behind))).toEqual({
      status: "available",
      latest: "0.1.17",
    });
  });

  it("offers nothing when official T3 Code is current or missing", () => {
    expect(officialUpdateOffer(snapshot())).toEqual({ status: "none" });
    expect(officialUpdateOffer(null)).toEqual({ status: "none" });
  });

  it("explains a skip when official T3 Code is open", () => {
    expect(officialUpdateOffer(snapshot({ ...behind, officialRunning: true }))).toEqual({
      status: "blocked",
      latest: "0.1.17",
      reason: "running",
    });
  });

  it("holds official T3 Code back on a shared install that Omnitrix has not caught up with", () => {
    expect(
      officialUpdateOffer(
        snapshot({ ...behind, isolatedIdentity: false, omnitrixBuiltFor: "0.1.11" }),
      ),
    ).toEqual({ status: "blocked", latest: "0.1.17", reason: "held" });
    expect(
      officialUpdateOffer(
        snapshot({ ...behind, isolatedIdentity: false, omnitrixBuiltFor: "0.1.17" }),
      ),
    ).toEqual({ status: "available", latest: "0.1.17" });
  });

  it("lets an isolated Omnitrix leave official T3 Code free to update", () => {
    expect(
      officialUpdateOffer(
        snapshot({ ...behind, isolatedIdentity: true, omnitrixBuiltFor: "0.1.11" }),
      ),
    ).toEqual({ status: "available", latest: "0.1.17" });
  });
});

describe("omnitrixServerTargetVersion", () => {
  it("follows the T3 Code version Omnitrix is built on, never the Omnitrix tag", () => {
    expect(
      omnitrixServerTargetVersion(
        snapshot({ hasUpdate: true, omnitrixLatestTag: "v0.3.2", omnitrixBuiltFor: "0.1.17" }),
      ),
    ).toBe("0.1.17");
  });

  it("falls back to the installed T3 Code version, and to nothing without an update", () => {
    expect(
      omnitrixServerTargetVersion(
        snapshot({ hasUpdate: true, omnitrixLatestTag: "v0.3.2", omnitrixBuiltFor: null }),
      ),
    ).toBe("0.1.11");
    expect(omnitrixServerTargetVersion(snapshot())).toBeNull();
  });
});

describe("currentOmnitrixUpdateStep", () => {
  it("names the step a running update is on", () => {
    const last = finished({
      state: "running",
      steps: ["Checking for updates", "Downloading v0.3.2"],
    });
    expect(currentOmnitrixUpdateStep(snapshot({ updateRunning: true, lastUpdate: last }))).toBe(
      "Downloading v0.3.2",
    );
  });

  it("has no step when nothing runs", () => {
    expect(
      currentOmnitrixUpdateStep(snapshot({ lastUpdate: finished({ steps: ["done"] }) })),
    ).toBeNull();
  });
});

describe("pickOmnitrixBootNotice", () => {
  it("announces a finished update once", () => {
    const state = snapshot({ lastUpdate: finished({}) });
    const notice = pickOmnitrixBootNotice(state, null, NOW);
    expect(notice).toMatchObject({ kind: "updated", tag: "v0.3.2" });
    expect(pickOmnitrixBootNotice(state, notice?.key ?? null, NOW)).toBeNull();
  });

  it("announces a restore, and a failure with its reason", () => {
    expect(
      pickOmnitrixBootNotice(snapshot({ lastUpdate: finished({ kind: "restore" }) }), null, NOW),
    ).toMatchObject({ kind: "restored", tag: "v0.3.2" });
    expect(
      pickOmnitrixBootNotice(
        snapshot({ lastUpdate: finished({ state: "failed", error: "Checksum mismatch" }) }),
        null,
        NOW,
      ),
    ).toMatchObject({ kind: "failed", restoring: false, error: "Checksum mismatch" });
    expect(
      pickOmnitrixBootNotice(
        snapshot({ lastUpdate: finished({ state: "interrupted" }) }),
        null,
        NOW,
      ),
    ).toMatchObject({ kind: "failed" });
  });

  it("treats a new run of the same release as news", () => {
    const first = pickOmnitrixBootNotice(snapshot({ lastUpdate: finished({}) }), null, NOW);
    const later = pickOmnitrixBootNotice(
      snapshot({ lastUpdate: finished({ finishedAt: new Date(NOW - 30_000).toISOString() }) }),
      first?.key ?? null,
      NOW,
    );
    expect(later).not.toBeNull();
  });

  it("says nothing about a run that is still going or is a day old", () => {
    expect(
      pickOmnitrixBootNotice(
        snapshot({ updateRunning: true, lastUpdate: finished({ state: "running" }) }),
        null,
        NOW,
      ),
    ).toBeNull();
    expect(
      pickOmnitrixBootNotice(
        snapshot({
          lastUpdate: finished({
            finishedAt: new Date(NOW - OMNITRIX_NOTICE_MAX_AGE_MS - 1_000).toISOString(),
          }),
        }),
        null,
        NOW,
      ),
    ).toBeNull();
    expect(pickOmnitrixBootNotice(snapshot(), null, NOW)).toBeNull();
    expect(pickOmnitrixBootNotice(null, null, NOW)).toBeNull();
  });

  it("falls back to the start time when a run never recorded its end", () => {
    expect(
      pickOmnitrixBootNotice(
        snapshot({ lastUpdate: finished({ state: "interrupted", finishedAt: null }) }),
        null,
        NOW,
      ),
    ).toMatchObject({ kind: "failed" });
  });
});

describe("safeOmnitrixReleaseUrl", () => {
  it("keeps a GitHub release page and rejects anything else", () => {
    const url = "https://github.com/TeddyBearies/t3-omnitrix/releases/tag/v0.3.2";
    expect(safeOmnitrixReleaseUrl(url, "TeddyBearies/t3-omnitrix", "v0.3.2")).toBe(url);
    expect(
      safeOmnitrixReleaseUrl("https://evil.example/x", "TeddyBearies/t3-omnitrix", "v0.3.2"),
    ).toBe(url);
    expect(safeOmnitrixReleaseUrl("javascript:alert(1)", null, "v0.3.2")).toBe(url);
    expect(safeOmnitrixReleaseUrl("http://github.com/x", null, null)).toBe(
      "https://github.com/TeddyBearies/t3-omnitrix/releases",
    );
  });

  it("ignores a repository name that is not owner/name", () => {
    expect(safeOmnitrixReleaseUrl(null, "../../etc", "v1")).toBe(
      "https://github.com/TeddyBearies/t3-omnitrix/releases/tag/v1",
    );
  });
});

describe("summarizeOmnitrixReleaseNotes", () => {
  it("takes the first paragraph and the first bullets as plain text", () => {
    const view = summarizeOmnitrixReleaseNotes(
      [
        "## What's new",
        "",
        "A **bigger** update with [links](https://example.com).",
        "",
        "- Adds `update.log` access",
        "- Fixes the [restore](https://x.y) flow",
        "* Faster checks",
        "",
        "**Full Changelog**: https://github.com/a/b/compare/v1...v2",
      ].join("\n"),
    );
    expect(view.intro).toBe("A **bigger** update with links.");
    expect(view.items).toEqual([
      "Adds update.log access",
      "Fixes the restore flow",
      "Faster checks",
    ]);
    expect(view.omitted).toBe(0);
  });

  it("caps the list and counts what it left out", () => {
    const body = Array.from({ length: 9 }, (_, index) => `- item ${index + 1}`).join("\n");
    const view = summarizeOmnitrixReleaseNotes(body);
    expect(view.items).toHaveLength(6);
    expect(view.omitted).toBe(3);
  });

  it("handles empty and oversized lines", () => {
    expect(summarizeOmnitrixReleaseNotes(null)).toEqual({ intro: null, items: [], omitted: 0 });
    const long = summarizeOmnitrixReleaseNotes(`- ${"x".repeat(400)}`);
    expect(long.items[0]?.length).toBeLessThanOrEqual(180);
    expect(long.items[0]?.endsWith("…")).toBe(true);
  });
});

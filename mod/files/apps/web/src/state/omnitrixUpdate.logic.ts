import type { ServerCustomUpdateResult } from "@t3tools/contracts";
import { compareSemverVersions } from "@t3tools/shared/semver";

/** What the local Omnitrix server reports about the app's own updates. */
export type OmnitrixUpdateSnapshot = ServerCustomUpdateResult;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A finished update or restore is announced once, and only while it is still news. */
export const OMNITRIX_NOTICE_MAX_AGE_MS = DAY_MS;

/** The release the user would move to, or null when there is nothing newer. */
export function availableOmnitrixRelease(
  snapshot: OmnitrixUpdateSnapshot | null,
): { readonly tag: string; readonly builtFor: string | null } | null {
  if (snapshot === null || snapshot.updateRunning) return null;
  // A build that is not a known release never claims to be behind one: `hasUpdate` is false then.
  if (snapshot.hasUpdate !== true || snapshot.omnitrixLatestTag === null) return null;
  return { tag: snapshot.omnitrixLatestTag, builtFor: snapshot.omnitrixBuiltFor };
}

/**
 * Official T3 Code is newer than the T3 Code Omnitrix runs on, and this install still shares data
 * with it. The updater then leaves official T3 Code where it is, so it is worth saying why.
 * An isolated Omnitrix keeps its own data, so official T3 Code is free to move on.
 */
export function isOfficialHeldBack(snapshot: OmnitrixUpdateSnapshot | null): boolean {
  return (
    snapshot !== null &&
    snapshot.officialAheadHold === true &&
    snapshot.isolatedIdentity !== true &&
    snapshot.officialInstalled !== null
  );
}

export type OfficialUpdateOffer =
  | { readonly status: "none" }
  | { readonly status: "available"; readonly latest: string }
  | { readonly status: "blocked"; readonly latest: string; readonly reason: "running" | "held" };

/**
 * Whether "Also update official T3 Code" can be offered. Mirrors what `update-all` does, so a box
 * that would be ticked and then ignored never shows up: it is skipped when official T3 Code is
 * open, and held at its current version while this install shares data and Omnitrix has not
 * caught up with the T3 Code version it would move to.
 */
export function officialUpdateOffer(snapshot: OmnitrixUpdateSnapshot | null): OfficialUpdateOffer {
  if (
    snapshot === null ||
    snapshot.officialUpdateAvailable !== true ||
    snapshot.officialLatest === null
  ) {
    return { status: "none" };
  }
  const latest = snapshot.officialLatest;
  if (snapshot.officialRunning) return { status: "blocked", latest, reason: "running" };
  const builtFor = snapshot.omnitrixBuiltFor;
  if (
    snapshot.isolatedIdentity !== true &&
    builtFor !== null &&
    compareSemverVersions(latest, builtFor) > 0
  ) {
    return { status: "blocked", latest, reason: "held" };
  }
  return { status: "available", latest };
}

/**
 * The T3 Code version remote servers should match once this app has updated. It is never the
 * Omnitrix tag: servers run T3 Code, so they follow the T3 Code version Omnitrix is built on.
 */
export function omnitrixServerTargetVersion(
  snapshot: OmnitrixUpdateSnapshot | null,
): string | null {
  const release = availableOmnitrixRelease(snapshot);
  return release === null ? null : (release.builtFor ?? snapshot?.omnitrixInstalledBase ?? null);
}

/** The step an update in progress is on, for a capsule that has room for one line. */
export function currentOmnitrixUpdateStep(snapshot: OmnitrixUpdateSnapshot | null): string | null {
  if (snapshot === null || !snapshot.updateRunning) return null;
  return snapshot.lastUpdate?.steps.at(-1) ?? null;
}

export type OmnitrixBootNotice =
  | {
      readonly key: string;
      readonly kind: "updated" | "restored";
      readonly tag: string | null;
    }
  | {
      readonly key: string;
      readonly kind: "failed";
      readonly restoring: boolean;
      readonly tag: string | null;
      readonly error: string | null;
    };

function parseTime(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

/**
 * What the last update run should tell the user, if they have not been told yet. `seenKey` is the
 * notice they last saw. Nothing is announced while a run is still going, or once it is a day old.
 */
export function pickOmnitrixBootNotice(
  snapshot: OmnitrixUpdateSnapshot | null,
  seenKey: string | null,
  now: number,
): OmnitrixBootNotice | null {
  const last = snapshot?.lastUpdate;
  if (!snapshot || !last || snapshot.updateRunning || last.state === "running") return null;
  const at = parseTime(last.finishedAt) ?? parseTime(last.startedAt);
  if (at === null || now - at > OMNITRIX_NOTICE_MAX_AGE_MS || now < at - 60_000) return null;

  const restoring = last.kind === "restore";
  const tag = last.targetTag ?? null;
  const key = `${last.state}:${restoring ? "restore" : "update"}:${tag ?? "none"}:${at}`;
  if (key === seenKey) return null;

  if (last.state === "done") return { key, kind: restoring ? "restored" : "updated", tag };
  if (last.state === "failed" || last.state === "interrupted") {
    return { key, kind: "failed", restoring, tag, error: last.error };
  }
  return null;
}

/** Only GitHub release pages open from the update UI, whatever the release feed says. */
export function safeOmnitrixReleaseUrl(
  url: string | null | undefined,
  releaseRepo: string | null | undefined,
  tag: string | null | undefined,
): string {
  const repo =
    releaseRepo && /^[\w.-]+\/[\w.-]+$/.test(releaseRepo)
      ? releaseRepo
      : "TeddyBearies/t3-omnitrix";
  if (typeof url === "string") {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" && parsed.hostname === "github.com") return parsed.href;
    } catch {}
  }
  return tag
    ? `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`
    : `https://github.com/${repo}/releases`;
}

export interface OmnitrixReleaseNotesView {
  readonly intro: string | null;
  readonly items: ReadonlyArray<string>;
  /** Bullets that did not fit, left for the release page. */
  readonly omitted: number;
}

const MAX_NOTE_ITEMS = 6;
const MAX_NOTE_LENGTH = 180;

function plainMarkdown(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(text: string): string {
  return text.length <= MAX_NOTE_LENGTH ? text : `${text.slice(0, MAX_NOTE_LENGTH - 1).trimEnd()}…`;
}

/**
 * A short, safe view of a GitHub release description: the first paragraph and the first few
 * bullets, as plain text. Everything else stays on the release page.
 */
export function summarizeOmnitrixReleaseNotes(
  body: string | null | undefined,
): OmnitrixReleaseNotesView {
  if (!body) return { intro: null, items: [], omitted: 0 };
  const items: string[] = [];
  let intro: string | null = null;
  let total = 0;
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line === "" || /^#{1,6}\s/.test(line) || /^[-*_]{3,}$/.test(line)) continue;
    const bullet = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      const text = plainMarkdown(bullet[1] ?? "");
      if (text === "" || /^\[[ xX]\]$/.test(text)) continue;
      total += 1;
      if (items.length < MAX_NOTE_ITEMS) items.push(clip(text));
      continue;
    }
    if (intro === null && items.length === 0) {
      const text = plainMarkdown(line);
      if (text !== "" && !/^\*\*?full changelog/i.test(text)) intro = clip(text);
    }
  }
  return { intro, items, omitted: Math.max(0, total - items.length) };
}

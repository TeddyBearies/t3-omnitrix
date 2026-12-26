// @effect-diagnostics nodeBuiltinImport:off
/**
 * Whether the app holds what was handed off. It tests against the list Omnitrix saved when the
 * user pressed Build it, and a design file counts only when the app loads it. It reads files and
 * spends no MagicPath call.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { BrainstormDesignCheck, BrainstormDesignFile } from "@t3tools/contracts";

import { type BuildRecord, buildFilesPath, findBuild } from "./buildRecord.ts";
import {
  customProperties,
  designTokens,
  fingerprint,
  loadedFiles,
  needsImport,
} from "./designCompare.ts";
import { type DesignManifestFile, listDesigns, MAX_FILE_BYTES, sha256Of } from "./designSource.ts";

const MAX_WALKED = 40_000;

const SKIPPED_FOLDERS = new Set([
  "node_modules",
  ".git",
  ".omnitrix",
  "design-handoff",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  "target",
  "vendor",
  ".venv",
  ".work",
  "Pods",
]);

const TEXT_FILE = /\.(tsx?|jsx?|mjs|cjs|css|scss|html|vue|svelte|astro|json)$/i;
const STYLE_FILE = /\.(css|scss)$/i;

/** Preview wrappers and build setup: MagicPath needs them, the app has its own. */
function isScaffold(path: string): boolean {
  return (
    /(^|\/)(App\.tsx|main\.tsx|index\.html|index\.css|vite\.config\.ts|vite-env\.d\.ts)$/.test(
      path,
    ) || /(^|\/)(package|tsconfig[^/]*)\.json$|lock(\.yaml|\.json)$/.test(path)
  );
}

/** A design to look for, and where Omnitrix keeps its copy, relative to the project. */
export interface CheckedDesign {
  readonly name: string;
  readonly folder: string;
  readonly files: ReadonlyArray<DesignManifestFile>;
}

export const designsOfBuild = (record: BuildRecord): ReadonlyArray<CheckedDesign> =>
  record.designs.map((design) => ({
    name: design.name,
    folder: buildFilesPath(record.folder, design.componentId),
    files: design.files,
  }));

async function walk(workRoot: string): Promise<ReadonlyArray<string>> {
  const found: string[] = [];
  const pending = [""];
  while (pending.length > 0 && found.length < MAX_WALKED) {
    const folder = pending.pop()!;
    const entries = await NodeFSP.readdir(NodePath.join(workRoot, folder), {
      withFileTypes: true,
    }).catch(() => []);
    for (const entry of entries) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) pending.push(path);
      } else if (entry.isFile() && found.length < MAX_WALKED) {
        found.push(path);
      }
    }
  }
  return found;
}

/** The app's files, each read and measured at most once. */
async function openApp(workRoot: string) {
  const paths = await walk(workRoot);
  const sizes = new Map<string, number>();
  const texts = new Map<string, string | null>();
  const bytes = (path: string) => NodeFSP.readFile(NodePath.join(workRoot, path)).catch(() => null);
  const size = async (path: string) => {
    let known = sizes.get(path);
    if (known === undefined) {
      known = await NodeFSP.stat(NodePath.join(workRoot, path))
        .then((stat) => stat.size)
        .catch(() => -1);
      sizes.set(path, known);
    }
    return known;
  };
  const text = async (path: string) => {
    let known = texts.get(path);
    if (known === undefined) {
      known =
        (await size(path)) > MAX_FILE_BYTES ? null : ((await bytes(path))?.toString() ?? null);
      texts.set(path, known);
    }
    return known;
  };
  const byName = Map.groupBy(paths, (path) => NodePath.posix.basename(path).toLowerCase());
  return { paths, byName, size, bytes, text };
}

type App = Awaited<ReturnType<typeof openApp>>;

const sharedEnding = (a: string, b: string) => {
  const left = a.toLowerCase().split("/").toReversed();
  const right = b.toLowerCase().split("/").toReversed();
  let count = 0;
  while (count < left.length && left[count] === right[count]) count += 1;
  return count;
};

const closest = (paths: ReadonlyArray<string>, to: string) =>
  paths.toSorted((a, b) => sharedEnding(b, to) - sharedEnding(a, to) || a.localeCompare(b))[0]!;

/**
 * What a hand-off lists under "Changed design files". Only this hand-off's own list counts, or
 * every one when it is not known which hand-off is being checked.
 */
async function declaredChanges(workRoot: string, only: string | null): Promise<string> {
  const handoffs =
    only !== null
      ? [only]
      : (await NodeFSP.readdir(NodePath.join(workRoot, "design-handoff")).catch(() => [])).map(
          (name) => `design-handoff/${name}`,
        );
  const sections = await Promise.all(
    handoffs.map(async (handoff) => {
      const text = await NodeFSP.readFile(
        NodePath.join(workRoot, handoff, "HANDOFF.md"),
        "utf8",
      ).catch(() => "");
      return /^#+[^\n]*changed design files[^\n]*$([\s\S]*?)(?=^#+\s|(?![\s\S]))/im.exec(text)?.[1];
    }),
  );
  return sections.filter((section) => section !== undefined).join("\n");
}

/** Whether the list names this file itself, not one whose name merely ends the same way. */
const isListed = (list: string, name: string) =>
  new RegExp(
    `(^|[^\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w.-]|\\.(\\s|$))`,
  ).test(list);

/** The `@keyframes` rules in a stylesheet, by name, with white space taken out. */
function keyframes(css: string): ReadonlyMap<string, string> {
  const rules = new Map<string, string>();
  for (const match of css.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
    let depth = 1;
    let end = match.index + match[0].length;
    for (; end < css.length && depth > 0; end += 1) {
      if (css[end] === "{") depth += 1;
      else if (css[end] === "}") depth -= 1;
    }
    if (depth === 0) rules.set(match[1]!, css.slice(match.index, end).replace(/\s+/g, ""));
  }
  return rules;
}

/** The text of a design's saved files whose names pass `wanted`. */
async function savedText(
  workspaceRoot: string,
  design: CheckedDesign,
  wanted: (path: string) => boolean,
): Promise<string> {
  const texts = await Promise.all(
    design.files
      .filter((file) => file.saved && wanted(file.path))
      .map((file) =>
        NodeFSP.readFile(NodePath.join(workspaceRoot, design.folder, file.path), "utf8").catch(
          () => "",
        ),
      ),
  );
  return texts.join("\n");
}

const isStarterStyle = (path: string) => NodePath.posix.basename(path) === "index.css";

/** The colours and fonts a design relies on, from its own stylesheet. */
async function tokensOf(workspaceRoot: string, design: CheckedDesign) {
  const css = await savedText(workspaceRoot, design, isStarterStyle);
  const code = await savedText(
    workspaceRoot,
    design,
    (path) => /\.(tsx?|jsx?|css)$/i.test(path) && !isStarterStyle(path),
  );
  return designTokens(css, code);
}

/** Where the app gives each custom property a value. */
async function appTokens(app: App) {
  const found = new Map<string, Array<{ readonly path: string; readonly value: string }>>();
  for (const path of app.paths) {
    if (!STYLE_FILE.test(path)) continue;
    const css = await app.text(path);
    if (css === null) continue;
    for (const [name, values] of customProperties(css)) {
      found.set(name, [...(found.get(name) ?? []), ...values.map((value) => ({ path, value }))]);
    }
  }
  return found;
}

/** Tailwind reads `--primary` through `--color-primary`, so an app may set either one. */
const givenTo = (tokens: Awaited<ReturnType<typeof appTokens>>, name: string) => [
  ...(tokens.get(name) ?? []),
  ...(name.startsWith("--color-") ? [] : (tokens.get(`--color-${name.slice(2)}`) ?? [])),
];

/** Whether the app lacks any colour or font the designs rely on, so the user is asked. */
export async function hasNewColours(input: {
  readonly workspaceRoot: string;
  readonly workRoot: string;
  readonly designs: ReadonlyArray<CheckedDesign>;
}): Promise<boolean> {
  const theirs = await appTokens(await openApp(input.workRoot));
  for (const design of input.designs) {
    for (const [name, value] of await tokensOf(input.workspaceRoot, design)) {
      if (!givenTo(theirs, name).some((entry) => entry.value === value)) return true;
    }
  }
  return false;
}

interface Row {
  file: BrainstormDesignFile;
  /** App files that would satisfy it, if the app loads one of them. */
  readonly found: ReadonlyArray<string>;
}

/** The web address a saved picture or animation was downloaded from. */
const urlOf = (designs: ReadonlyArray<CheckedDesign>, file: BrainstormDesignFile) =>
  designs
    .find((design) => design.name === file.design)
    ?.files.find((entry) => entry.path === file.path)?.url;

const ROUTERS =
  /"(next|nuxt|astro|expo-router|@remix-run\/[\w-]+|@sveltejs\/kit|@react-router\/fs-routes|@tanstack\/(react|solid)-(router|start))"\s*:/;

async function routesByFolder(app: App): Promise<boolean> {
  for (const path of app.paths) {
    if (NodePath.posix.basename(path) !== "package.json") continue;
    if (ROUTERS.test((await app.text(path)) ?? "")) return true;
  }
  return false;
}

/** Saved screens that the chat has since read a different version of. */
async function changedSince(workspaceRoot: string, record: BuildRecord) {
  const reads = await listDesigns(workspaceRoot);
  return record.designs
    .filter((design) =>
      reads.some(
        (read) =>
          read.key === design.componentId &&
          read.readAt > record.savedAt &&
          read.files.some((file) => {
            const saved = design.files.find((entry) => entry.path === file.path);
            return saved !== undefined && saved.sha256 !== file.sha256;
          }),
      ),
    )
    .map((design) => design.name);
}

async function compare(input: {
  readonly workspaceRoot: string;
  readonly workRoot: string;
  readonly designs: ReadonlyArray<CheckedDesign>;
  /** The design's own colours and fonts are not looked for when the app's are used. */
  readonly themed: boolean;
  readonly handoff: string | null;
}): Promise<ReadonlyArray<BrainstormDesignFile>> {
  const app = await openApp(input.workRoot);
  const declared = await declaredChanges(input.workRoot, input.handoff);
  const hashes = new Map<string, string>();
  const hashOf = async (path: string) => {
    let hash = hashes.get(path);
    if (hash === undefined) {
      const bytes = await app.bytes(path);
      hash = bytes === null ? "" : sha256Of(bytes);
      hashes.set(path, hash);
    }
    return hash;
  };
  // Only a file of the same size can be identical, so most of the app is never read.
  const identical = async (file: DesignManifestFile) => {
    const matches: string[] = [];
    for (const path of app.paths) {
      if (file.sha256 === "" || (await app.size(path)) !== file.bytes) continue;
      if ((await hashOf(path)) === file.sha256) matches.push(path);
    }
    return matches;
  };

  // Where the app still loads each linked picture or animation from the web.
  const linkedAt = new Map<string, string>();
  const urls = new Set(
    input.designs.flatMap((design) => design.files.flatMap((file) => file.url ?? [])),
  );
  for (const path of urls.size === 0 ? [] : app.paths) {
    if (!TEXT_FILE.test(path)) continue;
    const text = await app.text(path);
    for (const url of urls) {
      if (!linkedAt.has(url) && text?.includes(url)) linkedAt.set(url, path);
    }
    if (linkedAt.size === urls.size) break;
  }

  let animations: Map<string, Array<{ readonly path: string; readonly rule: string }>> | null =
    null;
  const appAnimations = async () => {
    if (animations !== null) return animations;
    animations = new Map();
    for (const path of app.paths) {
      if (!STYLE_FILE.test(path)) continue;
      for (const [name, rule] of keyframes((await app.text(path)) ?? "")) {
        animations.set(name, [...(animations.get(name) ?? []), { path, rule }]);
      }
    }
    return animations;
  };
  let tokens: Awaited<ReturnType<typeof appTokens>> | null = null;

  const rows: Row[] = [];
  for (const design of input.designs) {
    // A screen written entirely in the preview's own file has nothing else to stand for it.
    const onlyPreview = design.files.every(
      (file) => isScaffold(file.path) && file.url === undefined,
    );
    for (const file of design.files) {
      const name = NodePath.posix.basename(file.path);
      const savedAt = `${design.folder}/${file.path}`;
      /** Adds a line, marked as deliberate when the hand-off lists `as`. */
      const add = (
        path: string,
        state: BrainstormDesignFile["state"],
        found: ReadonlyArray<string>,
        as: string,
        appPath = found.length > 0 ? closest(found, file.path) : null,
      ) => {
        rows.push({
          file: {
            design: design.name,
            path,
            state,
            appPath,
            declared: state !== "same" && state !== "formatted" && isListed(declared, as),
            savedAt: file.saved ? savedAt : null,
          },
          found,
        });
      };

      if (isScaffold(file.path) && file.url === undefined && !(onlyPreview && name === "App.tsx")) {
        // The preview's stylesheet is not copied over, but what the design takes from it is.
        if (!isStarterStyle(file.path) || !file.saved) continue;
        const css = await savedText(input.workspaceRoot, design, (path) => path === file.path);
        for (const [animation, rule] of keyframes(css)) {
          const there = (await appAnimations()).get(animation) ?? [];
          const exact = there.filter((entry) => entry.rule === rule).map((entry) => entry.path);
          add(
            `${file.path} @keyframes ${animation}`,
            exact.length > 0 ? "same" : there.length > 0 ? "changed" : "missing",
            exact,
            animation,
            exact.length > 0 ? closest(exact, file.path) : (there[0]?.path ?? null),
          );
        }
        if (!input.themed) continue;
        for (const [token, value] of await tokensOf(input.workspaceRoot, design)) {
          tokens ??= await appTokens(app);
          const there = givenTo(tokens, token);
          const exact = there.filter((entry) => entry.value === value).map((entry) => entry.path);
          add(
            `${file.path} ${token}`,
            exact.length > 0 ? "same" : there.length > 0 ? "changed" : "missing",
            exact,
            token,
            exact.length > 0 ? closest(exact, file.path) : (there[0]?.path ?? null),
          );
        }
        continue;
      }

      const same = await identical(file);
      if (same.length > 0) {
        add(file.path, "same", same, name);
        continue;
      }
      if (file.url !== undefined) {
        const linked = linkedAt.get(file.url) ?? null;
        add(file.path, linked === null ? "missing" : "linked", [], name, linked);
        continue;
      }
      const named = app.byName.get(name.toLowerCase()) ?? [];
      if (named.length === 0) {
        add(file.path, "missing", [], name);
        continue;
      }
      // Only text can differ by formatting alone.
      const original =
        file.saved && TEXT_FILE.test(name)
          ? fingerprint(await savedText(input.workspaceRoot, design, (path) => path === file.path))
          : null;
      const formatted: string[] = [];
      for (const path of original === null ? [] : named) {
        const text = await app.text(path);
        if (text !== null && fingerprint(text) === original) formatted.push(path);
      }
      if (formatted.length > 0) add(file.path, "formatted", formatted, name);
      else add(file.path, "changed", [closest(named, file.path)], name);
    }
  }

  // A file nothing loads is in the folder, not in the app.
  const loadable = (row: Row) =>
    needsImport(row.file.path) || STYLE_FILE.test(row.file.appPath ?? "");
  const targets = new Set(rows.flatMap((row) => (loadable(row) ? row.found : [])));
  const loaded = await loadedFiles(
    targets,
    app.paths.filter((path) => TEXT_FILE.test(path)),
    app.text,
    await routesByFolder(app),
  );
  return rows.map((row) => {
    const { file } = row;
    if (!loadable(row) || (file.state !== "same" && file.state !== "formatted")) return file;
    const used = row.found.filter((path) => loaded.has(path));
    if (used.length > 0) {
      return { ...file, appPath: closest(used, file.path) };
    }
    const linked = urlOf(input.designs, file);
    const stillLinked = linked === undefined ? null : (linkedAt.get(linked) ?? null);
    return stillLinked === null
      ? { ...file, state: "unused" as const, declared: false }
      : { ...file, state: "linked" as const, appPath: stillLinked };
  });
}

/**
 * Compares the app with what was handed off: the saved list for this hand-off or chat. Without
 * one it can only look for what the chat itself read, and says so. It never borrows the
 * designs of another chat.
 */
export async function checkDesigns(input: {
  readonly workspaceRoot: string;
  /** Where the chat builds: its worktree, else the project. */
  readonly workRoot: string;
  readonly threadId: string | null;
  /** The hand-off being checked, such as `design-handoff/sign-in-1a2b3c4d`. */
  readonly folder: string | null;
}): Promise<BrainstormDesignCheck> {
  const record = await findBuild(input.workspaceRoot, input.folder, input.threadId);
  const designs: ReadonlyArray<CheckedDesign> =
    record !== null
      ? designsOfBuild(record)
      : (await listDesigns(input.workspaceRoot))
          .filter((entry) => input.threadId !== null && entry.threads.includes(input.threadId))
          .map((entry) => ({
            name: entry.name,
            folder: `.omnitrix/brainstorm/source/${entry.key}/files`,
            files: entry.files,
          }));
  const files =
    designs.length === 0
      ? []
      : await compare({
          workspaceRoot: input.workspaceRoot,
          workRoot: input.workRoot,
          designs,
          themed: record?.colours !== "app",
          handoff: record?.folder ?? null,
        });
  return {
    designs: designs.map((design) => design.name),
    files,
    basis: record !== null ? "handoff" : designs.length > 0 ? "read" : "none",
    colours: record?.colours ?? null,
    outdated: record === null ? [] : await changedSince(input.workspaceRoot, record),
  };
}

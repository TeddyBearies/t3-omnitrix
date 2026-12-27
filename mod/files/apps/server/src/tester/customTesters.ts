import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

/** Testers a project declares in `.omnitrix/testers/*.json`, so a team can share them. */
const TesterFile = Schema.Struct({
  name: Schema.String,
  command: Schema.String,
  /** A JUnit XML report the command writes, relative to the project. */
  results: Schema.optional(Schema.String),
});

export interface CustomTesterFile {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly results?: string;
}

const MAX_TESTERS = 12;
const MAX_FILE_BYTES = 8_000;
const MAX_REPORT_BYTES = 4_000_000;

const folder = (cwd: string) => NodePath.join(cwd, ".omnitrix", "testers");
const decodeFile = Schema.decodeUnknownSync(Schema.fromJsonString(TesterFile));

function readOne(cwd: string, file: string): CustomTesterFile | null {
  try {
    const path = NodePath.join(folder(cwd), file);
    if (NodeFS.statSync(path).size > MAX_FILE_BYTES) return null;
    const parsed = decodeFile(NodeFS.readFileSync(path, "utf8"));
    const name = parsed.name.trim().slice(0, 80);
    const command = parsed.command.trim();
    const results = parsed.results?.trim();
    if (!name || !command || command.length > 1000) return null;
    return {
      id: file.slice(0, -".json".length).slice(0, 64),
      name,
      command,
      ...(results ? { results } : {}),
    };
  } catch {
    return null;
  }
}

export function readCustomTesters(cwd: string): ReadonlyArray<CustomTesterFile> {
  let files: string[];
  try {
    files = NodeFS.readdirSync(folder(cwd));
  } catch {
    return [];
  }
  return files
    .filter((file) => file.endsWith(".json") && file.length > ".json".length)
    .sort()
    .slice(0, MAX_TESTERS)
    .flatMap((file) => readOne(cwd, file) ?? []);
}

/** Returns the new tester's id. A tester with the same name is replaced. */
export function writeCustomTester(
  cwd: string,
  tester: {
    readonly name: string;
    readonly command: string;
    readonly results?: string | undefined;
  },
): string {
  const id =
    tester.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "tester";
  const results = tester.results?.trim();
  NodeFS.mkdirSync(folder(cwd), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(folder(cwd), `${id}.json`),
    `${JSON.stringify(
      {
        name: tester.name.trim(),
        command: tester.command.trim(),
        ...(results ? { results } : {}),
      },
      null,
      2,
    )}\n`,
  );
  return id;
}

export interface ReportCase {
  readonly name: string;
  /** Null when it passed. */
  readonly failure: string | null;
}

const unescapeXml = (text: string) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

export function parseJunit(xml: string): ReadonlyArray<ReportCase> {
  const attribute = (tag: string, name: string) =>
    tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return [...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map((match) => {
    const head = match[1] ?? "";
    const failed = match[2]?.match(/<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/);
    return {
      name: unescapeXml(
        [attribute(head, "classname"), attribute(head, "name")].filter(Boolean).join(": "),
      ),
      failure: failed
        ? unescapeXml(attribute(failed[2] ?? "", "message") ?? failed[3] ?? "Failed").trim()
        : null,
    };
  });
}

/** The report this run wrote. An older file, or one outside the project, is ignored. */
export function readReport(
  cwd: string,
  results: string,
  writtenAfter: number,
): ReadonlyArray<ReportCase> {
  try {
    const path = NodePath.resolve(cwd, results);
    if (NodePath.relative(cwd, path).startsWith("..")) return [];
    const stat = NodeFS.statSync(path);
    if (stat.mtimeMs < writtenAfter || stat.size > MAX_REPORT_BYTES) return [];
    return parseJunit(NodeFS.readFileSync(path, "utf8"));
  } catch {
    return [];
  }
}

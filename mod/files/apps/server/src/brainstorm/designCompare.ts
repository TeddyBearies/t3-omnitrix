// @effect-diagnostics nodeBuiltinImport:off
/**
 * The judgements behind the design check: whether two files differ by more than formatting,
 * which colours and fonts a design relies on, and whether the app really uses a copied file.
 */
import * as NodePath from "node:path";

const TOKEN =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[\p{L}\p{N}_$]+|\S/gu;

/**
 * A file with what a formatter changes taken out: spacing, quote style, semicolons, trailing
 * commas and the brackets it puts around JSX or a single argument. Words, and the text inside
 * quotes, stay as they are, so "Sign in" and "Signin" still differ.
 */
export function fingerprint(source: string): string {
  const tokens = (source.match(TOKEN) ?? []).map((token) => {
    if (token.startsWith("/*") || token.startsWith("//")) return token.replace(/\s+/g, " ");
    if (token.length > 1 && (token[0] === '"' || token[0] === "'")) {
      return `"${token.slice(1, -1).replace(/\\(["'])/g, "$1")}`;
    }
    return token;
  });

  const dropped = new Set<number>();
  const open: Array<{ readonly at: number; readonly drop: boolean }> = [];
  for (const [index, token] of tokens.entries()) {
    const next = tokens[index + 1];
    if (token === ";") dropped.add(index);
    else if (token === "," && (next === ")" || next === "]" || next === "}" || next === ">")) {
      dropped.add(index);
    } else if (token === "(") {
      const before = tokens[index - 1];
      const wrapsJsx =
        next === "<" &&
        (before === "return" ||
          before === ">" ||
          before === "?" ||
          before === ":" ||
          before === "&");
      const loneArgument = tokens[index + 2] === ")" && tokens[index + 3] === "=";
      open.push({ at: index, drop: wrapsJsx || (loneArgument && tokens[index + 4] === ">") });
    } else if (token === ")") {
      const opened = open.pop();
      if (opened?.drop) {
        dropped.add(opened.at);
        dropped.add(index);
      }
    }
  }
  return tokens.filter((_, index) => !dropped.has(index)).join(" ");
}

/** Every custom property in a stylesheet with the values it is given, without white space. */
export function customProperties(css: string): ReadonlyMap<string, ReadonlyArray<string>> {
  const found = new Map<string, string[]>();
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of bare.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) {
    const value = match[2]!.replace(/\s+/g, "").toLowerCase();
    found.set(match[1]!, [...(found.get(match[1]!) ?? []), value]);
  }
  return found;
}

const COLOR_CLASSES =
  "bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|shadow|accent|caret|divide|placeholder";

const classUsing = (prefixes: string, key: string) =>
  new RegExp(`(?<![\\w])(?:${prefixes})-${key}(?![\\w-])`);

/**
 * The colours, fonts and corner sizes a design's own code relies on, with the value its
 * stylesheet gives each. A starter stylesheet defines many the design never touches.
 */
export function designTokens(css: string, code: string): ReadonlyMap<string, string> {
  const all = customProperties(css);
  const used = new Map<string, string>();
  const use = (name: string, seen = 0) => {
    const value = all.get(name)?.[0];
    if (value === undefined || used.has(name) || seen > 4) return;
    // A name that only points at another is judged by the one it points at.
    const points = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    if (points !== undefined) use(points, seen + 1);
    else used.set(name, value);
  };
  for (const name of all.keys()) {
    const [, namespace, key] = /^--(color|font|radius|shadow|animate)-([\w-]+)$/.exec(name) ?? [];
    const byClass =
      key !== undefined &&
      classUsing(
        namespace === "color"
          ? COLOR_CLASSES
          : namespace === "radius"
            ? "rounded(?:-[a-z]{1,2})?"
            : namespace!,
        key,
      ).test(code);
    if (byClass || code.includes(`(${name})`) || code.includes(`(${name},`)) use(name);
  }
  // The page itself takes these, whether or not a class names them.
  for (const name of ["--background", "--foreground", "--font-sans"]) use(name);
  return used;
}

const ROUTE_FILE =
  /(^|\/)(pages|routes)\/(?!(.*\/)?components\/)|(^|\/)\+?(page|layout|template)\.[a-z]+$/;

/** Code, styles and media are only built if something loads them; type files are not loaded. */
export const needsImport = (path: string) =>
  /\.(tsx?|jsx?|mjs|cjs|css|scss|png|jpe?g|gif|webp|avif|svg|mp4|webm|lottie|riv|woff2?|ttf|otf)$/i.test(
    path,
  ) && !/\.d\.ts$/i.test(path);

const withoutExtension = (path: string) => path.replace(/\.[^./]+$/, "");

/** Whether `written`, found in the file at `from`, names the file at `target`. */
function refersTo(written: string, from: string, target: string): boolean {
  const asked = written.replace(/[?#].*$/, "");
  const stem = withoutExtension(target);
  const forms = [target, stem, ...(stem.endsWith("/index") ? [stem.slice(0, -6)] : [])];
  // TypeScript lets an import of a `.ts` file be written as `.js`.
  const asks = [asked, ...(/\.jsx?$/.test(asked) ? [withoutExtension(asked)] : [])];
  return asks.some((value) => {
    if (value.startsWith("./") || value.startsWith("../")) {
      return forms.includes(NodePath.posix.normalize(NodePath.posix.join(from, "..", value)));
    }
    const aliased = /^([@~#]\/|\/)/.test(value);
    const tail = value.replace(/^([@~#]\/|\/)/, "");
    // A bare word is a package; a bare file name, such as a picture's, is that file.
    if (!aliased && !tail.includes("/")) return tail === NodePath.posix.basename(target);
    return forms.some((form) => form === tail || form.endsWith(`/${tail}`));
  });
}

/** Every quoted or `url(...)` value in a file: where imports and linked files are written. */
const writtenIn = (text: string) => [
  ...[...text.matchAll(/["'`]([^"'`\n]{1,300})["'`]/g)].map((match) => match[1]!),
  ...[...text.matchAll(/url\(\s*([^"')\s]{1,300})\s*\)/g)].map((match) => match[1]!),
];

/**
 * Which of `targets` the app loads: named by some other file, by a target that is itself
 * loaded, or picked up by a router because of where it sits.
 */
export async function loadedFiles(
  targets: ReadonlySet<string>,
  sources: ReadonlyArray<string>,
  read: (path: string) => Promise<string | null>,
  /** The app's framework turns files in certain folders into pages. */
  routed: boolean,
): Promise<ReadonlySet<string>> {
  const loaded = new Set([...targets].filter((target) => routed && ROUTE_FILE.test(target)));
  const names = new Set(
    [...targets].flatMap((target) => {
      const stem = withoutExtension(target).replace(/\/index$/, "");
      return [NodePath.posix.basename(stem)];
    }),
  );
  /** Which targets each target names, to follow once it is known to be loaded. */
  const between = new Map<string, Set<string>>();
  for (const source of sources) {
    if (loaded.size === targets.size) break;
    const text = await read(source);
    if (text === null || ![...names].some((name) => text.includes(name))) continue;
    for (const written of writtenIn(text)) {
      for (const target of targets) {
        if (target === source || !refersTo(written, source, target)) continue;
        if (targets.has(source))
          between.set(source, (between.get(source) ?? new Set()).add(target));
        else loaded.add(target);
      }
    }
  }
  const pending = [...loaded];
  while (pending.length > 0) {
    for (const target of between.get(pending.pop()!) ?? []) {
      if (loaded.has(target)) continue;
      loaded.add(target);
      pending.push(target);
    }
  }
  return loaded;
}

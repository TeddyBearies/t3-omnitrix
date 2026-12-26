// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalFetch:off
/**
 * The exact files MagicPath sent for a design, kept so a build can be checked against them
 * instead of trusted. Omnitrix passes every MagicPath call through, so it saves them as
 * they go by, at no extra call. They live in <project>/.omnitrix/brainstorm/source/.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

const MAX_FILES = 300;
export const MAX_FILE_BYTES = 2_000_000;
const MAX_ASSETS = 40;
const MAX_ASSET_BYTES = 20_000_000;
const ASSET_TIMEOUT_MS = 8_000;

export interface DesignFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  /**
   * Text, or the bytes of a picture or font. `null` when MagicPath only listed the file, so
   * there is a fingerprint and nothing to keep.
   */
  readonly content: string | Uint8Array | null;
}

export interface DesignManifestFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly saved: boolean;
  /** Pictures, fonts and animations the code loads from the web. */
  readonly url?: string;
}

export interface DesignManifest {
  readonly version: 1;
  readonly key: string;
  readonly name: string;
  readonly revisionId: string | null;
  readonly readAt: string;
  readonly threads: ReadonlyArray<string>;
  readonly files: ReadonlyArray<DesignManifestFile>;
}

export const sha256Of = (value: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex");

/** A file name from a design, or `null` when it could lead outside the folder it is saved in. */
export function safeDesignPath(value: string): string | null {
  const path = value.replace(/\\/g, "/").replace(/^\.\//, "");
  if (path === "" || path.length > 300 || path.includes("\0")) return null;
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) return null;
  return path.split("/").some((part) => part === "" || part === "." || part === "..") ? null : path;
}

/**
 * Every design file in a MagicPath answer. MagicPath names the list differently from tool to
 * tool, so anything with a path and either its contents or a fingerprint counts.
 */
export function extractDesignFiles(data: unknown): ReadonlyArray<DesignFile> {
  const found = new Map<string, DesignFile>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 8 || found.size >= MAX_FILES || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    const name = [record.path, record.filePath, record.fileName].find(
      (entry): entry is string => typeof entry === "string",
    );
    const sent = typeof record.content === "string" ? record.content : null;
    // MagicPath sends pictures and fonts as base64; the file is what that decodes to.
    const binary = sent !== null && record.encoding === "base64";
    const content = binary ? Buffer.from(sent.replace(/\s/g, ""), "base64") : sent;
    const listed =
      typeof record.sha256 === "string" && /^[0-9a-f]{64}$/i.test(record.sha256)
        ? record.sha256.toLowerCase()
        : null;
    const path = name === undefined ? null : safeDesignPath(name);
    if (path !== null && (content !== null || listed !== null)) {
      const bytes =
        content === null ? Math.max(0, Number(record.bytes) || 0) : Buffer.byteLength(content);
      const existing = found.get(path);
      // The contents beat a bare listing of the same file.
      if (
        bytes <= (binary ? MAX_ASSET_BYTES : MAX_FILE_BYTES) &&
        (existing === undefined || (existing.content === null && content !== null))
      ) {
        found.set(path, {
          path,
          content,
          bytes,
          sha256: content === null ? listed! : sha256Of(content),
        });
      }
    }
    for (const entry of Object.values(record)) visit(entry, depth + 1);
  };
  visit(data, 0);
  return [...found.values()];
}

const MEDIA_URL =
  /https:\/\/[^\s"'`()<>\\]+\.(?:png|jpe?g|gif|webp|avif|svg|mp4|webm|lottie|riv|woff2?|ttf|otf)(?:\?[^\s"'`()<>\\]*)?/gi;

/** A public web address: design code must never make the server read from this computer. */
export function isPublicUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  const host = hostname.replace(/^\[|\]$/g, "");
  return (
    protocol === "https:" &&
    NodeNet.isIP(host) === 0 &&
    host.includes(".") &&
    !/(^|\.)(localhost|local|internal|lan|home|arpa)\.?$/i.test(host)
  );
}

export const assetUrls = (files: ReadonlyArray<DesignFile>) =>
  [
    ...new Set(
      files.flatMap((file) =>
        typeof file.content === "string" ? (file.content.match(MEDIA_URL) ?? []) : [],
      ),
    ),
  ]
    .filter(isPublicUrl)
    .slice(0, MAX_ASSETS);

const assetName = (url: string, sha256: string) => {
  const base = NodePath.posix
    .basename(new URL(url).pathname)
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .slice(-80);
  return `${sha256.slice(0, 8)}-${base || "asset"}`;
};

async function download(url: string, fetchImpl: typeof fetch): Promise<Uint8Array | null> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(ASSET_TIMEOUT_MS) });
    if (!response.ok || (response.url !== "" && !isPublicUrl(response.url))) return null;
    if (Number(response.headers.get("content-length") ?? 0) > MAX_ASSET_BYTES) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > MAX_ASSET_BYTES ? null : bytes;
  } catch {
    return null;
  }
}

const sourceRoot = (workspaceRoot: string) =>
  NodePath.join(workspaceRoot, ".omnitrix", "brainstorm", "source");

/** Makes the folder, keeps it out of git, and refuses one that leads outside the project. */
export async function prepareDesignFolder(
  workspaceRoot: string,
  leaf: "source" | "builds",
): Promise<string> {
  const root = await NodeFSP.realpath(workspaceRoot);
  for (const step of [".omnitrix", ".omnitrix/brainstorm", `.omnitrix/brainstorm/${leaf}`]) {
    const current = NodePath.join(root, step);
    await NodeFSP.mkdir(current, { recursive: true });
    if ((await NodeFSP.realpath(current)) !== current) {
      throw new Error("The project's .omnitrix folder is a link, so nothing was saved there.");
    }
  }
  await NodeFSP.writeFile(NodePath.join(root, ".omnitrix", "brainstorm", ".gitignore"), "*\n", {
    flag: "wx",
  }).catch(() => undefined);
  return NodePath.join(root, ".omnitrix", "brainstorm", leaf);
}

/**
 * Writes a design's files into `<directory>/files`, with the pictures and fonts its code links
 * to, and says what was written.
 */
export async function writeDesignFiles(
  directory: string,
  files: ReadonlyArray<DesignFile>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ReadonlyArray<DesignManifestFile>> {
  await NodeFSP.mkdir(NodePath.join(directory, "files"), { recursive: true });
  const saved: DesignManifestFile[] = [];
  for (const file of files) {
    if (file.content !== null) {
      const target = NodePath.join(directory, "files", file.path);
      await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
      await NodeFSP.writeFile(target, file.content);
    }
    saved.push({
      path: file.path,
      sha256: file.sha256,
      bytes: file.bytes,
      saved: file.content !== null,
    });
  }
  const urls = assetUrls(files);
  for (let start = 0; start < urls.length; start += 4) {
    const batch = urls.slice(start, start + 4);
    const bodies = await Promise.all(batch.map((url) => download(url, fetchImpl)));
    for (const [index, url] of batch.entries()) {
      const bytes = bodies[index] ?? null;
      const sha256 = bytes === null ? "" : sha256Of(bytes);
      const path = `assets/${assetName(url, bytes === null ? sha256Of(url) : sha256)}`;
      if (bytes !== null) {
        await NodeFSP.mkdir(NodePath.join(directory, "files", "assets"), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(directory, "files", path), bytes);
      }
      saved.push({ path, sha256, bytes: bytes?.byteLength ?? 0, saved: bytes !== null, url });
    }
  }
  return saved;
}

const keyFolder = (key: string) => key.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80) || "design";

async function readManifest(directory: string): Promise<DesignManifest | null> {
  try {
    const parsed = JSON.parse(
      await NodeFSP.readFile(NodePath.join(directory, "manifest.json"), "utf8"),
    ) as DesignManifest;
    return parsed?.version === 1 && Array.isArray(parsed.files) && Array.isArray(parsed.threads)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/** Keeps what one MagicPath answer held, replacing what an earlier read of the design left. */
export async function recordDesignRead(input: {
  readonly workspaceRoot: string;
  readonly threadId: string;
  readonly key: string;
  readonly name: string;
  readonly revisionId: string | null;
  readonly data: unknown;
  readonly readAt: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<DesignManifest | null> {
  const files = extractDesignFiles(input.data);
  if (files.length === 0) return null;
  const directory = NodePath.join(
    await prepareDesignFolder(input.workspaceRoot, "source"),
    keyFolder(input.key),
  );
  const previous = await readManifest(directory);
  await NodeFSP.rm(directory, { recursive: true, force: true });
  const saved = await writeDesignFiles(directory, files, input.fetchImpl);
  const manifest: DesignManifest = {
    version: 1,
    key: keyFolder(input.key),
    name: input.name.slice(0, 200),
    revisionId: input.revisionId,
    readAt: input.readAt,
    threads: [...new Set([...(previous?.threads ?? []), input.threadId])].slice(-50),
    files: saved,
  };
  await NodeFSP.writeFile(
    NodePath.join(directory, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

export async function listDesigns(workspaceRoot: string): Promise<ReadonlyArray<DesignManifest>> {
  const directory = sourceRoot(workspaceRoot);
  const names = await NodeFSP.readdir(directory).catch(() => [] as string[]);
  const manifests = await Promise.all(
    names.toSorted().map((name) => readManifest(NodePath.join(directory, name))),
  );
  return manifests.filter((manifest) => manifest !== null);
}

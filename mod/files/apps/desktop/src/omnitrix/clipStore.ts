// @effect-diagnostics globalTimers:off nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DesktopOmnitrixClip, DesktopOmnitrixFile } from "@t3tools/contracts";

/** A clip as the main process holds it: what the notch sees, plus its bytes and fingerprint. */
export interface StoredClip extends DesktopOmnitrixClip {
  readonly image?: Blob;
  readonly file?: DesktopOmnitrixFile;
  readonly bytes: number;
  readonly signature: string;
}

/** One clip in `clips.json`. Images and files keep their bytes in a separate file named by hash. */
interface SavedClip extends DesktopOmnitrixClip {
  readonly bytes: number;
  readonly signature: string;
  readonly data?: string;
  readonly image?: true;
  readonly file?: { readonly name: string; readonly mimeType: string };
}

const INDEX_FILE = "clips.json";
const VERSION = 1;
const SAVE_DELAY_MS = 400;
const HASH_NAME = /^[a-f0-9]{64}$/;
const KINDS = new Set(["text", "image", "file", "link"]);

const isSavedClip = (value: unknown): value is SavedClip => {
  const clip = value as Partial<SavedClip> | null;
  return (
    typeof clip === "object" &&
    clip !== null &&
    typeof clip.id === "string" &&
    KINDS.has(String(clip.kind)) &&
    typeof clip.preview === "string" &&
    typeof clip.copiedAt === "string" &&
    typeof clip.signature === "string" &&
    typeof clip.bytes === "number" &&
    (clip.data === undefined || (typeof clip.data === "string" && HASH_NAME.test(clip.data)))
  );
};

/**
 * Keeps Clips on disk so they survive quitting and updates. Writes are batched and run one at a
 * time; files nobody uses any more are deleted. The folder is private to the user (0700).
 */
export function createClipStore(dir: string) {
  let pending: StoredClip[] | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  // Hashing a large image on every save would be slow; each Blob or byte array is hashed once.
  const hashes = new WeakMap<object, string>();

  async function bytesOf(clip: StoredClip): Promise<{ key: object; data: Uint8Array } | null> {
    if (clip.image)
      return { key: clip.image, data: new Uint8Array(await clip.image.arrayBuffer()) };
    if (clip.file) return { key: clip.file.data, data: clip.file.data };
    return null;
  }

  async function write(clips: StoredClip[]) {
    await NodeFS.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const used = new Set<string>();
    const saved: SavedClip[] = [];
    for (const clip of clips) {
      const { image, file, ...meta } = clip;
      const bytes = await bytesOf(clip);
      let data: string | undefined;
      if (bytes) {
        data =
          hashes.get(bytes.key) ?? NodeCrypto.createHash("sha256").update(bytes.data).digest("hex");
        hashes.set(bytes.key, data);
        used.add(data);
        const target = NodePath.join(dir, data);
        if (!NodeFS.existsSync(target)) {
          await NodeFS.promises.writeFile(target, bytes.data, { mode: 0o600 });
        }
      }
      saved.push({
        ...meta,
        ...(data ? { data } : {}),
        ...(image ? { image: true as const } : {}),
        ...(file ? { file: { name: file.name, mimeType: file.mimeType } } : {}),
      });
    }
    const index = NodePath.join(dir, INDEX_FILE);
    await NodeFS.promises.writeFile(
      `${index}.tmp`,
      JSON.stringify({ version: VERSION, clips: saved }),
      { mode: 0o600 },
    );
    await NodeFS.promises.rename(`${index}.tmp`, index);
    for (const name of await NodeFS.promises.readdir(dir)) {
      if (HASH_NAME.test(name) && !used.has(name)) {
        await NodeFS.promises.rm(NodePath.join(dir, name), { force: true });
      }
    }
  }

  function flush(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    const clips = pending;
    pending = null;
    if (clips) writing = writing.then(() => write(clips)).catch(() => undefined);
    return writing;
  }

  return {
    /** The saved clips; a missing or damaged file just means none. */
    load(): StoredClip[] {
      let raw: unknown;
      try {
        raw = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, INDEX_FILE), "utf8"));
      } catch {
        return [];
      }
      const index = raw as { version?: unknown; clips?: unknown } | null;
      if (index?.version !== VERSION || !Array.isArray(index.clips)) return [];
      return index.clips.filter(isSavedClip).flatMap((saved): StoredClip[] => {
        const { data: hash, image, file, ...clip } = saved;
        if (!hash) return image || file ? [] : [clip];
        let data: Uint8Array<ArrayBuffer>;
        try {
          data = new Uint8Array(NodeFS.readFileSync(NodePath.join(dir, hash)));
        } catch {
          return [];
        }
        if (image) {
          const blob = new Blob([data], { type: "image/png" });
          hashes.set(blob, hash);
          return [{ ...clip, image: blob }];
        }
        if (file && typeof file.name === "string" && typeof file.mimeType === "string") {
          hashes.set(data, hash);
          return [{ ...clip, file: { name: file.name, mimeType: file.mimeType, data } }];
        }
        return [];
      });
    },
    /** Saves shortly after the last change, so a burst of changes is one write. */
    save(clips: StoredClip[]) {
      pending = clips;
      if (!timer) timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    flush,
  };
}

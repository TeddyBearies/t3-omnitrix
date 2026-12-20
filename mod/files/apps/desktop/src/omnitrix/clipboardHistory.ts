// @effect-diagnostics globalTimers:off globalDate:off nodeBuiltinImport:off
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  OMNITRIX_MAX_CLIP_BYTES,
  OMNITRIX_MAX_DROP_FILE_BYTES,
  OMNITRIX_MAX_DROP_FILES,
  type DesktopOmnitrixCaptureItem,
  type DesktopOmnitrixCaptureResult,
  type DesktopOmnitrixClip,
  type DesktopOmnitrixClipContents,
  type DesktopOmnitrixFile,
} from "@t3tools/contracts";
import * as Electron from "electron";

const POLL_MS = 900;
const MAX_CLIPS = 20;
const MAX_TEXT_CHARS = 20_000;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
// Password managers mark secrets with these so clipboard tools leave them alone.
const PRIVATE_FORMATS = ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType"];

interface StoredClip extends DesktopOmnitrixClip {
  readonly image?: Blob;
  readonly file?: DesktopOmnitrixFile;
  readonly bytes: number;
  readonly signature: string;
}

/** Clipboard history held only in memory, and only while a surface has it switched on. */
export function createClipboardHistory(onChange: (clips: DesktopOmnitrixClip[]) => void) {
  let clips: StoredClip[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastSignature = "";
  let nextId = 0;

  const list = (): DesktopOmnitrixClip[] =>
    clips.map(
      ({ image: _image, file: _file, bytes: _bytes, signature: _signature, ...clip }) => clip,
    );

  function add(
    item: Omit<StoredClip, "id" | "copiedAt">,
    batchIds?: ReadonlySet<string>,
  ): { id: string; added: boolean } | null {
    const previous = clips.find((clip) => clip.signature === item.signature);
    if (previous) {
      const source: DesktopOmnitrixClip["source"] =
        previous.source === "screenshot" || item.source === "screenshot"
          ? "screenshot"
          : previous.source === "drop"
            ? "drop"
            : (item.source ?? "clipboard");
      clips = [
        { ...previous, ...item, source, copiedAt: new Date().toISOString() },
        ...clips.filter((clip) => clip !== previous),
      ].toSorted((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
      return { id: previous.id, added: false };
    }
    const mustKeep = (clip: StoredClip) => clip.pinned || batchIds?.has(clip.id);
    const retained = clips.filter(mustKeep);
    let remaining = OMNITRIX_MAX_CLIP_BYTES - retained.reduce((sum, clip) => sum + clip.bytes, 0);
    if (retained.length >= MAX_CLIPS || item.bytes > remaining) return null;
    const fresh: StoredClip = {
      ...item,
      id: `clip-${++nextId}`,
      copiedAt: new Date().toISOString(),
    };
    remaining -= item.bytes;
    const unpinned: StoredClip[] = [];
    for (const clip of clips) {
      if (
        mustKeep(clip) ||
        clip.bytes > remaining ||
        unpinned.length >= MAX_CLIPS - retained.length - 1
      )
        continue;
      unpinned.push(clip);
      remaining -= clip.bytes;
    }
    clips = [
      ...retained.filter((clip) => clip.pinned),
      fresh,
      ...retained.filter((clip) => !clip.pinned),
      ...unpinned,
    ];
    return { id: fresh.id, added: true };
  }

  function textClip(text: string, kind: "link" | "text", source: "drop" | "clipboard") {
    return {
      kind,
      source,
      text,
      preview: text.trim().replace(/\s+/g, " ").slice(0, 140),
      signature: `t:${text}`,
      bytes: Buffer.byteLength(text),
    };
  }

  const read = async (): Promise<Omit<StoredClip, "id" | "copiedAt"> | null> => {
    for (const format of PRIVATE_FORMATS) {
      if (await Electron.clipboard.has(format)) return null;
    }
    const text = await Electron.clipboard.readText();
    if (text.trim()) {
      if (text.length > MAX_TEXT_CHARS) return null;
      return textClip(text, "text", "clipboard");
    }
    if (!(await Electron.clipboard.has("image/png"))) return null;
    for (const item of await Electron.clipboard.read()) {
      if (!item.types.includes("image/png")) continue;
      const blob = await item.getType("image/png");
      if (!(blob instanceof Blob) || blob.size > MAX_IMAGE_BYTES) return null;
      const image = Electron.nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      const thumb = image.resize({ height: 48 }).toDataURL();
      return {
        kind: "image",
        source: "clipboard",
        bytes: blob.size,
        image: blob,
        thumb,
        preview: `Image ${width}×${height}`,
        signature: `i:${width}x${height}:${thumb}`,
      };
    }
    return null;
  };

  const poll = async () => {
    const next = await read().catch(() => null);
    // Switched off while reading: drop it.
    if (!timer || !next || next.signature === lastSignature) return;
    lastSignature = next.signature;
    if (add(next)) onChange(list());
  };

  return {
    list,
    capture(items: ReadonlyArray<DesktopOmnitrixCaptureItem>): DesktopOmnitrixCaptureResult {
      const ids = new Set<string>();
      const addedIds = new Set<string>();
      let bytes = 0;
      let accepted = 0;
      let capacityLimited = false;
      for (const item of items.slice(0, OMNITRIX_MAX_DROP_FILES)) {
        if (!item || typeof item !== "object") continue;
        let entry: Omit<StoredClip, "id" | "copiedAt">;
        if (item.kind === "file") {
          const file = item.file;
          if (
            !file ||
            typeof file.name !== "string" ||
            !file.name.trim() ||
            file.name.length > 255 ||
            /[\\/\u0000-\u001f]/.test(file.name) ||
            typeof file.mimeType !== "string" ||
            file.mimeType.length > 200 ||
            !(file.data instanceof Uint8Array) ||
            file.data.byteLength > OMNITRIX_MAX_DROP_FILE_BYTES
          )
            continue;
          const size = file.data.byteLength;
          let thumb: string | undefined;
          if (file.mimeType.startsWith("image/")) {
            try {
              const img = Electron.nativeImage.createFromBuffer(Buffer.from(file.data));
              if (!img.isEmpty()) thumb = img.resize({ height: 56 }).toDataURL();
            } catch {
              // skip thumbnail if nativeImage cannot decode format
            }
          }
          entry = {
            kind: file.mimeType.startsWith("image/") ? "image" : "file",
            source: "drop",
            name: file.name,
            size,
            ...(thumb ? { thumb } : {}),
            preview: file.name,
            file,
            bytes: size,
            signature: `f:${file.name}:${createHash("sha256").update(file.data).digest("hex")}`,
          };
        } else {
          if (
            (item.kind !== "text" && item.kind !== "link") ||
            typeof item.text !== "string" ||
            !item.text.trim() ||
            item.text.length > MAX_TEXT_CHARS ||
            (item.kind === "link" && !/^https?:\/\//i.test(item.text))
          )
            continue;
          entry = textClip(item.text, item.kind, "drop");
        }
        if (bytes + entry.bytes > OMNITRIX_MAX_CLIP_BYTES) continue;
        const saved = add(entry, ids);
        if (!saved) {
          capacityLimited = true;
          continue;
        }
        bytes += entry.bytes;
        accepted += 1;
        ids.add(saved.id);
        if (saved.added) addedIds.add(saved.id);
      }
      if (ids.size > 0) onChange(list());
      return {
        ids: [...ids],
        addedIds: [...addedIds],
        skipped: items.length - accepted,
        ...(capacityLimited ? { capacityLimited: true } : {}),
      };
    },
    captureScreenshot(filePath: string): string | null {
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size === 0 || stat.size > OMNITRIX_MAX_DROP_FILE_BYTES) {
          return null;
        }
        const buf = fs.readFileSync(filePath);
        const name = path.basename(filePath);
        const ext = path.extname(name).toLowerCase();
        const mimeType =
          ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".webp"
              ? "image/webp"
              : ext === ".heic"
                ? "image/heic"
                : ext === ".tiff"
                  ? "image/tiff"
                  : "image/png";
        let thumb: string | undefined;
        let dimLabel = "";
        try {
          const img = Electron.nativeImage.createFromBuffer(buf);
          if (!img.isEmpty()) {
            const { width, height } = img.getSize();
            if (width > 0 && height > 0) dimLabel = ` (${width}×${height})`;
            thumb = img.resize({ height: 56 }).toDataURL();
          }
        } catch {
          // keep clip even if thumbnail decode fails
        }
        const data = new Uint8Array(buf);
        const hash = createHash("sha256").update(data).digest("hex");
        const saved = add({
          kind: "image",
          source: "screenshot",
          name,
          size: data.byteLength,
          ...(thumb ? { thumb } : {}),
          filePath,
          preview: `${name}${dimLabel}`,
          file: { name, mimeType, data },
          bytes: data.byteLength,
          signature: `s:${hash}`,
        });
        if (!saved) return null;
        onChange(list());
        return saved.id;
      } catch {
        return null;
      }
    },
    async readClips(ids: ReadonlyArray<string>): Promise<DesktopOmnitrixClipContents> {
      const files: DesktopOmnitrixFile[] = [];
      const texts: string[] = [];
      for (const id of new Set(ids.slice(0, MAX_CLIPS))) {
        const clip = clips.find((entry) => entry.id === id);
        if (!clip) continue;
        if (clip.file) files.push(clip.file);
        else if (clip.image)
          files.push({
            name: "Clipboard image.png",
            mimeType: "image/png",
            data: new Uint8Array(await clip.image.arrayBuffer()),
          });
        else if (clip.text !== undefined) texts.push(clip.text);
      }
      return { texts, files };
    },
    remove(id: string) {
      const next = clips.filter((clip) => clip.id !== id);
      if (next.length === clips.length) return false;
      clips = next;
      onChange(list());
      return true;
    },
    setEnabled(enabled: boolean) {
      if (enabled && !timer) {
        // Start from whatever is already copied, without recording it.
        let busy = true;
        timer = setInterval(() => {
          if (busy) return;
          busy = true;
          void poll().finally(() => {
            busy = false;
          });
        }, POLL_MS);
        void read()
          .then((current) => {
            lastSignature = current?.signature ?? "";
          })
          .catch(() => undefined)
          .finally(() => {
            busy = false;
          });
      } else if (!enabled && timer) {
        clearInterval(timer);
        timer = null;
        lastSignature = "";
        // Pinned clips are a promise to keep them; dropped files and screenshots are not clipboard history.
        clips = clips.filter(
          (clip) => clip.pinned || clip.source === "drop" || clip.source === "screenshot",
        );
        onChange(list());
      }
    },
    async copy(id: string) {
      const clip = clips.find((entry) => entry.id === id);
      if (!clip || clip.kind === "file") return false;
      const image =
        clip.image ??
        (clip.file
          ? new Blob([new Uint8Array(clip.file.data)], { type: clip.file.mimeType })
          : null);
      if (image) {
        const png = Electron.nativeImage
          .createFromBuffer(Buffer.from(await image.arrayBuffer()))
          .toPNG();
        if (png.byteLength === 0) return false;
        lastSignature = `i:${createHash("sha256").update(png).digest("hex")}`;
        await Electron.clipboard.write([
          new Electron.ClipboardItem({
            "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }),
          }),
        ]);
      } else if (clip.text !== undefined) {
        lastSignature = `t:${clip.text}`;
        await Electron.clipboard.writeText(clip.text);
      }
      return true;
    },
    /** Clears unpinned clips; pinned ones stay. */
    clear() {
      clips = clips.filter((clip) => clip.pinned);
      onChange(list());
    },
    pin(id: string, pinned: boolean) {
      let changed = false;
      clips = clips.map((clip) => {
        if (clip.id !== id || Boolean(clip.pinned) === pinned) return clip;
        changed = true;
        return { ...clip, pinned };
      });
      if (!changed) return;
      clips = clips.toSorted((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
      onChange(list());
    },
  };
}

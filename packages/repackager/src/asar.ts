/**
 * Changes one folder inside an asar archive without unpacking the rest. Packaged T3 Code for Windows
 * runs its server and web app from `resources/server.asar`, whose native files sit beside it in
 * `server.asar.unpacked`; rewriting only the one folder leaves all of that exactly as it was.
 */
import * as fs from "node:fs";
import * as path from "node:path";

interface Entry {
  files?: Record<string, Entry>;
  size?: number;
  offset?: string;
  unpacked?: boolean;
  link?: string;
}

/** Two Chromium pickles, the header's length and then its JSON, followed by every file's bytes. */
function readHeader(archive: number): { header: Entry; dataStart: number } {
  const prefix = readAt(archive, 16, 0);
  const json = readAt(archive, prefix.readUInt32LE(12), 16);
  return { header: JSON.parse(json.toString("utf8")) as Entry, dataStart: 8 + prefix.readUInt32LE(4) };
}

function readAt(file: number, length: number, position: number): Buffer {
  const buffer = Buffer.alloc(length);
  for (let done = 0; done < length; ) {
    const read = fs.readSync(file, buffer, done, length - done, position + done);
    if (read === 0) throw new Error("The app archive ends early. Reinstall T3 Code and try again.");
    done += read;
  }
  return buffer;
}

function find(root: Entry, name: string): Entry | undefined {
  let entry: Entry | undefined = root;
  for (const part of name.split("/")) entry = entry?.files?.[part];
  return entry;
}

/** A file's bytes, or `null` when the archive or the file isn't there. */
export function readAsarFile(archive: string, name: string): Buffer | null {
  if (!fs.existsSync(archive)) return null;
  const file = fs.openSync(archive, "r");
  try {
    const { header, dataStart } = readHeader(file);
    const entry = find(header, name);
    if (!entry || entry.size === undefined) return null;
    if (entry.unpacked) return fs.readFileSync(path.join(`${archive}.unpacked`, ...name.split("/")));
    return readAt(file, entry.size, dataStart + Number(entry.offset));
  } finally {
    fs.closeSync(file);
  }
}

/**
 * Writes `source` as `target` (which may be the same file) with its `directory` replaced by what is
 * in `from`. Unpacked files elsewhere in the archive are still marked as unpacked.
 */
export function replaceAsarDirectory(params: {
  source: string;
  target: string;
  directory: string;
  from: string;
}): void {
  const { source, target, directory, from } = params;
  const next = `${target}.next`;
  const input = fs.openSync(source, "r");
  try {
    const { header, dataStart } = readHeader(input);
    const parts = directory.split("/");
    const name = parts.pop()!;
    const parent = parts.length > 0 ? find(header, parts.join("/")) : header;
    if (!parent?.files?.[name]) throw new Error(`The app archive has no ${directory} folder.`);

    const added = new Map<Entry, string>();
    const tree = (folder: string): Entry => ({
      files: Object.fromEntries(
        fs
          .readdirSync(folder, { withFileTypes: true })
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item): [string, Entry] => {
            const full = path.join(folder, item.name);
            if (item.isDirectory()) return [item.name, tree(full)];
            const entry: Entry = { size: fs.statSync(full).size };
            added.set(entry, full);
            return [item.name, entry];
          }),
      ),
    });
    parent.files[name] = tree(from);

    // Every packed file gets a new place, in the order the header lists them.
    let offset = 0;
    const contents: Array<{ size: number; read: string | number }> = [];
    const place = (entry: Entry) => {
      if (entry.files) return Object.values(entry.files).forEach(place);
      if (entry.unpacked || entry.link !== undefined) return;
      contents.push({ size: entry.size!, read: added.get(entry) ?? dataStart + Number(entry.offset) });
      entry.offset = String(offset);
      offset += entry.size!;
    };
    place(header);

    const json = Buffer.from(JSON.stringify(header), "utf8");
    const padded = Math.ceil(json.length / 4) * 4;
    const head = Buffer.alloc(16 + padded);
    head.writeUInt32LE(4, 0);
    head.writeUInt32LE(8 + padded, 4);
    head.writeUInt32LE(4 + padded, 8);
    head.writeUInt32LE(json.length, 12);
    json.copy(head, 16);

    const output = fs.openSync(next, "w");
    try {
      fs.writeFileSync(output, head);
      for (const { size, read } of contents) {
        if (typeof read === "string") fs.writeFileSync(output, fs.readFileSync(read));
        else fs.writeFileSync(output, readAt(input, size, read));
      }
    } finally {
      fs.closeSync(output);
    }
  } finally {
    fs.closeSync(input);
  }
  moveOver(next, target);
}

/**
 * Puts `from` where `to` is. Windows refuses to rename over a file that something still has open (a
 * writer that has not finished closing it, or a virus scanner), so there it is written over instead.
 */
function moveOver(from: string, to: string): void {
  try {
    fs.renameSync(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") throw error;
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true, maxRetries: 5, retryDelay: 200 });
  }
}

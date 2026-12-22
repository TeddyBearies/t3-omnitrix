// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it, vi } from "vite-plus/test";
import { createClipboardHistory } from "./clipboardHistory.ts";

const clipboardWrites: unknown[] = [];
// What the mocked system clipboard holds: its text and its raw types.
const systemClipboard = {
  text: "",
  types: [] as string[],
  items: [] as Array<{ types: string[]; getType: (type: string) => Promise<string> }>,
};
vi.mock("electron", () => ({
  nativeImage: {
    createFromBuffer: (buf: Buffer) => ({ toPNG: () => buf }),
  },
  ClipboardItem: class MockClipboardItem {
    readonly items: Record<string, Blob>;
    constructor(items: Record<string, Blob>) {
      this.items = items;
    }
  },
  clipboard: {
    has: async (type: string) => systemClipboard.types.includes(type),
    readText: async () => systemClipboard.text,
    read: async () => systemClipboard.items,
    write: async (items: unknown) => {
      clipboardWrites.push(items);
    },
    writeText: async (text: string) => {
      clipboardWrites.push(text);
    },
  },
}));

it("deduplicates intentional captures, shares metadata, and resolves bytes only by selected ID", async () => {
  const broadcast = vi.fn();
  const history = createClipboardHistory(broadcast);
  const file = { name: "notes.md", mimeType: "text/markdown", data: new Uint8Array([65, 66]) };
  const first = history.capture([{ kind: "file", file }]);
  const id = first.ids[0]!;
  expect(first.addedIds).toEqual([id]);
  history.pin(id, true);
  expect(history.capture([{ kind: "file", file }])).toEqual({
    ids: [id],
    addedIds: [],
    skipped: 0,
  });
  expect(broadcast.mock.lastCall?.[0]).toMatchObject([
    { id, pinned: true, source: "drop", size: 2 },
  ]);
  expect(broadcast.mock.lastCall?.[0]?.[0]).not.toHaveProperty("file");
  expect(await history.readClips([id, id, "missing"])).toEqual({ files: [file], texts: [] });
  expect(history.remove(id)).toBe(true);
  expect(await history.readClips([id])).toEqual({ files: [], texts: [] });
});

it("evicts unpinned entries and rejects invalid data without disturbing a pinned clip", () => {
  const history = createClipboardHistory(() => undefined);
  const pinned = history.capture([{ kind: "text", text: "Keep this" }]).ids[0]!;
  history.pin(pinned, true);
  for (let index = 0; index < 22; index += 1)
    history.capture([{ kind: "text", text: String(index) }]);
  expect(history.list()).toHaveLength(20);
  expect(history.list()[0]?.id).toBe(pinned);
  expect(history.capture([{ kind: "link", text: "file:///private.txt" }]).skipped).toBe(1);
});

it("keeps an accepted item when a second item in the same drop cannot fit", async () => {
  const history = createClipboardHistory(() => undefined);
  for (let index = 0; index < 19; index += 1) {
    const id = history.capture([{ kind: "text", text: String(index) }]).ids[0]!;
    history.pin(id, true);
  }
  const capture = history.capture([
    { kind: "text", text: "first" },
    { kind: "text", text: "second" },
  ]);
  expect(capture).toMatchObject({ skipped: 1, capacityLimited: true });
  expect(await history.readClips(capture.ids)).toEqual({ files: [], texts: ["first"] });
});

it("copies captured image clips onto the system clipboard via the desktop bridge", async () => {
  clipboardWrites.length = 0;
  const history = createClipboardHistory(() => undefined);
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const capture = history.capture([
    { kind: "file", file: { name: "shot.png", mimeType: "image/png", data: pngBytes } },
  ]);
  const id = capture.ids[0]!;
  expect(history.list()[0]?.kind).toBe("image");
  expect(await history.copy(id)).toBe(true);
  expect(clipboardWrites).toHaveLength(1);
});

it("never records a copy that a password manager marked as concealed", async () => {
  vi.useFakeTimers();
  try {
    const history = createClipboardHistory(() => undefined);
    history.setEnabled(true);
    await vi.advanceTimersByTimeAsync(0);
    systemClipboard.text = "hunter2";
    systemClipboard.types = [
      "text/plain",
      'electron application/osclipboard;format="org.nspasteboard.ConcealedType"',
    ];
    await vi.advanceTimersByTimeAsync(2_000);
    expect(history.list()).toEqual([]);
    systemClipboard.text = "plain note";
    systemClipboard.types = ["text/plain"];
    await vi.advanceTimersByTimeAsync(2_000);
    expect(history.list().map((clip) => clip.text)).toEqual(["plain note"]);
    history.setEnabled(false);
  } finally {
    vi.useRealTimers();
    systemClipboard.text = "";
    systemClipboard.types = [];
  }
});

it("moves a clip to the top when you copy it again, below pinned clips", async () => {
  const history = createClipboardHistory(() => undefined);
  const [oldest] = history.capture([{ kind: "text", text: "oldest" }]).ids;
  const [pinned] = history.capture([{ kind: "text", text: "pinned" }]).ids;
  history.capture([{ kind: "text", text: "newest" }]);
  history.pin(pinned!, true);
  expect(await history.copy(oldest!)).toBe(true);
  expect(history.list().map((clip) => clip.text)).toEqual(["pinned", "oldest", "newest"]);
});

it("brings back a removed clip or a cleared history with Undo, for a few seconds only", () => {
  vi.useFakeTimers();
  try {
    const history = createClipboardHistory(() => undefined);
    history.capture([{ kind: "text", text: "one" }]);
    const [two] = history.capture([{ kind: "text", text: "two" }]).ids;
    history.capture([{ kind: "text", text: "three" }]);
    history.remove(two!);
    expect(history.restore()).toBe(true);
    expect(history.list().map((clip) => clip.text)).toEqual(["three", "two", "one"]);
    expect(history.restore()).toBe(false);

    history.clear();
    expect(history.list()).toEqual([]);
    expect(history.restore()).toBe(true);
    expect(history.list().map((clip) => clip.text)).toEqual(["three", "two", "one"]);

    history.clear();
    vi.advanceTimersByTime(10_000);
    expect(history.restore()).toBe(false);
    expect(history.list()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("records files copied in Finder as file clips instead of their names", async () => {
  vi.useFakeTimers();
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), "clips-"));
  try {
    const filePath = NodePath.join(dir, "notes.md");
    NodeFS.writeFileSync(filePath, "# Notes");
    const history = createClipboardHistory(() => undefined);
    history.setEnabled(true);
    await vi.advanceTimersByTimeAsync(0);
    const uris = `${NodeURL.pathToFileURL(filePath).href}\n${NodeURL.pathToFileURL(dir).href}`;
    systemClipboard.text = "notes.md";
    systemClipboard.types = ["text/plain", "text/uri-list"];
    systemClipboard.items = [{ types: ["text/uri-list"], getType: async () => uris }];
    await vi.advanceTimersByTimeAsync(2_000);
    expect(history.list()).toMatchObject([
      { kind: "file", source: "clipboard", name: "notes.md", size: 7 },
    ]);
    const [id] = history.list().map((clip) => clip.id);
    expect(await history.readClips([id!])).toEqual({
      texts: [],
      files: [
        {
          name: "notes.md",
          mimeType: "text/markdown",
          data: new Uint8Array(Buffer.from("# Notes")),
        },
      ],
    });
    history.setEnabled(false);
  } finally {
    vi.useRealTimers();
    NodeFS.rmSync(dir, { recursive: true, force: true });
    systemClipboard.text = "";
    systemClipboard.types = [];
    systemClipboard.items = [];
  }
});

it("saves clips to disk and brings them back, pins and files included", async () => {
  const dir = NodeFS.mkdtempSync(
    NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), "clip-store-"),
  );
  try {
    const first = createClipboardHistory(() => undefined, { storeDir: dir });
    const file = { name: "notes.md", mimeType: "text/markdown", data: new Uint8Array([65, 66]) };
    const [fileId] = first.capture([{ kind: "file", file }]).ids;
    const [textId] = first.capture([{ kind: "text", text: "keep me" }]).ids;
    first.pin(fileId!, true);
    await first.stop();
    expect(NodeFS.statSync(dir).mode & 0o777).toBe(0o700);

    const second = createClipboardHistory(() => undefined, { storeDir: dir });
    expect(second.list()).toEqual(first.list());
    expect(await second.readClips([fileId!, textId!])).toEqual({
      files: [file],
      texts: ["keep me"],
    });
    const [next] = second.capture([{ kind: "text", text: "new" }]).ids;
    expect([fileId, textId]).not.toContain(next);

    // Removing a file clip deletes its saved bytes too.
    second.remove(fileId!);
    await second.stop();
    const blobs = NodeFS.readdirSync(dir).filter((name) => /^[a-f0-9]{64}$/.test(name));
    expect(blobs).toEqual([]);
    expect(
      createClipboardHistory(() => undefined, { storeDir: dir })
        .list()
        .map((c) => c.text),
    ).toEqual(["new", "keep me"]);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

it("starts empty when the saved clips file is damaged", () => {
  const dir = NodeFS.mkdtempSync(
    NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), "clip-store-"),
  );
  try {
    NodeFS.writeFileSync(NodePath.join(dir, "clips.json"), "{not json");
    expect(createClipboardHistory(() => undefined, { storeDir: dir }).list()).toEqual([]);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

import { expect, it, vi } from "vite-plus/test";
import { createClipboardHistory } from "./clipboardHistory.ts";

const clipboardWrites: unknown[] = [];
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

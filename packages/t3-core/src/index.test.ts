import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertTokenSafeOrigin,
  MAX_ATTACHMENT_BYTES,
  modelLabel,
  T3Client,
  validateAttachmentFile,
  waitingThreads,
  type RpcConnection,
  type ShellSnapshot,
} from "./index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("@t3-omnitrix/t3-core", () => {
  it("allows loopback, https, and tailscale origins while blocking plaintext remote hosts", () => {
    expect(assertTokenSafeOrigin("http://127.0.0.1:3773/")).toBe("http://127.0.0.1:3773");
    expect(assertTokenSafeOrigin("http://localhost:3773")).toBe("http://localhost:3773");
    expect(assertTokenSafeOrigin("https://dev.example.com")).toBe("https://dev.example.com");
    expect(assertTokenSafeOrigin("http://my-mac.tail123.ts.net:3773")).toBe(
      "http://my-mac.tail123.ts.net:3773",
    );
    expect(() => assertTokenSafeOrigin("http://192.168.1.20:3773")).toThrow();
  });

  it("prioritizes threads with pending requests in waitingThreads", () => {
    const snap: ShellSnapshot = {
      snapshotSequence: 1,
      updatedAt: "2026-12-11T00:00:00.000Z",
      projects: [],
      threads: [
        {
          id: "t1",
          projectId: "p1",
          title: "Normal idle",
          modelSelection: null,
          runtimeMode: "auto",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          latestTurn: {
            turnId: "1",
            state: "completed",
            requestedAt: "2026-12-11T01:00:00Z",
            startedAt: null,
            completedAt: null,
          },
          createdAt: "2026-12-11T01:00:00Z",
          updatedAt: "2026-12-11T01:00:00Z",
          archivedAt: null,
          settledAt: null,
          snoozedUntil: null,
          deletedAt: null,
          pendingRequestCount: 0,
          session: null,
        },
        {
          id: "t2",
          projectId: "p1",
          title: "Needs approval",
          modelSelection: null,
          runtimeMode: "auto",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          latestTurn: {
            turnId: "2",
            state: "completed",
            requestedAt: "2026-12-11T00:30:00Z",
            startedAt: null,
            completedAt: null,
          },
          createdAt: "2026-12-11T00:30:00Z",
          updatedAt: "2026-12-11T00:30:00Z",
          archivedAt: null,
          settledAt: null,
          snoozedUntil: null,
          deletedAt: null,
          pendingRequestCount: 1,
          session: null,
        },
      ],
    };
    const ordered = waitingThreads(snap);
    expect(ordered[0]?.id).toBe("t2");
  });

  it("formats model labels cleanly", () => {
    expect(
      modelLabel({
        instanceId: "claudeAgent",
        model: "claude-sonnet-4-5",
        options: [{ id: "effort", value: "high" }],
      }),
    ).toBe("Claude · Sonnet 4.5 · high");
  });

  it("validates attachment bytes and MIME types before upload", () => {
    expect(() =>
      validateAttachmentFile({
        type: "image",
        name: "empty.png",
        mimeType: "image/png",
        bytes: new Uint8Array(0),
      }),
    ).toThrow(/empty/i);

    expect(() =>
      validateAttachmentFile({
        type: "image",
        name: "huge.png",
        mimeType: "image/png",
        bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
      }),
    ).toThrow(/too large/i);

    expect(() =>
      validateAttachmentFile({
        type: "image",
        name: "bad.bmp",
        mimeType: "image/bmp",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).toThrow(/Unsupported image type/i);
  });

  it("uploads attachment bytes and launches a thread with attachments", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const calls: Array<{ tag: string; payload: unknown }> = [];
    const fakeRpc: RpcConnection = {
      call: async <T,>(tag: string, payload: unknown) => {
        calls.push({ tag, payload });
        if (tag === "attachments.createUploadUrl") {
          return { attachmentId: "att-123", relativeUrl: "/api/attachments/upload/att-123" } as T;
        }
        if (tag === "orchestration.launchThread") {
          return { threadId: "thr-999" } as T;
        }
        return {} as T;
      },
      close: vi.fn(),
      onPush: () => () => {},
      isClosed: false,
    };

    const client = new T3Client({
      id: "local",
      origin: "http://127.0.0.1:3773",
      token: "test-token",
    });
    vi.spyOn(client, "openRpc").mockResolvedValue(fakeRpc);

    const threadId = await client.launchThreadWithFiles(
      {
        projectId: "proj-1",
        title: "Fix screenshot bug",
        prompt: "What is wrong here?",
        modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-5" },
        runtimeMode: "auto",
        workspace: { type: "root" },
      },
      [
        {
          type: "image",
          name: "shot.png",
          mimeType: "image/png",
          bytes: new Uint8Array([137, 80, 78, 71]),
        },
      ],
    );

    expect(threadId).toBe("thr-999");
    expect(calls[0]?.tag).toBe("attachments.createUploadUrl");
    expect(calls[1]?.tag).toBe("orchestration.launchThread");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:3773/api/attachments/upload/att-123",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("dispatches reply, approval, stop, and archive commands over RPC", async () => {
    const calls: Array<{ tag: string; payload: Record<string, unknown> }> = [];
    const fakeRpc: RpcConnection = {
      call: async <T,>(tag: string, payload: unknown) => {
        calls.push({ tag, payload: payload as Record<string, unknown> });
        return {} as T;
      },
      close: vi.fn(),
      onPush: () => () => {},
      isClosed: false,
    };

    const client = new T3Client({
      id: "local",
      origin: "http://127.0.0.1:3773",
      token: "test-token",
    });
    vi.spyOn(client, "openRpc").mockResolvedValue(fakeRpc);

    await client.replyToThread({ threadId: "t1", text: "Looks good" });
    await client.respondToApproval({ threadId: "t1", requestId: "req-1", decision: "accept" });
    await client.stopThread("t1");
    await client.archiveThread("t1");

    expect(calls.map((c) => c.tag)).toEqual([
      "orchestration.dispatchCommand",
      "orchestration.dispatchCommand",
      "orchestration.forceStopThread",
      "orchestration.dispatchCommand",
    ]);
    expect(calls[0]?.payload.type).toBe("message.dispatch");
    expect(calls[1]?.payload.type).toBe("runtime-request.respond");
    expect(calls[3]?.payload.type).toBe("thread.archive");
  });
});

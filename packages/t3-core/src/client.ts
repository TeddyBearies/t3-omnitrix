import type { OmnitrixServerConfig, PartialServerConfigPatch } from "@t3-omnitrix/config";
import type { ModelSelection, RuntimeMode, ThreadEnvMode } from "./models.js";
import { assertTokenSafeOrigin, openEffectRpc, type RpcConnection, T3Error } from "./protocol.js";

export interface T3ServerEndpoint {
  id: string;
  label?: string;
  origin: string;
  token: string;
}

export interface Project {
  id: string;
  title: string;
  workspaceRoot: string;
  defaultModelSelection: ModelSelection | null;
  defaultThreadEnvMode: ThreadEnvMode | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface LatestTurn {
  turnId: string;
  state: "running" | "interrupted" | "completed" | "error";
  requestedAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface Thread {
  id: string;
  projectId: string;
  title: string;
  modelSelection: ModelSelection | null;
  runtimeMode: RuntimeMode;
  interactionMode: "default" | "plan";
  branch: string | null;
  worktreePath: string | null;
  latestTurn: LatestTurn | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  settledAt: string | null;
  snoozedUntil: string | null;
  deletedAt: string | null;
  pinned?: boolean;
  pendingRequestCount?: number;
  pendingRuntimeRequest?: {
    id: string;
    kind: string;
    createdAt: string;
  } | null;
  session: {
    status: string;
    activeTurnId: string | null;
    lastError: string | null;
  } | null;
  status?: string;
  activeRunId?: string | null;
  lastError?: string | null;
}

export interface ShellSnapshot {
  snapshotSequence: number;
  projects: Project[];
  threads: Thread[];
  updatedAt: string;
}

export interface EnvironmentDescriptor {
  environmentId?: string;
  label?: string;
  serverVersion?: string;
  orchestrationProtocolVersion?: number;
}

export interface UploadedAttachment {
  type: "image" | "file";
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface LaunchThreadInput {
  projectId: string;
  title: string;
  prompt: string;
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  interactionMode?: "default" | "plan";
  workspace:
    | { type: "root" }
    | {
        type: "worktree";
        baseRef: string;
        branch: string;
        startFromOrigin: boolean;
      };
  attachments?: UploadedAttachment[];
}

export interface ReplyToThreadInput {
  threadId: string;
  text: string;
  attachments?: UploadedAttachment[];
  modelSelection?: ModelSelection;
}

export interface ThreadProjectionTurnItem {
  id: string;
  type: string;
  text?: string;
  detail?: string;
  summary?: string;
  createdAt?: string;
}

export interface ThreadProjection {
  thread: Thread;
  turnItems?: ThreadProjectionTurnItem[];
  pendingRequests?: Array<{
    requestId?: string;
    id?: string;
    kind?: string;
    detail?: string;
    reason?: string;
  }>;
}

export interface ProviderModelEntry {
  slug: string;
  name?: string;
}

export interface ProviderInstanceEntry {
  instanceId: string;
  driver: string;
  displayName?: string;
  enabled?: boolean;
  models?: ProviderModelEntry[];
}

export interface ServerConfigSnapshot {
  providers?: ProviderInstanceEntry[];
  settings?: Record<string, unknown>;
}

export interface PullRequestListEntry {
  number: number;
  title: string;
  repository: string;
  url: string;
  state?: string;
  checksState?: string;
  reviewDecision?: string | null;
  updatedAt?: string;
}

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const PROTOCOL_HEADER = "x-t3-orchestration-protocol";

export function normalizeThread(thread: Thread): Thread {
  const pendingCount =
    thread.pendingRequestCount ?? (thread.pendingRuntimeRequest ? 1 : 0);
  if (thread.latestTurn != null || thread.status === undefined) {
    return { ...thread, pendingRequestCount: pendingCount };
  }
  const state: LatestTurn["state"] | null =
    thread.activeRunId || thread.status === "running"
      ? "running"
      : thread.status === "failed" || thread.status === "error"
        ? "error"
        : thread.status === "interrupted"
          ? "interrupted"
          : thread.status === "completed"
            ? "completed"
            : null;
  return {
    ...thread,
    pendingRequestCount: pendingCount,
    latestTurn: state
      ? {
          turnId: thread.activeRunId ?? "",
          state,
          requestedAt: thread.updatedAt,
          startedAt: null,
          completedAt: null,
        }
      : null,
    session: thread.lastError
      ? { status: "error", activeTurnId: null, lastError: thread.lastError }
      : null,
  };
}

export function threadTimestamp(thread: Thread): number {
  return new Date(thread.updatedAt ?? thread.createdAt).getTime();
}

export function activeThreads(snapshot: ShellSnapshot): Thread[] {
  return snapshot.threads.filter(
    (t) => !t.deletedAt && !t.archivedAt && !t.settledAt && !t.snoozedUntil,
  );
}

export function runningThreads(snapshot: ShellSnapshot): Thread[] {
  return activeThreads(snapshot)
    .filter((t) => t.latestTurn?.state === "running")
    .sort((a, b) => threadTimestamp(b) - threadTimestamp(a));
}

export function waitingThreads(snapshot: ShellSnapshot): Thread[] {
  return activeThreads(snapshot)
    .filter((t) => t.latestTurn?.state !== "running")
    .sort((a, b) => {
      const aPri = (a.pendingRequestCount ?? 0) > 0 ? 2 : a.latestTurn?.state === "error" ? 1 : 0;
      const bPri = (b.pendingRequestCount ?? 0) > 0 ? 2 : b.latestTurn?.state === "error" ? 1 : 0;
      if (aPri !== bPri) return bPri - aPri;
      return threadTimestamp(b) - threadTimestamp(a);
    });
}

export function liveProjects(snapshot: ShellSnapshot): Project[] {
  const lastActivity = new Map<string, number>();
  for (const t of snapshot.threads) {
    const ts = threadTimestamp(t);
    if (ts > (lastActivity.get(t.projectId) ?? 0)) lastActivity.set(t.projectId, ts);
  }
  return snapshot.projects
    .filter((p) => !p.deletedAt)
    .sort((a, b) => (lastActivity.get(b.id) ?? 0) - (lastActivity.get(a.id) ?? 0));
}

export function validateAttachmentFile(file: {
  type: "image" | "file";
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}): void {
  if (file.bytes.byteLength === 0) {
    throw new T3Error("http", `Attachment ${file.name} is empty.`);
  }
  if (file.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    const mb = (file.bytes.byteLength / (1024 * 1024)).toFixed(1);
    throw new T3Error("http", `Attachment ${file.name} is too large (${mb} MB, max 20 MB).`);
  }
  if (file.type === "image" && !ALLOWED_IMAGE_MIMES.has(file.mimeType.toLowerCase())) {
    throw new T3Error("http", `Unsupported image type: ${file.mimeType}. Use PNG, JPEG, WebP, or GIF.`);
  }
}

function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class T3Client {
  private descriptorCache: Promise<EnvironmentDescriptor> | null = null;
  private readonly safeOrigin: string;

  constructor(private readonly endpoint: T3ServerEndpoint) {
    this.safeOrigin = assertTokenSafeOrigin(endpoint.origin);
  }

  get origin(): string {
    return this.safeOrigin;
  }

  async getDescriptor(): Promise<EnvironmentDescriptor> {
    if (!this.descriptorCache) {
      this.descriptorCache = this.http<EnvironmentDescriptor>(
        "/.well-known/t3/environment",
        undefined,
        false,
      ).catch((err) => {
        this.descriptorCache = null;
        throw err;
      });
    }
    return this.descriptorCache;
  }

  async getProtocolVersion(): Promise<number> {
    return (await this.getDescriptor()).orchestrationProtocolVersion ?? 1;
  }

  private async http<T>(
    path: string,
    init?: RequestInit,
    versioned = true,
  ): Promise<T> {
    const version = versioned ? await this.getProtocolVersion() : 1;
    let response: Response;
    try {
      response = await fetch(`${this.safeOrigin}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.endpoint.token}`,
          "Content-Type": "application/json",
          ...(version >= 2 ? { [PROTOCOL_HEADER]: String(version) } : {}),
          ...(init?.headers ?? {}),
        },
        signal: init?.signal ?? AbortSignal.timeout(15_000),
      });
    } catch {
      throw new T3Error("unreachable", `Cannot reach T3 Code server at ${this.safeOrigin}.`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new T3Error("unauthorized", `T3 Code at ${this.safeOrigin} rejected the access token.`);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new T3Error("http", `T3 Code returned ${response.status}: ${text.slice(0, 200)}`);
    }
    return (await response.json()) as T;
  }

  async getShell(): Promise<ShellSnapshot> {
    const raw = await this.http<ShellSnapshot>("/api/orchestration/shell");
    return { ...raw, threads: raw.threads.map(normalizeThread) };
  }

  async openRpc(): Promise<RpcConnection> {
    const version = await this.getProtocolVersion();
    const { ticket } = await this.http<{ ticket: string }>("/api/auth/websocket-ticket", {
      method: "POST",
    });
    const url = new URL(this.safeOrigin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/ws";
    url.search = new URLSearchParams({
      orchestrationProtocol: String(version),
      wsTicket: ticket,
    }).toString();
    return openEffectRpc(url.toString());
  }

  async withRpc<T>(fn: (rpc: RpcConnection) => Promise<T>): Promise<T> {
    const rpc = await this.openRpc();
    try {
      return await fn(rpc);
    } finally {
      rpc.close();
    }
  }

  async getServerConfig(): Promise<ServerConfigSnapshot> {
    return this.withRpc((rpc) => rpc.call<ServerConfigSnapshot>("server.getConfig", {}));
  }

  async getThreadProjection(threadId: string): Promise<ThreadProjection> {
    return this.withRpc((rpc) =>
      rpc.call<ThreadProjection>("orchestration.getThreadProjection", { threadId }),
    );
  }

  async launchThread(input: LaunchThreadInput): Promise<string> {
    return this.withRpc(async (rpc) => {
      const result = await rpc.call<{ threadId: string }>(
        "orchestration.launchThread",
        {
          commandId: randomId(),
          threadId: randomId(),
          projectId: input.projectId,
          title: input.title,
          generateTitle: false,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode ?? "default",
          workspaceStrategy: input.workspace,
          initialMessage: {
            messageId: randomId(),
            text: input.prompt,
            attachments: input.attachments ?? [],
          },
        },
        120_000,
      );
      return result.threadId;
    });
  }

  async launchThreadWithFiles(
    input: Omit<LaunchThreadInput, "attachments">,
    files: ReadonlyArray<{ type: "image" | "file"; name: string; mimeType: string; bytes: Uint8Array }>,
  ): Promise<string> {
    for (const f of files) validateAttachmentFile(f);
    return this.withRpc(async (rpc) => {
      const uploaded: UploadedAttachment[] = [];
      for (const f of files) {
        uploaded.push(await this.uploadAttachmentBytes(rpc, f));
      }
      const result = await rpc.call<{ threadId: string }>(
        "orchestration.launchThread",
        {
          commandId: randomId(),
          threadId: randomId(),
          projectId: input.projectId,
          title: input.title,
          generateTitle: false,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode ?? "default",
          workspaceStrategy: input.workspace,
          initialMessage: {
            messageId: randomId(),
            text: input.prompt,
            attachments: uploaded,
          },
        },
        120_000,
      );
      return result.threadId;
    });
  }

  async replyToThread(input: ReplyToThreadInput): Promise<void> {
    await this.withRpc(async (rpc) => {
      await rpc.call("orchestration.dispatchCommand", {
        type: "message.dispatch",
        commandId: randomId(),
        createdBy: "user",
        creationSource: "web",
        threadId: input.threadId,
        messageId: randomId(),
        text: input.text,
        attachments: input.attachments ?? [],
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        dispatchMode: { type: "start_immediately" },
      });
    });
  }

  async replyToThreadWithFiles(
    input: Omit<ReplyToThreadInput, "attachments">,
    files: ReadonlyArray<{ type: "image" | "file"; name: string; mimeType: string; bytes: Uint8Array }>,
  ): Promise<void> {
    for (const f of files) validateAttachmentFile(f);
    await this.withRpc(async (rpc) => {
      const uploaded: UploadedAttachment[] = [];
      for (const f of files) {
        uploaded.push(await this.uploadAttachmentBytes(rpc, f));
      }
      await rpc.call("orchestration.dispatchCommand", {
        type: "message.dispatch",
        commandId: randomId(),
        createdBy: "user",
        creationSource: "web",
        threadId: input.threadId,
        messageId: randomId(),
        text: input.text,
        attachments: uploaded,
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        dispatchMode: { type: "start_immediately" },
      });
    });
  }

  async respondToApproval(input: {
    threadId: string;
    requestId: string;
    decision: "accept" | "acceptForSession" | "decline" | "cancel";
    feedback?: string;
  }): Promise<void> {
    await this.withRpc(async (rpc) => {
      await rpc.call("orchestration.dispatchCommand", {
        type: "runtime-request.respond",
        commandId: randomId(),
        threadId: input.threadId,
        requestId: input.requestId,
        decision: input.decision,
        ...(input.feedback ? { feedback: input.feedback } : {}),
      });
    });
  }

  async stopThread(threadId: string): Promise<void> {
    await this.withRpc(async (rpc) => {
      await rpc.call("orchestration.forceStopThread", { threadId });
    });
  }

  async archiveThread(threadId: string): Promise<void> {
    await this.withRpc(async (rpc) => {
      await rpc.call("orchestration.dispatchCommand", {
        type: "thread.archive",
        commandId: randomId(),
        threadId,
      });
    });
  }

  async listPullRequests(): Promise<PullRequestListEntry[]> {
    try {
      const res = await this.withRpc((rpc) =>
        rpc.call<{ entries?: PullRequestListEntry[]; pullRequests?: PullRequestListEntry[] }>(
          "pullRequests.list",
          { state: "open" },
        ),
      );
      return res.entries ?? res.pullRequests ?? [];
    } catch {
      return [];
    }
  }

  async uploadAttachmentBytes(
    rpc: RpcConnection,
    file: { type: "image" | "file"; name: string; mimeType: string; bytes: Uint8Array },
  ): Promise<UploadedAttachment> {
    validateAttachmentFile(file);
    const slot = await rpc.call<{ attachmentId: string; relativeUrl: string }>(
      "attachments.createUploadUrl",
      {
        type: file.type,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.bytes.byteLength,
      },
    );
    const res = await fetch(`${this.safeOrigin}${slot.relativeUrl}`, {
      method: "POST",
      headers: { "Content-Type": file.mimeType },
      body: file.bytes as unknown as BodyInit,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new T3Error("http", `Uploading ${file.name} failed (${res.status}).`);
    }
    return {
      type: file.type,
      id: slot.attachmentId,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.bytes.byteLength,
    };
  }

  async getOmnitrixConfig(): Promise<OmnitrixServerConfig> {
    return this.withRpc((rpc) => rpc.call<OmnitrixServerConfig>("server.omnitrixConfigGet", {}));
  }

  async updateOmnitrixConfig(patch: PartialServerConfigPatch): Promise<OmnitrixServerConfig> {
    return this.withRpc((rpc) =>
      rpc.call<OmnitrixServerConfig>("server.omnitrixConfigUpdate", { patch }),
    );
  }
}

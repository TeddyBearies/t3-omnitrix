export type T3ErrorKind = "unreachable" | "unauthorized" | "http" | "insecure-origin";

export class T3Error extends Error {
  constructor(
    readonly kind: T3ErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "T3Error";
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isTailnetHost(hostname: string): boolean {
  return hostname.toLowerCase().endsWith(".ts.net");
}

/**
 * Bearer tokens are long-lived credentials, so they only ever travel to loopback,
 * over HTTPS, or inside a Tailscale MagicDNS tailnet (*.ts.net).
 */
export function assertTokenSafeOrigin(origin: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new T3Error("insecure-origin", `"${origin}" is not a valid T3 server origin.`);
  }
  if (
    url.protocol === "https:" ||
    LOOPBACK_HOSTS.has(url.hostname) ||
    isTailnetHost(url.hostname)
  ) {
    return url.origin;
  }
  throw new T3Error(
    "insecure-origin",
    `Refusing to send a T3 access token to ${url.origin} over plain HTTP. Use https://, loopback, or a Tailscale MagicDNS (*.ts.net) host.`,
  );
}

export interface RpcConnection {
  call<T>(tag: string, payload: unknown, timeoutMs?: number): Promise<T>;
  onPush(listener: (message: unknown) => void): () => void;
  close(): void;
  readonly isClosed: boolean;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export function describeEffectCause(cause: unknown): string {
  const parts: string[] = [];
  const entries = Array.isArray(cause) ? cause : [cause];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const { error, defect } = entry as { error?: unknown; defect?: unknown };
    const detail = error ?? defect;
    if (detail && typeof detail === "object") {
      const { message, detail: innerDetail, _tag } = detail as {
        message?: string;
        detail?: string;
        _tag?: string;
      };
      parts.push(message ?? innerDetail ?? _tag ?? JSON.stringify(detail));
    } else if (detail !== undefined) {
      parts.push(String(detail));
    }
  }
  return parts.join("; ") || "The T3 Code server rejected the request.";
}

export function openEffectRpc(
  url: string,
  openTimeoutMs = 10_000,
): Promise<RpcConnection> {
  return new Promise((resolveOpen, rejectOpen) => {
    const socket = new WebSocket(url);
    const pending = new Map<string, PendingRequest>();
    const pushListeners = new Set<(msg: unknown) => void>();
    let nextId = 1;
    let opened = false;
    let closed = false;

    const failAll = (error: Error) => {
      for (const entry of pending.values()) entry.reject(error);
      pending.clear();
    };

    const openTimer = setTimeout(() => {
      if (!opened) {
        socket.close();
        rejectOpen(new T3Error("unreachable", "Timed out opening the T3 Code WebSocket."));
      }
    }, openTimeoutMs);

    const handleFrame = (message: unknown) => {
      if (!message || typeof message !== "object") return;
      const frame = message as {
        _tag?: string;
        requestId?: string;
        exit?: { _tag?: string; value?: unknown; cause?: unknown };
      };
      if (frame._tag === "Ping") {
        socket.send(JSON.stringify({ _tag: "Pong" }));
        return;
      }
      if (frame._tag === "Exit" && frame.requestId !== undefined && frame.exit) {
        const entry = pending.get(String(frame.requestId));
        if (!entry) return;
        pending.delete(String(frame.requestId));
        if (frame.exit._tag === "Success") {
          entry.resolve(frame.exit.value);
        } else {
          entry.reject(new Error(describeEffectCause(frame.exit.cause)));
        }
        return;
      }
      // Forward streaming chunks / server push events to listeners
      for (const listener of pushListeners) {
        try {
          listener(message);
        } catch {
          // isolate listener errors
        }
      }
    };

    socket.onopen = () => {
      opened = true;
      clearTimeout(openTimer);
      resolveOpen({
        get isClosed() {
          return closed;
        },
        call: <T>(tag: string, payload: unknown, timeoutMs = 60_000) =>
          new Promise<T>((resolve, reject) => {
            if (closed) {
              reject(new T3Error("unreachable", "The T3 Code WebSocket is closed."));
              return;
            }
            const id = String(nextId++);
            const timer = setTimeout(() => {
              pending.delete(id);
              reject(new Error(`T3 Code RPC "${tag}" timed out after ${timeoutMs}ms.`));
            }, timeoutMs);
            pending.set(id, {
              resolve: (val) => {
                clearTimeout(timer);
                resolve(val as T);
              },
              reject: (err) => {
                clearTimeout(timer);
                reject(err);
              },
            });
            socket.send(
              JSON.stringify({
                _tag: "Request",
                id,
                tag,
                payload,
                headers: [],
              }),
            );
          }),
        onPush: (listener) => {
          pushListeners.add(listener);
          return () => pushListeners.delete(listener);
        },
        close: () => {
          closed = true;
          socket.close();
        },
      });
    };

    socket.onmessage = (event) => {
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        for (const msg of Array.isArray(parsed) ? parsed : [parsed]) {
          handleFrame(msg);
        }
      } catch {
        // ignore unreadable frame
      }
    };

    socket.onerror = () => {
      if (!opened) {
        clearTimeout(openTimer);
        rejectOpen(new T3Error("unreachable", "Could not open the T3 Code WebSocket."));
      }
    };

    socket.onclose = () => {
      closed = true;
      clearTimeout(openTimer);
      if (!opened) {
        rejectOpen(new T3Error("unreachable", "The T3 Code WebSocket closed before opening."));
      }
      failAll(new T3Error("unreachable", "The T3 Code WebSocket closed mid-request."));
    };
  });
}

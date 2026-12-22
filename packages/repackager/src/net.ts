/**
 * A GET that survives the failures an update actually meets: a pooled connection that went stale while
 * a long download held the process, a dropped network, or a 5xx from GitHub.
 */
export async function fetchWithRetry(
  url: string | URL | Request,
  init?: RequestInit,
  opts: { attempts?: number; delayMs?: number; doFetch?: typeof fetch } = {},
): Promise<Response> {
  const attempts = opts.attempts ?? 4;
  const delayMs = opts.delayMs ?? 1000;
  const doFetch = opts.doFetch ?? fetch;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await doFetch(url, init);
      if (res.status < 500 || attempt === attempts) return res;
    } catch (error) {
      if (attempt === attempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
  }
}

import { describe, expect, it } from "vitest";
import { fetchWithRetry } from "./net.js";

const fetchThat = (...outcomes: Array<Response | Error>) => {
  let calls = 0;
  const doFetch = (async () => {
    const next = outcomes[calls++]!;
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { doFetch, calls: () => calls };
};

describe("fetchWithRetry", () => {
  it("retries a dropped connection and a server error", async () => {
    const fake = fetchThat(new Error("socket closed"), new Response("", { status: 503 }), new Response("ok"));
    const res = await fetchWithRetry("https://example.test", undefined, { delayMs: 0, doFetch: fake.doFetch });
    expect(await res.text()).toBe("ok");
    expect(fake.calls()).toBe(3);
  });

  it("returns a 404 at once and throws the real error when every attempt fails", async () => {
    const missing = fetchThat(new Response("", { status: 404 }));
    expect((await fetchWithRetry("https://example.test", undefined, { doFetch: missing.doFetch })).status).toBe(404);
    const down = fetchThat(new Error("first"), new Error("last"));
    await expect(
      fetchWithRetry("https://example.test", undefined, { attempts: 2, delayMs: 0, doFetch: down.doFetch }),
    ).rejects.toThrow("last");
  });
});

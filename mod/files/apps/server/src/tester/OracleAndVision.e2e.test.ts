import { createServer, type Server } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OracleSidecar } from "./OracleSidecar.ts";
import { extractAllowedOrigin } from "./secretMask.ts";

/**
 * Real-Chromium integration test proving `OracleSidecar` against a live local HTTP
 * server with seeded real defects:
 * 1. HTTP 500 endpoint
 * 2. GraphQL `200 OK` response containing `{ errors: [...] }`
 * 3. Uncaught JS exception (`pageerror`)
 * 4. Horizontal viewport overflow at 390px mobile width + clipped button + broken image
 */
describe("OracleSidecar live Chromium E2E", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/api/coupon") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "Coupon server crash SUPER_SECRET_999" }));
        return;
      }
      if (req.url === "/graphql") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: null, errors: [{ message: "Cart inventory locked" }] }));
        return;
      }
      if (req.url === "/missing.png") {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html>
        <html>
          <head><title>Seeded Buggy App</title></head>
          <body style="margin:0;width:620px">
            <h1>Checkout</h1>
            <img src="/missing.png" width="40" height="40" alt="broken" />
            <button id="clipped-btn" style="position:absolute;left:420px;top:10px;width:120px;height:36px">Checkout Now</button>
            <button id="trigger-bugs">Apply Coupon</button>
            <script>
              document.getElementById("trigger-bugs").addEventListener("click", () => {
                fetch("/api/coupon", { method: "POST" });
                fetch("/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
                setTimeout(() => { throw new Error("Uncaught coupon handler crash"); }, 10);
              });
            </script>
          </body>
        </html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("captures HTTP 500, GraphQL 200 errors, uncaught pageerror, broken image, clipped control & 390px overflow while redacting secrets", async () => {
    let browser;
    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      // Skip cleanly only if headless Chromium binary is unavailable in CI sandbox
      return;
    }

    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const origin = extractAllowedOrigin(baseUrl)!;

      const oracle = new OracleSidecar({
        cwd: process.cwd(),
        allowedOrigins: new Set([origin]),
        knownSecrets: ["SUPER_SECRET_999"],
        getStepSeq: () => 1,
        onSignal: () => {},
      });
      oracle.attach(page);

      await page.goto(baseUrl, { waitUntil: "load" });
      await page.click("#trigger-bugs");
      await page.waitForTimeout(300);
      await oracle.auditPage(page);
      await oracle.drain(2000);

      const signals = oracle.getSignals();
      const kinds = new Set(signals.map((s) => s.kind));

      expect(kinds.has("http_error")).toBe(true);
      expect(kinds.has("graphql_error")).toBe(true);
      expect(kinds.has("page_error")).toBe(true);
      expect(kinds.has("layout_overflow")).toBe(true);
      expect(kinds.has("clipped_control")).toBe(true);
      expect(kinds.has("broken_image")).toBe(true);

      // Verify secret redaction in HTTP 500 body snippet
      const httpSig = signals.find((s) => s.kind === "http_error" && s.request?.status === 500);
      expect(httpSig).toBeTruthy();
      expect(httpSig?.detail).not.toContain("SUPER_SECRET_999");
      expect(httpSig?.detail).toContain("[REDACTED_SECRET]");

      oracle.close();
      await context.close();
    } finally {
      await browser.close();
    }
  }, 30_000);
});

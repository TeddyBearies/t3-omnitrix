/**
 * D2: End-to-end Playwright smoke test of the Omnitrix native overlay pages (notch + unified React system dial).
 * Loads the real generated notch HTML and the real built web bundle (`?omnitrix-overlay=dial`) in Chromium
 * via `playwright-core`, exercising opening the notch and dial, clicking a pod, and outside-focus close.
 *
 * Run with: node apps/desktop/src/omnitrix/omnitrixOverlaySmoke.e2e.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { buildNotchOverlayHtml } from "./overlayHtml.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const clientDistDir = path.join(repoRoot, "apps/server/dist/client");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function startStaticClientServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      const rel = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
      const safePath = path.resolve(rootDir, `.${decodeURIComponent(rel)}`);
      if (!safePath.startsWith(rootDir)) {
        res.writeHead(404);
        res.end();
        return;
      }
      const target =
        fs.existsSync(safePath) && fs.statSync(safePath).isFile()
          ? safePath
          : path.join(rootDir, "index.html");
      const ext = path.extname(target);
      res.writeHead(200, { "content-type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(target).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, origin: `http://127.0.0.1:${address.port}` });
    });
  });
}

function installMockOverlayBridge() {
  window.__actions = [];
  window.__dialOpen = false;
  window.__listeners = {};
  const on = (name, fn) => {
    window.__listeners[name] = fn;
    return () => {
      delete window.__listeners[name];
    };
  };
  window.omnitrixOverlay = {
    onState: (fn) => on("state", fn),
    onMeta: (fn) => on("meta", fn),
    onPreviewPeek: (fn) => on("peek", fn),
    onToggleDrawer: (fn) => on("toggleDrawer", fn),
    onConfig: (fn) => on("config", fn),
    onSummonDial: (fn) => on("summonDial", fn),
    onCloseDial: (fn) => on("closeDial", fn),
    onClipboard: (fn) => on("clipboard", fn),
    setDialOpen: (open) => {
      window.__dialOpen = open;
    },
    setMouseInteractive: () => {},
    moveDialWindow: () => {},
    snapDialToEdge: () => {},
    endDialDrag: () => {},
    hideDialWindow: () => {},
    setNotchBounds: () => {},
    setNotchOpen: () => {},
    openQuickChat: () => {},
    dispatchAction: (action) => window.__actions.push(action),
    requestState: () => {},
    setDropActive: () => {},
    captureClips: async () => ({ ids: ["c1"], addedIds: ["c1"], skipped: 0 }),
    readClips: async () => ({ files: [], texts: ["hi"] }),
    updateClip: async () => true,
    attachClips: async (req) => {
      window.__actions.push(req);
      return true;
    },
  };
}

async function run() {
  assert.ok(
    fs.existsSync(path.join(clientDistDir, "index.html")),
    `Expected built client assets at ${clientDistDir}. Run server/web build first.`,
  );
  const { server, origin } = await startStaticClientServer(clientDistDir);
  const browser = await chromium.launch({ headless: true });
  try {
    // 1. Notch overlay smoke: boot, open drawer, inspect row + file count, refresh usage, close.
    const notchPage = await browser.newPage({ viewport: { width: 640, height: 560 } });
    await notchPage.addInitScript(installMockOverlayBridge);
    const notchHtml = buildNotchOverlayHtml({
      isMacNotch: true,
      notchHeight: 32,
      cameraWidth: 185,
      hotkeyLabel: "⌥Space",
    });
    await notchPage.goto(`data:text/html;charset=utf-8,${encodeURIComponent(notchHtml)}`);
    await notchPage.evaluate(() => {
      window.__listeners.config?.({
        notchEnabled: true,
        notchShowUsage: true,
        notchShowPrs: true,
        notchShowClips: true,
        notchFileDrop: true,
      });
      window.__listeners.state?.({
        activeCount: 1,
        waitingCount: 0,
        threads: [],
        notchThreads: [
          {
            id: "t1",
            environmentId: "local",
            projectId: "p1",
            projectName: "Omnitrix",
            title: "Smoke test thread",
            status: "running",
            updatedAt: new Date().toISOString(),
            statusLine: "Editing files",
            changedFileCount: 2,
          },
        ],
        projects: [{ id: "p1", environmentId: "local", name: "Omnitrix", cwd: "/tmp" }],
        usageQuotas: [{ provider: "Codex", label: "5h", remainingPercent: 80 }],
      });
    });

    await notchPage.locator("#notchBand").click();
    await notchPage.locator(".thread-row[data-id='t1']").waitFor({ state: "visible" });
    const subText = await notchPage.locator(".thread-row[data-id='t1'] .thread-sub").textContent();
    assert.ok(subText?.includes("2 files"), `Expected file count on notch row, got: ${subText}`);

    await notchPage.locator('.tab[data-tab="usage"]').click();
    await notchPage.locator('[data-act="refresh-usage"]').click();
    const notchActions = await notchPage.evaluate(() => window.__actions);
    assert.ok(
      notchActions.some((a) => a.type === "refresh-usage" && a.manual === true),
      "Expected notch Refresh button to dispatch manual refresh-usage",
    );
    await notchPage.keyboard.press("Escape");
    const expandedAfterEsc = await notchPage.evaluate(() =>
      document.getElementById("shell")?.classList.contains("expanded"),
    );
    assert.equal(expandedAfterEsc, false, "Expected Escape to close the notch drawer");

    // 2. Unified React System Dial smoke: boot real `?omnitrix-overlay=dial`, verify transparency,
    // open via tap, close via outside-focus signal, summon, and engage locked pod.
    const dialPage = await browser.newPage({ viewport: { width: 430, height: 490 } });
    await dialPage.addInitScript(installMockOverlayBridge);
    await dialPage.goto(`${origin}/?omnitrix-overlay=dial`, { waitUntil: "networkidle" });
    await dialPage.locator('[data-testid="omnitrix-watch-core"]').waitFor({ state: "visible" });

    const bgColor = await dialPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(bgColor, "rgba(0, 0, 0, 0)", `Expected transparent dial body, got: ${bgColor}`);

    await dialPage.evaluate(() => {
      window.__listeners.config?.({
        dialEnabled: true,
        dialPinned: true,
        dialFileDrop: true,
        motionStyle: "minimal",
      });
      window.__listeners.state?.({
        activeCount: 0,
        waitingCount: 0,
        threads: [
          {
            id: "t1",
            environmentId: "local",
            projectId: "p1",
            projectName: "Omnitrix",
            title: "Smoke test thread",
            status: "idle",
            updatedAt: new Date().toISOString(),
          },
        ],
        projects: [{ id: "p1", environmentId: "local", name: "Omnitrix", cwd: "/tmp" }],
        selectedThread: {
          environmentId: "local",
          threadId: "t1",
          title: "Smoke test thread",
          status: "idle",
          messages: [],
        },
        wheelLoadout: {
          activeIds: ["settings", "new-thread", "live-threads", "tools-hub"],
          customSlashActions: [],
          customBranches: [],
          contextOverrides: {},
        },
      });
    });

    await dialPage
      .locator('[data-testid="omnitrix-watch-core"]')
      .dispatchEvent("pointerdown", { button: 0, screenX: 100, screenY: 100 });
    await dialPage
      .locator('[data-testid="omnitrix-watch-core"]')
      .dispatchEvent("pointerup", { button: 0, screenX: 100, screenY: 100 });
    await dialPage.locator('[data-testid="omnitrix-wheel-ring"]').waitFor({ state: "visible" });

    // Verify outside-focus close IPC collapses the dial cleanly.
    await dialPage.evaluate(() => window.__listeners.closeDial?.());
    await dialPage.locator('[data-testid="omnitrix-wheel-ring"]').waitFor({ state: "hidden" });

    // Re-open via summonDial and click the locked Settings pod to fire its action.
    await dialPage.evaluate(() => window.__listeners.summonDial?.());
    await dialPage.locator('[data-testid="omnitrix-wheel-ring"]').waitFor({ state: "visible" });
    await dialPage.locator('[data-testid="omnitrix-wheel-pod"][data-locked="true"]').click();
    const dialActions = await dialPage.evaluate(() => window.__actions);
    assert.ok(
      dialActions.some((a) => a.type === "open-settings"),
      `Expected clicking locked Settings pod to dispatch open-settings, got: ${JSON.stringify(dialActions)}`,
    );
    console.log("Omnitrix overlay Playwright smoke test passed (notch + unified React dial).");
  } finally {
    await browser.close();
    server.close();
  }
}

await run();

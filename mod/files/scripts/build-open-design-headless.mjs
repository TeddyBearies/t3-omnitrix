#!/usr/bin/env node
/**
 * Builds Open Design's GUI-free headless engine and stages it for embedding in T3 Code Projects.app.
 */

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const childProcess = NodeChildProcess;
const crypto = NodeCrypto;
const fs = NodeFS;
const os = NodeOS;
const path = NodePath;
const __filename = NodeURL.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const T3_REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_SOURCE_DIR = path.resolve(T3_REPO_ROOT, "..", "open-design-source");
const DEFAULT_OUT_DIR = path.join(T3_REPO_ROOT, ".open-design-headless");
const CANONICAL_T3_APP =
  [
    process.env.T3_APP_PATH,
    path.join(os.homedir(), "Applications", "T3 Omnitrix.app"),
    "/Applications/T3 Omnitrix.app",
    "/Applications/T3 Code.app",
    "/Applications/T3 Code (Beta).app",
    path.join(os.homedir(), "Applications", "T3 Code.app"),
  ].find((candidate) => candidate && fs.existsSync(candidate)) ?? "/Applications/T3 Code.app";
const CANONICAL_T3_ELECTRON_BIN =
  [
    path.join(CANONICAL_T3_APP, "Contents/MacOS/T3 Code"),
    path.join(CANONICAL_T3_APP, "Contents/MacOS/T3 Code (Beta)"),
  ].find((candidate) => fs.existsSync(candidate)) ??
  path.join(CANONICAL_T3_APP, "Contents/MacOS/T3 Code");
const LEGACY_OD_APP_BIN_DIR = "/Applications/Open Design.app/Contents/Resources/open-design/bin";

const BUILDER_SCHEMA_VERSION = 1;

const DAEMON_RUNTIME_EXTERNALS = [
  "@ffmpeg-installer/ffmpeg",
  "better-sqlite3",
  "blake3-wasm",
  "fsevents",
  "gsap",
  "hyperframes",
  "node-pty",
  "sharp",
];

const FORBIDDEN_GUI_INPUT_MARKERS = [
  "/apps/web/",
  "/apps/desktop/",
  "/apps/packaged/",
  "/apps/closure/",
  "/node_modules/@open-design/web/",
  "/node_modules/@open-design/desktop/",
  "/node_modules/@open-design/packaged/",
  "/node_modules/electron/",
  "/node_modules/next/",
  "/node_modules/react/",
  "/node_modules/react-dom/",
];

const BUNDLED_RESOURCE_TREES = [
  { from: "skills", to: "skills" },
  { from: "design-templates", to: "design-templates" },
  { from: "design-systems", to: "design-systems" },
  { from: "craft", to: "craft" },
  { from: path.join("plugins", "_official"), to: path.join("plugins", "_official") },
  { from: path.join("plugins", "registry"), to: path.join("plugins", "registry") },
  { from: path.join("assets", "frames"), to: "frames" },
  { from: path.join("assets", "community-pets"), to: "community-pets" },
  { from: "prompt-templates", to: "prompt-templates" },
  { from: path.join("data", "plugin-previews"), to: path.join("data", "plugin-previews") },
];

const ESM_REQUIRE_BANNER =
  'import { createRequire as __odCreateRequire } from "node:module"; const require = __odCreateRequire(import.meta.url);';

function parseArgs(argv) {
  let sourceDir = DEFAULT_SOURCE_DIR;
  let outDir = DEFAULT_OUT_DIR;
  let force = false;
  let checkOnly = false;
  let skipWorkspaceBuild = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--source" && argv[i + 1]) {
      sourceDir = path.resolve(argv[++i]);
    } else if (arg === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--skip-workspace-build") {
      skipWorkspaceBuild = true;
    }
  }
  return { sourceDir, outDir, force, checkOnly, skipWorkspaceBuild };
}

function run(cmd, args, opts = {}) {
  const res = childProcess.spawnSync(cmd, args, {
    cwd: opts.cwd ?? T3_REPO_ROOT,
    encoding: "utf8",
    stdio: opts.stdio ?? "pipe",
    env: { ...process.env, ...opts.env },
  });
  if (opts.check !== false && res.status !== 0) {
    throw new Error(
      `Command failed (${res.status}): ${cmd} ${args.join(" ")}\n${res.stderr || res.stdout || ""}`,
    );
  }
  return res;
}

function detectTargetRuntimeInfo() {
  const electronBin = fs.existsSync(CANONICAL_T3_ELECTRON_BIN) ? CANONICAL_T3_ELECTRON_BIN : null;
  if (electronBin) {
    const res = run(
      electronBin,
      [
        "-e",
        "console.log(JSON.stringify({ node: process.version, modules: process.versions.modules, electron: process.versions.electron, arch: process.arch, platform: process.platform }))",
      ],
      { env: { ELECTRON_RUN_AS_NODE: "1" } },
    );
    const parsed = JSON.parse(res.stdout.trim());
    return { ...parsed, runtimeBin: electronBin, isElectron: true };
  }
  return {
    node: process.version,
    modules: process.versions.modules,
    electron: null,
    arch: os.arch(),
    platform: os.platform(),
    runtimeBin: process.execPath,
    isElectron: false,
  };
}

function computeFingerprint({ sourceDir, targetRuntime }) {
  const headSha =
    run("git", ["rev-parse", "HEAD"], { cwd: sourceDir, check: false }).stdout.trim() || "unknown";
  const builderHash = crypto
    .createHash("sha256")
    .update(fs.readFileSync(__filename))
    .digest("hex")
    .slice(0, 16);
  const pkgJson = JSON.parse(fs.readFileSync(path.join(sourceDir, "package.json"), "utf8"));
  return {
    schemaVersion: BUILDER_SCHEMA_VERSION,
    openDesignVersion: String(pkgJson.version ?? "0.27.3"),
    sourceCommit: headSha,
    builderHash,
    targetElectron: targetRuntime.electron,
    targetNode: targetRuntime.node,
    targetModulesAbi: targetRuntime.modules,
    targetArch: targetRuntime.arch,
  };
}

function fingerprintMatches(outDir, expected) {
  const fpPath = path.join(outDir, ".build-fingerprint.json");
  if (!fs.existsSync(fpPath)) return false;
  if (!fs.existsSync(path.join(outDir, "apps/daemon/dist/t3-od-daemon.mjs"))) return false;
  if (!fs.existsSync(path.join(outDir, "apps/daemon/dist/od-cli.mjs"))) return false;
  try {
    const existing = JSON.parse(fs.readFileSync(fpPath, "utf8"));
    return JSON.stringify(existing) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

/**
 * Generates the GUI-free daemon entrypoint wrapping startDaemonRuntime with headless Chrome CDP export hooks.
 */
function buildHeadlessDaemonEntrySource(daemonDistDir) {
  const startupImport = path.join(daemonDistDir, "daemon-startup.js").replaceAll("\\", "/");
  return `
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import * as crypto from "node:crypto";
import * as childProcess from "node:child_process";
import { startDaemonRuntime } from ${JSON.stringify(startupImport)};

function findChromeBinary() {
  const candidates = [
    process.env.OD_CHROME_BIN,
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function injectBaseHref(html, baseHref) {
  if (!baseHref || /<base\\s/i.test(html)) return html;
  const tag = \`<base href="\${baseHref.replace(/"/g, "&quot;")}">\`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (match) => \`\${match}\${tag}\`);
  }
  return \`<!doctype html><html><head>\${tag}</head><body>\${html}</body></html>\`;
}

async function withCdpPage({ width = 1440, height = 900, html, baseHref }, fn) {
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    throw new Error("Headless Chrome not found. Install Google Chrome or set OD_CHROME_BIN for PDF/PNG/PPTX exports.");
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-od-cdp-"));
  const htmlFile = path.join(userDataDir, "artifact.html");
  fs.writeFileSync(htmlFile, injectBaseHref(html, baseHref), "utf8");

  const child = childProcess.spawn(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--hide-scrollbars",
      "--remote-debugging-port=0",
      \`--user-data-dir=\${userDataDir}\`,
      \`--window-size=\${Math.max(320, Math.round(width))},\${Math.max(240, Math.round(height))}\`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let ws = null;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let stderrBuf = "";
      const timer = setTimeout(() => reject(new Error(\`Timed out waiting for headless Chrome CDP: \${stderrBuf.slice(-400)}\`)), 15_000);
      const onData = (chunk) => {
        stderrBuf += String(chunk);
        const match = /DevTools listening on (ws:\\/\\/[^\\s]+)/.exec(stderrBuf);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      };
      child.stderr?.on("data", onData);
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(\`Headless Chrome exited early (\${code}): \${stderrBuf.slice(-400)}\`));
      });
    });

    const parsedWs = new URL(wsUrl);
    const listRes = await fetch(\`http://\${parsedWs.host}/json/list\`);
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No CDP page target available.");
    }

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", (err) => reject(err), { once: true });
    });

    let nextId = 1;
    const pending = new Map();
    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (typeof msg.id === "number" && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {
        // ignore malformed CDP message
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(\`CDP call \${method} timed out\`));
        }, 60_000);
        pending.set(id, {
          resolve: (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evaluate = async (expression) => {
      const res = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res?.exceptionDetails) {
        throw new Error(res.exceptionDetails.text || "Page evaluation error");
      }
      return res?.result?.value;
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: Math.max(320, Math.round(width)),
      height: Math.max(240, Math.round(height)),
      deviceScaleFactor: 2,
      mobile: false,
    });

    const targetUrl = \`file://\${htmlFile}\`;
    await send("Page.navigate", { url: targetUrl });
    await evaluate(\`new Promise((resolve) => {
      const finish = () => Promise.resolve(document.fonts?.ready).catch(() => {}).then(() => setTimeout(resolve, 180));
      if (document.readyState === "complete") finish();
      else window.addEventListener("load", finish, { once: true });
    })\`);

    return await fn({ send, evaluate, userDataDir });
  } finally {
    try {
      ws?.close();
    } catch {}
    try {
      child.kill("SIGKILL");
    } catch {}
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

function makeTempExportPath(ext) {
  const dir = path.join(os.tmpdir(), "t3-od-exports");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, \`od-\${Date.now()}-\${crypto.randomBytes(4).toString("hex")}.\${ext}\`);
}

function readDomToPptxScript() {
  const resourceRoot = process.env.OD_RESOURCE_ROOT || "";
  const gzPath = path.join(resourceRoot, "dom-to-pptx.bundle.js.gz");
  if (!fs.existsSync(gzPath)) return null;
  return zlib.gunzipSync(fs.readFileSync(gzPath)).toString("utf8");
}

const desktopPdfExporter = async (input) => {
  try {
    const outPath = makeTempExportPath("pdf");
    await withCdpPage(
      {
        width: input.deck ? 1920 : 1440,
        height: input.deck ? 1080 : 900,
        html: input.html,
        baseHref: input.baseHref,
      },
      async ({ send }) => {
        const res = await send("Page.printToPDF", {
          printBackground: true,
          preferCSSPageSize: true,
          landscape: input.deck === true,
          marginTop: 0,
          marginBottom: 0,
          marginLeft: 0,
          marginRight: 0,
        });
        fs.writeFileSync(outPath, Buffer.from(res.data, "base64"));
      },
    );
    return { ok: true, path: outPath };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

const desktopArtifactExporter = async (input) => {
  try {
    const width = input.width ?? (input.deck ? 1920 : 1440);
    const height = input.height ?? (input.deck ? 1080 : 900);
    const isPdf = input.format === "pdf";
    const imageFormat = input.imageFormat === "jpeg" ? "jpeg" : "png";
    const ext = isPdf ? "pdf" : imageFormat === "jpeg" ? "jpg" : "png";
    const outPath = makeTempExportPath(ext);

    await withCdpPage({ width, height, html: input.html, baseHref: input.baseHref }, async ({ send, evaluate }) => {
      if (isPdf) {
        const res = await send("Page.printToPDF", {
          printBackground: true,
          preferCSSPageSize: true,
          landscape: input.deck === true,
          marginTop: 0,
          marginBottom: 0,
          marginLeft: 0,
          marginRight: 0,
        });
        fs.writeFileSync(outPath, Buffer.from(res.data, "base64"));
        return;
      }
      const captureFullPage = input.captureMode !== "first_viewport_thumbnail" && !input.deck;
      if (captureFullPage) {
        const metrics = await evaluate(\`({ w: Math.max(document.documentElement.scrollWidth, \${width}), h: Math.min(16384, Math.max(document.documentElement.scrollHeight, \${height})) })\`);
        if (metrics && metrics.h > height) {
          await send("Emulation.setDeviceMetricsOverride", {
            width: Math.round(metrics.w),
            height: Math.round(metrics.h),
            deviceScaleFactor: 2,
            mobile: false,
          });
        }
      }
      const shot = await send("Page.captureScreenshot", {
        format: imageFormat,
        ...(imageFormat === "jpeg" ? { quality: 92 } : {}),
        captureBeyondViewport: captureFullPage,
      });
      fs.writeFileSync(outPath, Buffer.from(shot.data, "base64"));
    });

    const stat = fs.statSync(outPath);
    return {
      ok: true,
      path: outPath,
      bytes: stat.size,
      mime: isPdf ? "application/pdf" : imageFormat === "jpeg" ? "image/jpeg" : "image/png",
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

const desktopSlideRenderer = async (input) => {
  try {
    const width = input.width ?? 1920;
    const height = input.height ?? 1080;
    const imageFormat = input.pageImageFormat === "jpeg" ? "jpeg" : "png";

    return await withCdpPage({ width, height, html: input.html, baseHref: input.baseHref }, async ({ send, evaluate }) => {
      const slideCount = await evaluate(\`document.querySelectorAll("section.slide, .slide").length\`);
      const isDeck = input.deck === true || (input.deck !== false && slideCount > 0);

      if (input.editable && input.outputDir) {
        const bundleJs = readDomToPptxScript();
        if (bundleJs) {
          await send("Runtime.evaluate", { expression: bundleJs, awaitPromise: false });
          const base64Pptx = await evaluate(\`(async () => {
            const fn = window.domToPptx?.exportToPptx || window.exportToPptx;
            if (typeof fn !== "function") return null;
            const slides = Array.from(document.querySelectorAll("section.slide, .slide"));
            const blob = await fn(slides.length ? slides : [document.body], { returnBlob: true });
            if (!blob) return null;
            const buf = await blob.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let binary = "";
            for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
            return btoa(binary);
          })()\`);
          if (typeof base64Pptx === "string" && base64Pptx.length > 0) {
            fs.mkdirSync(input.outputDir, { recursive: true });
            const pptxFile = path.join(input.outputDir, "deck.pptx");
            fs.writeFileSync(pptxFile, Buffer.from(base64Pptx, "base64"));
            return { ok: true, mode: isDeck ? "deck" : "page", width, height, pptxFile };
          }
        }
      }

      const slidesOut = [];
      const slideFiles = [];
      if (input.outputDir) fs.mkdirSync(input.outputDir, { recursive: true });

      if (isDeck && slideCount > 0) {
        const indices = typeof input.index === "number" ? [input.index] : Array.from({ length: slideCount }, (_, i) => i);
        for (const idx of indices) {
          if (idx < 0 || idx >= slideCount) {
            return { ok: false, errorCode: "SLIDE_INDEX_OUT_OF_RANGE", error: \`Slide index \${idx} out of range\` };
          }
          await evaluate(\`(() => {
            const list = Array.from(document.querySelectorAll("section.slide, .slide"));
            list.forEach((el, i) => {
              el.style.display = i === \${idx} ? "" : "none";
            });
            const target = list[\${idx}];
            if (target) target.scrollIntoView({ behavior: "instant", block: "start" });
          })()\`);
          const shot = await send("Page.captureScreenshot", { format: "png" });
          if (input.outputDir) {
            const file = path.join(input.outputDir, \`slide-\${String(idx + 1).padStart(3, "0")}.png\`);
            fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
            slideFiles.push(file);
          } else {
            slidesOut.push(\`data:image/png;base64,\${shot.data}\`);
          }
        }
        return {
          ok: true,
          mode: "deck",
          width,
          height,
          ...(input.outputDir ? { slideFiles } : { slides: slidesOut }),
        };
      }

      const shot = await send("Page.captureScreenshot", {
        format: imageFormat,
        ...(imageFormat === "jpeg" ? { quality: 92 } : {}),
        captureBeyondViewport: true,
      });
      if (input.outputDir) {
        const ext = imageFormat === "jpeg" ? "jpg" : "png";
        const file = path.join(input.outputDir, \`page-001.\${ext}\`);
        fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
        return { ok: true, mode: "page", width, height, slideFiles: [file] };
      }
      return {
        ok: true,
        mode: "page",
        width,
        height,
        slides: [\`data:image/\${imageFormat};base64,\${shot.data}\`],
      };
    });
  } catch (error) {
    return { ok: false, errorCode: "RENDER_FAILED", error: error instanceof Error ? error.message : String(error) };
  }
};

const desktopFrameRenderer = async (input) => {
  try {
    const fps = input.fps ?? 30;
    fs.mkdirSync(input.outputDir, { recursive: true });
    return await withCdpPage(
      { width: input.width, height: input.height, html: input.html, baseHref: input.baseHref },
      async ({ send, evaluate }) => {
        const meta = await evaluate(\`(async () => {
          const r = window.__odFrameRenderer;
          if (!r || typeof r.ready !== "function" || typeof r.seek !== "function") return null;
          return await r.ready();
        })()\`);
        if (!meta || typeof meta.duration !== "number" || meta.duration <= 0) {
          return { ok: false, errorCode: "INVALID_FRAME_METADATA", error: "Document did not expose valid __odFrameRenderer metadata." };
        }
        const frameCount = Math.max(1, Math.ceil(meta.duration * fps));
        for (let i = 0; i < frameCount; i += 1) {
          const t = i / fps;
          await evaluate(\`window.__odFrameRenderer.seek(\${t}, \${i})\`);
          const shot = await send("Page.captureScreenshot", { format: "png" });
          const file = path.join(input.outputDir, \`frame-\${String(i).padStart(8, "0")}.png\`);
          fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
        }
        return {
          ok: true,
          duration: meta.duration,
          fps,
          frameCount,
          framePattern: path.join(input.outputDir, "frame-%08d.png"),
          width: input.width,
          height: input.height,
        };
      },
    );
  } catch (error) {
    return { ok: false, errorCode: "RENDER_FAILED", error: error instanceof Error ? error.message : String(error) };
  }
};

async function main() {
  const port = Number(process.env.OD_PORT || 0);
  const host = (process.env.OD_BIND_HOST || "127.0.0.1").trim() || "127.0.0.1";
  const handle = await startDaemonRuntime({
    port,
    host,
    openBrowser: false,
    logListening: true,
    desktopPdfExporter,
    desktopArtifactExporter,
    desktopSlideRenderer,
    desktopFrameRenderer,
  });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await handle.stop();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
  process.on("disconnect", () => void shutdown());
}

void main().catch((error) => {
  console.error("[t3-od-daemon] fatal startup error:", error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
`;
}

function assertNoForbiddenGuiInputs(metafile, label) {
  const inputs = Object.keys(metafile?.inputs ?? {}).map((p) => p.replaceAll("\\", "/"));
  const matched = inputs.filter((input) =>
    FORBIDDEN_GUI_INPUT_MARKERS.some((marker) => input.includes(marker)),
  );
  if (matched.length > 0) {
    throw new Error(
      `GUI-exclusion gate FAILED for ${label}: found forbidden GUI inputs:\n  - ${matched.slice(0, 12).join("\n  - ")}`,
    );
  }
}

function stageRuntimeDependencies({ sourceDir, outDir, targetRuntime, openDesignVersion }) {
  const daemonPkg = JSON.parse(
    fs.readFileSync(path.join(sourceDir, "apps/daemon/package.json"), "utf8"),
  );
  const pinnedDeps = {};
  for (const dep of DAEMON_RUNTIME_EXTERNALS) {
    if (dep === "fsevents") continue; // copied directly below (prebuilt universal macOS addon)
    if (dep === "sharp") {
      pinnedDeps[dep] = "0.35.3";
      continue;
    }
    if (dep === "better-sqlite3" && targetRuntime.isElectron) {
      // Electron 44 (V8 14.x / ABI 149) requires better-sqlite3 >=13 for ExternalPointerTypeTag support.
      pinnedDeps[dep] = "13.2.0";
      continue;
    }
    const ver = daemonPkg.dependencies?.[dep];
    if (!ver) {
      throw new Error(`Missing expected daemon dependency "${dep}" in apps/daemon/package.json`);
    }
    pinnedDeps[dep] = ver;
  }

  const stagePkg = {
    name: "t3-open-design-headless-runtime",
    version: openDesignVersion,
    private: true,
    type: "module",
    dependencies: pinnedDeps,
  };
  fs.writeFileSync(path.join(outDir, "package.json"), `${JSON.stringify(stagePkg, null, 2)}\n`);
  fs.writeFileSync(
    path.join(outDir, "apps/daemon/package.json"),
    `${JSON.stringify({ name: "@open-design/daemon", version: openDesignVersion, private: true, type: "module" }, null, 2)}\n`,
  );

  // Apple clang 14 CLT SDKs omit <source_location>, which Electron 44 (V8 13.x) headers include.
  // Provide a tiny standards-compliant fallback include dir via CPLUS_INCLUDE_PATH when absent.
  const shimDir = path.join(os.tmpdir(), "t3-od-cxx-shims");
  fs.mkdirSync(shimDir, { recursive: true });
  const shimHeader = path.join(shimDir, "source_location");
  fs.writeFileSync(
    shimHeader,
    `#pragma once
#include <cstdint>
namespace std {
struct source_location {
  const char* _file = "";
  const char* _func = "";
  uint_least32_t _line = 0;
  uint_least32_t _col = 0;
  constexpr source_location() noexcept = default;
  constexpr source_location(const char* f, const char* fn, uint_least32_t l, uint_least32_t c) noexcept
    : _file(f), _func(fn), _line(l), _col(c) {}
  static constexpr source_location current(
      const char* f = __builtin_FILE(),
      const char* fn = __builtin_FUNCTION(),
      uint_least32_t l = __builtin_LINE(),
      uint_least32_t c = 0) noexcept {
    return source_location(f, fn, l, c);
  }
  constexpr uint_least32_t line() const noexcept { return _line; }
  constexpr uint_least32_t column() const noexcept { return _col; }
  constexpr const char* file_name() const noexcept { return _file; }
  constexpr const char* function_name() const noexcept { return _func; }
};
}
`,
    "utf8",
  );

  const installEnv = {
    ...process.env,
    MACOSX_DEPLOYMENT_TARGET: "14.0",
    CPLUS_INCLUDE_PATH: [process.env.CPLUS_INCLUDE_PATH, shimDir].filter(Boolean).join(":"),
    CXXFLAGS: [
      process.env.CXXFLAGS,
      "-std=c++20",
      "-mmacosx-version-min=14.0",
      `-isystem${shimDir}`,
    ]
      .filter(Boolean)
      .join(" "),
    npm_config_devdir: path.join(os.tmpdir(), "t3-od-node-gyp"),
    ...(targetRuntime.isElectron && targetRuntime.electron
      ? {
          npm_config_runtime: "electron",
          npm_config_target: targetRuntime.electron,
          npm_config_disturl: "https://electronjs.org/headers",
          npm_config_build_from_source: "false",
          npm_config_arch: targetRuntime.arch,
        }
      : {}),
  };

  console.log(
    `[od-headless] Installing ${Object.keys(pinnedDeps).length} native/runtime externals for ${
      targetRuntime.isElectron
        ? `Electron ${targetRuntime.electron} (Node ${targetRuntime.node}, ABI ${targetRuntime.modules})`
        : `Node ${targetRuntime.node} (ABI ${targetRuntime.modules})`
    }...`,
  );
  run("npm", ["install", "--no-audit", "--no-fund", "--omit=dev", "--legacy-peer-deps"], {
    cwd: outDir,
    env: installEnv,
    stdio: "inherit",
  });

  // Ensure better-sqlite3 native addon matches target Electron ABI if prebuild didn't match
  if (targetRuntime.isElectron && targetRuntime.electron) {
    const verifySqlite = run(
      targetRuntime.runtimeBin,
      [
        "-e",
        'const DB = require("./node_modules/better-sqlite3"); const db = new DB(":memory:"); db.exec("create table t(x int); insert into t values (42);"); console.log(db.prepare("select x from t").get().x);',
      ],
      { cwd: outDir, env: { ELECTRON_RUN_AS_NODE: "1" }, check: false },
    );
    if (verifySqlite.status !== 0) {
      console.log(
        `[od-headless] Rebuilding better-sqlite3 from source for Electron ${targetRuntime.electron} (ABI ${targetRuntime.modules})...`,
      );
      run("npm", ["rebuild", "better-sqlite3", "--build-from-source"], {
        cwd: outDir,
        env: {
          ...installEnv,
          npm_config_build_from_source: "true",
        },
        stdio: "inherit",
      });
    }

    // Ensure ffmpeg binary is executable even when npm allowScripts skips its postinstall.
    const ffmpegBin = path.join(outDir, "node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg");
    if (fs.existsSync(ffmpegBin)) {
      fs.chmodSync(ffmpegBin, 0o755);
    }

    // Reuse T3 Code Projects.app's already-verified ABI-149 node-pty binary if present
    const t3PtyNode = path.join(
      CANONICAL_T3_APP,
      "Contents/Resources/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node",
    );
    const outPtyRelease = path.join(outDir, "node_modules/node-pty/build/Release");
    if (fs.existsSync(t3PtyNode)) {
      fs.mkdirSync(outPtyRelease, { recursive: true });
      fs.copyFileSync(t3PtyNode, path.join(outPtyRelease, "pty.node"));
    }
  }

  // Copy prebuilt fsevents from sourceDir pnpm store if available (avoids unnecessary node-gyp)
  const pnpmDir = path.join(sourceDir, "node_modules/.pnpm");
  if (fs.existsSync(pnpmDir)) {
    const fseventsDir = fs.readdirSync(pnpmDir).find((entry) => entry.startsWith("fsevents@"));
    if (fseventsDir) {
      const srcFsevents = path.join(pnpmDir, fseventsDir, "node_modules/fsevents");
      const dstFsevents = path.join(outDir, "node_modules/fsevents");
      if (fs.existsSync(srcFsevents) && !fs.existsSync(dstFsevents)) {
        fs.cpSync(srcFsevents, dstFsevents, { recursive: true });
      }
    }
  }
}

function stageResources({ sourceDir, outDir, openDesignVersion }) {
  const resourceRoot = path.join(outDir, "resources");
  fs.rmSync(resourceRoot, { recursive: true, force: true });
  fs.mkdirSync(resourceRoot, { recursive: true });

  for (const entry of BUNDLED_RESOURCE_TREES) {
    const src = path.join(sourceDir, entry.from);
    if (!fs.existsSync(src)) {
      throw new Error(`Required Open Design resource tree missing: ${src}`);
    }
    fs.cpSync(src, path.join(resourceRoot, entry.to), { recursive: true });
  }

  // Copy dom-to-pptx bundle for editable PPTX slide export
  const domToPptxSrc = path.join(
    sourceDir,
    "apps/desktop/vendor/dom-to-pptx/dom-to-pptx.bundle.js.gz",
  );
  if (fs.existsSync(domToPptxSrc)) {
    fs.copyFileSync(domToPptxSrc, path.join(resourceRoot, "dom-to-pptx.bundle.js.gz"));
  }

  // Pack @open-design/dsh-runtime tarball into resources/agent-runtimes/deepseek-harness
  const dshDir = path.join(sourceDir, "packages/dsh-runtime");
  if (fs.existsSync(path.join(dshDir, "package.json"))) {
    const dshOut = path.join(resourceRoot, "agent-runtimes/deepseek-harness");
    fs.mkdirSync(dshOut, { recursive: true });
    run("corepack", ["pnpm", "-C", dshDir, "pack", "--pack-destination", dshOut], {
      cwd: sourceDir,
    });
    const tgz = fs.readdirSync(dshOut).find((f) => f.endsWith(".tgz"));
    if (tgz) {
      const dshPkg = JSON.parse(fs.readFileSync(path.join(dshDir, "package.json"), "utf8"));
      const sha256 = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(dshOut, tgz)))
        .digest("hex");
      fs.writeFileSync(
        path.join(dshOut, "manifest.json"),
        `${JSON.stringify(
          {
            file: tgz,
            packageName: "@open-design/dsh-runtime",
            schemaVersion: 1,
            sha256,
            version: dshPkg.version,
          },
          null,
          2,
        )}\n`,
      );
    }
  }

  // Stage vela CLI + libexec/opencode companion (for Open Design Cloud / amr models & billing)
  const binOut = path.join(resourceRoot, "bin");
  fs.mkdirSync(binOut, { recursive: true });
  let velaStaged = false;

  // 1. Try @powerformer/vela-cli from open-design-source/node_modules
  const velaCandidates = [
    path.join(sourceDir, "node_modules/@powerformer/vela-cli"),
    path.join(sourceDir, "apps/daemon/node_modules/@powerformer/vela-cli"),
  ];
  for (const candidate of velaCandidates) {
    if (!fs.existsSync(candidate)) continue;
    const probe = run(
      process.execPath,
      [
        "-e",
        `import(${JSON.stringify(path.join(candidate, "index.js"))}).then(async (m) => { const r = await m.resolveVelaCliBin?.(); console.log(typeof r === "string" ? r : r?.path || ""); }).catch(() => {})`,
      ],
      { cwd: sourceDir, check: false },
    );
    const resolved = probe.stdout.trim();
    if (resolved && fs.existsSync(resolved)) {
      fs.copyFileSync(resolved, path.join(binOut, "vela"));
      fs.chmodSync(path.join(binOut, "vela"), 0o755);
      const libexecSrc = path.join(path.dirname(resolved), "libexec");
      if (fs.existsSync(libexecSrc)) {
        fs.cpSync(libexecSrc, path.join(binOut, "libexec"), { recursive: true });
      }
      velaStaged = true;
      break;
    }
  }

  // 2. Fallback: copy from installed Open Design app's bin directory if present on disk
  if (!velaStaged && fs.existsSync(path.join(LEGACY_OD_APP_BIN_DIR, "vela"))) {
    fs.copyFileSync(path.join(LEGACY_OD_APP_BIN_DIR, "vela"), path.join(binOut, "vela"));
    fs.chmodSync(path.join(binOut, "vela"), 0o755);
    const legacyLibexec = path.join(LEGACY_OD_APP_BIN_DIR, "libexec");
    if (fs.existsSync(legacyLibexec)) {
      fs.cpSync(legacyLibexec, path.join(binOut, "libexec"), { recursive: true });
    }
    velaStaged = true;
  }

  if (!velaStaged) {
    console.warn(
      "[od-headless] Warning: vela binary was not found; Open Design Cloud (amr) models will require vela on PATH.",
    );
  } else {
    console.log("[od-headless] Staged vela CLI + libexec companion for Open Design Cloud.");
  }

  // Write prod open-design-config.json so AMR / Open Design Cloud endpoints resolve identically
  const config = {
    amrProfile: "prod",
    velaWebUrl: "https://open-design.ai/cloud",
    velaWebUrls: {
      prod: "https://open-design.ai/cloud",
      test: "https://open-design.powerformer.net/cloud",
      "feature-test": "https://amr-feature.powerformer.net",
    },
    appVersion: openDesignVersion,
    daemonCliEntryRelative: "apps/daemon/dist/od-cli.mjs",
    daemonEntryRelative: "apps/daemon/dist/t3-od-daemon.mjs",
    namespace: "release-stable",
    headlessEmbedded: true,
  };
  fs.writeFileSync(
    path.join(outDir, "open-design-config.json"),
    `${JSON.stringify(config, null, 2)}\n`,
  );
}

function verifyRuntimeAbiAndBundles({ outDir, targetRuntime }) {
  console.log("[od-headless] Running ABI & bundle smoke verification...");
  const probeScript = `
    const path = require("node:path");
    const Database = require(path.join(process.cwd(), "node_modules/better-sqlite3"));
    const db = new Database(":memory:");
    db.exec("CREATE TABLE ok (v INTEGER); INSERT INTO ok VALUES (777);");
    const row = db.prepare("SELECT v FROM ok").get();
    if (!row || row.v !== 777) throw new Error("better-sqlite3 sanity query failed");
    db.close();
    const blake3 = require(path.join(process.cwd(), "node_modules/blake3-wasm"));
    if (typeof blake3.hash !== "function") throw new Error("blake3-wasm load failed");
    const sharp = require(path.join(process.cwd(), "node_modules/sharp"));
    if (typeof sharp !== "function") throw new Error("sharp load failed");
    console.log(JSON.stringify({ ok: true, node: process.version, modules: process.versions.modules, sqlite: row.v }));
  `;
  const res = run(targetRuntime.runtimeBin, ["-e", probeScript], {
    cwd: outDir,
    env: targetRuntime.isElectron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
  });
  console.log(`[od-headless] ABI verification passed: ${res.stdout.trim()}`);

  const cliHelp = run(
    targetRuntime.runtimeBin,
    [path.join(outDir, "apps/daemon/dist/od-cli.mjs"), "--help"],
    {
      cwd: outDir,
      env: {
        ...(targetRuntime.isElectron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
        OD_RESOURCE_ROOT: path.join(outDir, "resources"),
      },
    },
  );
  if (!cliHelp.stdout.includes("od") && !cliHelp.stderr.includes("od")) {
    throw new Error("od-cli.mjs --help did not print expected CLI usage");
  }
  console.log("[od-headless] od-cli.mjs smoke verification passed.");
}

async function main() {
  const { sourceDir, outDir, force, checkOnly, skipWorkspaceBuild } = parseArgs(
    process.argv.slice(2),
  );
  if (!fs.existsSync(path.join(sourceDir, "apps/daemon/package.json"))) {
    throw new Error(`Open Design source checkout not found at ${sourceDir}`);
  }

  const targetRuntime = detectTargetRuntimeInfo();
  const fingerprint = computeFingerprint({ sourceDir, targetRuntime });

  if (!force && fingerprintMatches(outDir, fingerprint)) {
    console.log(
      `[od-headless] Embedded runtime up-to-date (${fingerprint.openDesignVersion} @ ${fingerprint.sourceCommit.slice(0, 8)}, ABI ${fingerprint.targetModulesAbi}).`,
    );
    return;
  }
  if (checkOnly) {
    console.error("[od-headless] Rebuild required.");
    process.exit(1);
  }

  if (!skipWorkspaceBuild) {
    console.log("[od-headless] Building headless @open-design/daemon workspace (skipping GUI)...");
    if (!fs.existsSync(path.join(sourceDir, "apps/daemon/node_modules"))) {
      run(
        "corepack",
        [
          "pnpm",
          "install",
          "--filter",
          "@open-design/daemon...",
          "--filter",
          "@open-design/dsh-runtime",
          "--ignore-scripts",
        ],
        { cwd: sourceDir, stdio: "inherit" },
      );
    }
    run(
      "corepack",
      [
        "pnpm",
        "--filter",
        "@open-design/daemon...",
        "--filter",
        "@open-design/dsh-runtime",
        "--workspace-concurrency=4",
        "--if-present",
        "run",
        "build",
      ],
      { cwd: sourceDir, stdio: "inherit" },
    );
  }

  const esbuildPath = path.join(sourceDir, "apps/daemon/node_modules/esbuild/lib/main.js");
  if (!fs.existsSync(esbuildPath)) {
    throw new Error(`esbuild not found at ${esbuildPath}`);
  }
  const esbuild = await import(`file://${esbuildPath}`);

  fs.rmSync(outDir, { recursive: true, force: true });
  const daemonOutDir = path.join(outDir, "apps/daemon/dist");
  fs.mkdirSync(daemonOutDir, { recursive: true });

  const daemonDistDir = path.join(sourceDir, "apps/daemon/dist");
  const tmpEntryPath = path.join(os.tmpdir(), `t3-od-headless-entry-${process.pid}.mjs`);
  fs.writeFileSync(tmpEntryPath, buildHeadlessDaemonEntrySource(daemonDistDir), "utf8");

  try {
    console.log("[od-headless] Bundling GUI-free t3-od-daemon.mjs and od-cli.mjs with esbuild...");
    const sharedEsbuildOptions = {
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node24",
      metafile: true,
      external: DAEMON_RUNTIME_EXTERNALS,
      banner: { js: ESM_REQUIRE_BANNER },
      nodePaths: [
        path.join(sourceDir, "apps/daemon/node_modules"),
        path.join(sourceDir, "node_modules"),
      ],
      logLevel: "warning",
    };

    const daemonBuild = await esbuild.build({
      ...sharedEsbuildOptions,
      entryPoints: [tmpEntryPath],
      outfile: path.join(daemonOutDir, "t3-od-daemon.mjs"),
    });
    assertNoForbiddenGuiInputs(daemonBuild.metafile, "t3-od-daemon.mjs");

    const cliBuild = await esbuild.build({
      ...sharedEsbuildOptions,
      entryPoints: [path.join(daemonDistDir, "cli.js")],
      outfile: path.join(daemonOutDir, "od-cli.mjs"),
    });
    assertNoForbiddenGuiInputs(cliBuild.metafile, "od-cli.mjs");
    console.log(
      "[od-headless] GUI-exclusion metafile gate PASSED (0 web/desktop/electron/react inputs).",
    );
  } finally {
    fs.rmSync(tmpEntryPath, { force: true });
  }

  stageRuntimeDependencies({
    sourceDir,
    outDir,
    targetRuntime,
    openDesignVersion: fingerprint.openDesignVersion,
  });
  stageResources({ sourceDir, outDir, openDesignVersion: fingerprint.openDesignVersion });
  verifyRuntimeAbiAndBundles({ outDir, targetRuntime });

  fs.writeFileSync(
    path.join(outDir, ".build-fingerprint.json"),
    `${JSON.stringify(fingerprint, null, 2)}\n`,
  );
  console.log(`[od-headless] Embedded headless Open Design runtime ready at ${outDir}`);
}

main().catch((error) => {
  console.error(
    "[od-headless] Build failed:",
    error instanceof Error ? error.stack || error.message : String(error),
  );
  process.exit(1);
});

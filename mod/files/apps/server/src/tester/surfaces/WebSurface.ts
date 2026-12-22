import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type {
  LogicalPoint,
  LogicalRect,
  SemanticLocatorSnapshot,
  TesterSurfaceKind,
  TesterTargetDescriptor,
} from "@t3tools/contracts";
import {
  AhoCorasickMasker,
  SENSITIVE_FIELD_SELECTOR,
  maskAccessibilityTree,
  redactText,
} from "../secretMask.ts";
import type {
  AdapterProbeContext,
  AtomicObservation,
  CachedLocatorFeature,
  ServerBrowserTesterHandle,
  SurfaceAvailability,
  SurfaceCapabilities,
  SurfaceOpenOptions,
  TargetSurface,
  TargetSurfaceAdapter,
  TesterHostBridge,
} from "../types.ts";

const DESKTOP_VIEWPORT = { width: 1280, height: 800 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;

const MASK_OVERLAY_SELECTOR =
  'input[type="password"],input[autocomplete*="password"],input[autocomplete="one-time-code"],input[autocomplete^="cc-"],[data-private],[data-sensitive]';

const WEB_CAPABILITIES: SurfaceCapabilities = {
  supportsLiveStream: true,
  supportsTakeover: true,
  supportsVisionOverlay: true,
  supportsSemanticLocators: true,
  supportsMultiTab: true,
  supportsAuthProfiles: true,
  supportsA11yTree: true,
};

/**
 * Resolves a semantic locator snapshot at a logical CSS coordinate on a Playwright Page.
 * Prioritizes data-testid, accessible role+name, and stable Playwright locators over XPath.
 */
async function extractSemanticLocatorAt(
  page: Page,
  point: LogicalPoint,
  masker: AhoCorasickMasker,
): Promise<SemanticLocatorSnapshot | null> {
  const raw = await page
    .evaluate(
      ({ x, y }) => {
        const g = globalThis as any;
        const doc = g.document;
        const el = doc.elementFromPoint(x, y);
        if (!el) return null;
        const target =
          el.closest(
            'button,a[href],input,textarea,select,[role="button"],[role="tab"],[role="link"],[role="menuitem"],[data-testid]',
          ) ?? el;
        const tag = String(target.tagName || "").toLowerCase();
        const testId =
          target.getAttribute("data-testid") ||
          target.getAttribute("data-test-id") ||
          target.getAttribute("data-cy") ||
          undefined;
        const explicitRole = target.getAttribute("role") || undefined;
        const inferredRole =
          explicitRole ??
          (tag === "button"
            ? "button"
            : tag === "a"
              ? "link"
              : tag === "input"
                ? target.getAttribute("type") === "checkbox"
                  ? "checkbox"
                  : target.getAttribute("type") === "radio"
                    ? "radio"
                    : "textbox"
                : tag === "textarea"
                  ? "textbox"
                  : tag === "select"
                    ? "combobox"
                    : undefined);
        const accessibleName =
          String(
            target.getAttribute("aria-label") ||
              target.getAttribute("placeholder") ||
              target.getAttribute("title") ||
              target.innerText ||
              "",
          )
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 120) || undefined;

        const escapeSingle = (value: string) => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
        let playwrightLocator: string | undefined;
        if (testId) {
          playwrightLocator = `getByTestId('${escapeSingle(testId)}')`;
        } else if (inferredRole && accessibleName) {
          playwrightLocator = `getByRole('${inferredRole}', { name: '${escapeSingle(accessibleName)}' })`;
        } else if (accessibleName && (tag === "button" || tag === "a" || tag === "label")) {
          playwrightLocator = `getByText('${escapeSingle(accessibleName)}', { exact: true })`;
        } else if (target.id) {
          playwrightLocator = `locator('#${escapeSingle(String(target.id))}')`;
        }

        // Fallback XPath (secondary to semantic locators)
        const parts: string[] = [];
        let node: any = target;
        while (node && node.nodeType === 1 && parts.length < 8) {
          let index = 1;
          let sibling = node.previousElementSibling;
          while (sibling) {
            if (sibling.tagName === node.tagName) index += 1;
            sibling = sibling.previousElementSibling;
          }
          parts.unshift(`${String(node.tagName || "").toLowerCase()}[${index}]`);
          node = node.parentElement;
        }
        const xpath = parts.length > 0 ? "//" + parts.join("/") : undefined;

        // Best-effort framework component hint (React fiber or custom data attribute)
        let componentHint: string | undefined =
          target.getAttribute("data-component") || target.getAttribute("data-slot") || undefined;
        if (!componentHint) {
          const fiberKey = Object.keys(target).find((k) => k.startsWith("__reactFiber$"));
          if (fiberKey) {
            let fiber: any = target[fiberKey];
            for (let depth = 0; fiber && depth < 10; depth++) {
              if (fiber.type && typeof fiber.type === "function") {
                const name = String(fiber.type.displayName || fiber.type.name || "");
                if (name && !name.startsWith("_")) {
                  componentHint = name;
                  break;
                }
              }
              fiber = fiber.return;
            }
          }
        }

        const domSnippet = String(target.outerHTML || "").slice(0, 600);
        return {
          testId,
          role: inferredRole,
          accessibleName,
          playwrightLocator,
          xpaths: xpath ? [xpath] : undefined,
          domSnippet,
          componentHint,
        };
      },
      { x: point.x, y: point.y },
    )
    .catch(() => null);

  if (!raw) return null;
  return {
    ...(raw.testId ? { testId: raw.testId } : {}),
    ...(raw.role ? { role: raw.role } : {}),
    ...(raw.accessibleName
      ? { accessibleName: redactText(raw.accessibleName, { masker, maxLength: 140 }) }
      : {}),
    ...(raw.playwrightLocator
      ? { playwrightLocator: redactText(raw.playwrightLocator, { masker, maxLength: 240 }) }
      : {}),
    ...(raw.xpaths ? { xpaths: raw.xpaths } : {}),
    ...(raw.domSnippet
      ? { domSnippet: redactText(raw.domSnippet, { masker, maxLength: 600 }) }
      : {}),
    ...(raw.componentHint ? { componentHint: raw.componentHint } : {}),
  };
}

/**
 * Resolves a cached locator feature back to a visible LogicalRect on the page.
 * Strictly tries semantic locators first (testId -> role+name -> xpath fallback).
 */
async function resolveFeatureRect(
  page: Page,
  feature: CachedLocatorFeature,
): Promise<LogicalRect | null> {
  const candidates = [];
  if (feature.testId) {
    candidates.push(page.getByTestId(feature.testId).first());
  }
  if (feature.role && feature.accessibleName) {
    candidates.push(
      page
        .getByRole(feature.role as Parameters<Page["getByRole"]>[0], {
          name: feature.accessibleName,
          exact: false,
        })
        .first(),
    );
  }
  if (feature.accessibleName && !feature.role) {
    candidates.push(page.getByText(feature.accessibleName, { exact: false }).first());
  }
  if (feature.xpaths?.length) {
    for (const xp of feature.xpaths.slice(0, 2)) {
      candidates.push(page.locator(`xpath=${xp}`).first());
    }
  }

  for (const locator of candidates) {
    try {
      const visible = await locator.isVisible({ timeout: 350 }).catch(() => false);
      if (!visible) continue;
      const box = await locator.boundingBox({ timeout: 500 }).catch(() => null);
      if (box && box.width > 1 && box.height > 1) {
        return {
          left: Math.round(box.x),
          top: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        };
      }
    } catch {
      // Try next tier
    }
  }
  return null;
}

/** A busy computer can miss the first deadline, and a run without pictures is half blind. */
const SCREENSHOT_TIMEOUTS_MS = [4_000, 12_000] as const;

/** The page moved on between looking at it and acting on it, so the aim is out of date. */
export class StaleScreenError extends Error {
  override readonly name = "StaleScreenError";
  constructor() {
    super("The page changed before the tester could act.");
  }
}

class ManagedWebSurface implements TargetSurface {
  readonly id: string;
  readonly kind: TesterSurfaceKind;
  readonly capabilities: SurfaceCapabilities = WEB_CAPABILITIES;
  private generation = 1;
  private screenshotQueue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private readonly masker: AhoCorasickMasker;

  private readonly handle: ServerBrowserTesterHandle;
  private readonly saveFrames: boolean;
  private readonly onClosed: (() => Promise<void>) | undefined;

  constructor(
    kind: TesterSurfaceKind,
    handle: ServerBrowserTesterHandle,
    knownSecrets: ReadonlyArray<string>,
    saveFrames: boolean,
    onClosed?: () => Promise<void>,
  ) {
    this.id = `web:${handle.tabId}`;
    this.kind = kind;
    this.handle = handle;
    this.saveFrames = saveFrames;
    this.onClosed = onClosed;
    this.masker = new AhoCorasickMasker(knownSecrets);
    handle.page.on("framenavigated", (frame) => {
      if (frame === handle.page.mainFrame()) {
        this.generation += 1;
      }
    });
  }

  get tabId(): string {
    return this.handle.tabId;
  }

  getGeneration(): number {
    return this.generation;
  }

  getPage(): Page | null {
    return this.closed ? null : this.handle.page;
  }

  async actOnPage<T>(work: (page: Page) => Promise<T>): Promise<T> {
    return this.handle.act(work);
  }

  private assertGeneration(expectedGeneration?: number): void {
    if (expectedGeneration !== undefined && expectedGeneration !== this.generation) {
      throw new StaleScreenError();
    }
  }

  /**
   * Serializes screenshot capture (avoiding Chromium <157 concurrent capture crashes)
   * and pairs logical CSS viewport dimensions atomically with the captured frame.
   * Never passes `clip.scale` to CDP/Playwright.
   */
  async observe(opts?: { readonly includeFrame?: boolean }): Promise<AtomicObservation> {
    const captureWork = async (): Promise<AtomicObservation> => {
      const generation = this.generation;
      return this.handle.observe(async (page) => {
        // Direct function evaluation (never `new Function`) so strict-CSP apps work cleanly.
        const metrics = await page.evaluate((selector) => {
          const g = globalThis as any;
          const doc = g.document;
          const win = g.window;
          const isVisible = (el: any) => {
            const rects = el.getClientRects();
            if (!rects || rects.length === 0) return false;
            const style = g.getComputedStyle(el);
            return (
              style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0"
            );
          };
          const detectSensitive = (root: any): { sensitive: boolean; reason: string | null } => {
            for (const el of root.querySelectorAll(selector)) {
              if (isVisible(el)) {
                return { sensitive: true, reason: "Sensitive or credential field visible" };
              }
            }
            for (const el of root.querySelectorAll("input,textarea,[contenteditable],span,div")) {
              if (!isVisible(el)) continue;
              const textSecurity = g.getComputedStyle(el).getPropertyValue("-webkit-text-security");
              if (textSecurity && textSecurity !== "none") {
                return { sensitive: true, reason: "Masked text-security field visible" };
              }
              if (el.shadowRoot) {
                const nested = detectSensitive(el.shadowRoot);
                if (nested.sensitive) return nested;
              }
            }
            return { sensitive: false, reason: null };
          };
          const sensitive = detectSensitive(doc);
          return {
            width: Math.max(1, Math.round(Number(win.innerWidth || 1280))),
            height: Math.max(1, Math.round(Number(win.innerHeight || 800))),
            dpr: Number(win.devicePixelRatio || 1),
            title: String(doc.title || ""),
            url: String(win.location?.href || ""),
            sensitiveVisible: sensitive.sensitive,
            capturePausedReason: sensitive.reason,
          };
        }, SENSITIVE_FIELD_SELECTOR);

        let screenshotBase64: string | null = null;
        const shouldCapture = (opts?.includeFrame ?? this.saveFrames) && !metrics.sensitiveVisible;
        if (shouldCapture) {
          for (const timeout of SCREENSHOT_TIMEOUTS_MS) {
            const buf = await page
              .screenshot({
                type: "jpeg",
                quality: 68,
                scale: "css",
                timeout,
                animations: "allow",
                mask: [page.locator(MASK_OVERLAY_SELECTOR)],
              })
              .catch(() => null);
            if (!buf) continue;
            if (buf.byteLength <= 1_500_000) screenshotBase64 = buf.toString("base64");
            break;
          }
        }

        const logicalSize = { width: metrics.width, height: metrics.height };
        return {
          observationId: `obs_${randomUUID().slice(0, 12)}`,
          targetId: this.id,
          generation,
          screenshotBase64,
          mime: "image/jpeg",
          shotSize: logicalSize,
          logicalSize,
          devicePixelRatio: metrics.dpr,
          zoom: 1,
          orientation: metrics.width >= metrics.height ? "landscape" : "portrait",
          urlOrScreen: metrics.url,
          title: redactText(metrics.title, { masker: this.masker, maxLength: 160 }),
          sensitiveVisible: metrics.sensitiveVisible,
          capturePausedReason: metrics.capturePausedReason,
          capturedAt: Date.now(),
        };
      });
    };

    const queued = this.screenshotQueue.then(captureWork, captureWork);
    this.screenshotQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  async captureA11ySnapshot(): Promise<string | null> {
    return this.handle
      .observe(async (page) => {
        const body = page.locator("body");
        if (typeof body.ariaSnapshot === "function") {
          const raw = await body.ariaSnapshot({ timeout: 3_000 }).catch(() => null);
          return raw ? maskAccessibilityTree(raw, this.masker) : null;
        }
        return null;
      })
      .catch(() => null);
  }

  async resolveSemanticLocatorAt(point: LogicalPoint): Promise<SemanticLocatorSnapshot | null> {
    return this.handle.observe((page) => extractSemanticLocatorAt(page, point, this.masker));
  }

  async resolveRectForCachedFeature(feature: CachedLocatorFeature): Promise<LogicalRect | null> {
    return this.handle.observe((page) => resolveFeatureRect(page, feature));
  }

  async click(
    point: LogicalPoint,
    opts?: {
      readonly button?: "left" | "right";
      readonly count?: number;
      readonly expectedGeneration?: number;
    },
  ): Promise<void> {
    await this.handle.act(async (page) => {
      this.assertGeneration(opts?.expectedGeneration);
      await page.mouse.move(point.x, point.y, { steps: 3 });
      await page.mouse.click(point.x, point.y, {
        button: opts?.button ?? "left",
        clickCount: opts?.count ?? 1,
      });
    });
  }

  async clickSemantic(
    locatorExpr: string,
    opts?: { readonly expectedGeneration?: number },
  ): Promise<LogicalPoint | null> {
    return this.handle.act(async (page) => {
      this.assertGeneration(opts?.expectedGeneration);
      const unescape = (s: string) =>
        s.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      const testIdMatch = locatorExpr.match(/^getByTestId\(['"](.+)['"]\)$/);
      const roleMatch = locatorExpr.match(
        /^getByRole\(['"]([^'"]+)['"],\s*\{\s*name:\s*['"](.+)['"]\s*\}\)$/,
      );
      const textMatch = locatorExpr.match(/^getByText\(['"](.+)['"]/);
      const cssMatch = locatorExpr.match(/^locator\(['"](.+)['"]\)$/);

      const locator = testIdMatch
        ? page.getByTestId(unescape(testIdMatch[1]!)).first()
        : roleMatch
          ? page
              .getByRole(roleMatch[1] as Parameters<Page["getByRole"]>[0], {
                name: unescape(roleMatch[2]!),
                exact: false,
              })
              .first()
          : textMatch
            ? page.getByText(unescape(textMatch[1]!), { exact: false }).first()
            : cssMatch
              ? page.locator(unescape(cssMatch[1]!)).first()
              : page.locator(locatorExpr).first();

      const box = await locator.boundingBox({ timeout: 3_000 }).catch(() => null);
      await locator.click({ timeout: 4_000 });
      if (!box) return null;
      return {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
      };
    });
  }

  async type(
    text: string,
    opts?: { readonly clear?: boolean; readonly sensitive?: boolean },
  ): Promise<void> {
    await this.handle.act(async (page) => {
      if (opts?.clear) {
        const mod = process.platform === "darwin" ? "Meta" : "Control";
        await page.keyboard.press(`${mod}+KeyA`);
        await page.keyboard.press("Backspace");
      }
      await page.keyboard.insertText(text);
    });
  }

  async keyPress(key: string): Promise<void> {
    await this.handle.act(async (page) => {
      await page.keyboard.press(key);
    });
  }

  async scroll(
    point: LogicalPoint,
    delta: { readonly dx: number; readonly dy: number },
  ): Promise<void> {
    await this.handle.act(async (page) => {
      await page.mouse.move(point.x, point.y);
      await page.mouse.wheel(delta.dx, delta.dy);
    });
  }

  async navigate(url: string): Promise<void> {
    await this.handle.act(async (page) => {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
      if (!response) throw new Error(`No response returned from ${url}`);
      await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
      this.generation += 1;
    });
  }

  async setViewport(width: number, height: number): Promise<void> {
    await this.handle.act(async (page) => {
      await page.setViewportSize({ width, height });
      this.generation += 1;
    });
  }

  async invalidateRefs(): Promise<void> {
    this.generation += 1;
    await this.handle.invalidateRefs();
  }

  async resetSessionState(): Promise<void> {
    await this.handle.act(async (page) => {
      await page.evaluate(() => {
        try {
          (globalThis as any).window?.sessionStorage?.clear();
        } catch {
          // Ignore opaque origin
        }
      });
      this.generation += 1;
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.handle.close();
    await this.onClosed?.();
  }
}

const PORT_ORIGIN = {
  "thread-port": "started in this thread",
  "project-port": "running from this project",
  configured: "running on this computer",
} as const;

export const webSurfaceAdapter: TargetSurfaceAdapter = {
  id: "web",
  version: "2.0.0",
  displayName: "Desktop Web",
  description:
    "T3 native Chromium browser stream with live takeover, popups, and semantic locators.",
  capabilities: WEB_CAPABILITIES,

  async checkAvailability(): Promise<SurfaceAvailability> {
    return { available: true, reason: null };
  },

  async discoverTargets(ctx: AdapterProbeContext): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    return ctx.discoveredPorts.map((port) => ({
      id: `web:${port.url}`,
      kind: "web" as const,
      label: port.url.replace(/^https?:\/\//, "").replace(/\/$/, ""),
      urlOrRef: port.url,
      source: port.source,
      available: true,
      detail: `${port.label.replace(/ :\d+$/, "")}, ${port.isCodingAgent ? "a coding agent" : PORT_ORIGIN[port.source]}`,
      ...(port.isCodingAgent ? { isCodingAgent: true } : {}),
    }));
  },

  async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
    const mobile =
      options.viewportOverride === "mobile-web" || options.setup.viewport === "mobile-web";
    const dims = mobile ? MOBILE_VIEWPORT : DESKTOP_VIEWPORT;
    const handle = await host.openServerBrowser({
      runId: options.runId,
      width: dims.width,
      height: dims.height,
      browserProfileId: options.browserProfileId ?? options.setup.authProfileId,
      ...(options.onPopup ? { onPopup: options.onPopup } : {}),
      ...(options.onHumanTakeover ? { onHumanTakeover: options.onHumanTakeover } : {}),
    });
    return new ManagedWebSurface(
      mobile ? "mobile-web" : "web",
      handle,
      host.getKnownSecrets(),
      options.setup.saveFrames,
    );
  },
};

export const mobileWebSurfaceAdapter: TargetSurfaceAdapter = {
  ...webSurfaceAdapter,
  id: "mobile-web",
  displayName: "Mobile Web (390×844)",
  description: "Responsive mobile web viewport streamed inside T3 with overflow & touch checks.",

  // The same apps as the web surface; the setup's screen size decides how they open.
  async discoverTargets(): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    return [];
  },

  async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
    return webSurfaceAdapter.open({ ...options, viewportOverride: "mobile-web" }, host);
  },
};

function hasElectronDependency(cwd: string): boolean {
  const pkgPath = join(cwd, "package.json");
  if (!existsSync(pkgPath)) return false;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return Boolean(pkg.dependencies?.electron || pkg.devDependencies?.electron);
  } catch {
    return false;
  }
}

export const electronSurfaceAdapter: TargetSurfaceAdapter = {
  id: "electron",
  version: "2.0.0",
  displayName: "Electron App (CDP)",
  description:
    "Attach to a local Electron app via --remote-debugging-port with serialized capture.",
  capabilities: {
    ...WEB_CAPABILITIES,
    supportsAuthProfiles: false,
  },

  async checkAvailability(ctx: AdapterProbeContext): Promise<SurfaceAvailability> {
    if (!ctx.desktopLiveAvailable && !hasElectronDependency(ctx.cwd)) {
      return {
        available: true,
        reason: null,
        setupAction:
          "Start your Electron app with --remote-debugging-port=9222 and enter http://127.0.0.1:9222.",
      };
    }
    return { available: true, reason: null };
  },

  async discoverTargets(ctx: AdapterProbeContext): Promise<ReadonlyArray<TesterTargetDescriptor>> {
    if (!hasElectronDependency(ctx.cwd)) return [];
    const cdpUrl = "http://127.0.0.1:9222";
    let reachable = false;
    try {
      const res = await fetch(`${cdpUrl}/json/version`, { signal: AbortSignal.timeout(450) });
      reachable = res.ok;
    } catch {
      reachable = false;
    }
    return [
      {
        id: "electron:9222",
        kind: "electron",
        label: "This project's Electron app",
        urlOrRef: cdpUrl,
        source: "electron-cdp",
        available: reachable,
        detail: reachable
          ? "Running with debugging on"
          : "Start it with --remote-debugging-port=9222",
        ...(!reachable
          ? {
              setupHint:
                "Launch Electron with ELECTRON_EXTRA_LAUNCH_ARGS=--remote-debugging-port=9222",
            }
          : {}),
      },
    ];
  },

  async open(options: SurfaceOpenOptions, host: TesterHostBridge): Promise<TargetSurface> {
    const endpoint = options.setup.url || "http://127.0.0.1:9222";
    let browser: Browser;
    try {
      browser = await chromium.connectOverCDP(endpoint, { timeout: 8_000 });
    } catch (error) {
      throw new Error(
        `Could not attach to Electron CDP at ${endpoint}. Launch the Electron app with --remote-debugging-port=9222 (${error instanceof Error ? error.message : String(error)}).`,
      );
    }
    const existingContext = browser.contexts()[0];
    const page = existingContext?.pages()[0] ?? (await existingContext?.newPage());
    if (!page) {
      await browser.close().catch(() => {});
      throw new Error("Electron CDP connected, but no renderer window was open.");
    }
    const handle: ServerBrowserTesterHandle = {
      tabId: `electron-${options.runId.slice(0, 8)}`,
      page,
      act: (work) => work(page),
      observe: (work) => work(page),
      releaseAgentOwnership: () => undefined,
      invalidateRefs: async () => undefined,
      close: async () => {
        await browser.close().catch(() => {});
      },
    };
    return new ManagedWebSurface(
      "electron",
      handle,
      host.getKnownSecrets(),
      options.setup.saveFrames,
    );
  },
};

export { SENSITIVE_FIELD_SELECTOR };

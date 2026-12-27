import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readAsarFile, replaceAsarDirectory } from "./asar.js";
import { withSigningIdentity } from "./signing.js";

export interface FeatureCheckSpec {
  id: string;
  name: string;
  files: string[];
  marker?: { file: string; pattern: string };
}

/** Complete verification manifest covering all 16 built-in Omnitrix features & modules. */
export const OMNITRIX_FEATURE_SPECS: readonly FeatureCheckSpec[] = [
  {
    id: "flyingWatch",
    name: "Flying Omnitrix Watch (Draggable In-T3 Dial)",
    files: [
      "apps/web/src/components/omnitrix/OmnitrixFlyingWatch.tsx",
      "apps/web/src/routes/_chat.tsx",
    ],
    marker: {
      file: "apps/web/src/components/omnitrix/OmnitrixFlyingWatch.tsx",
      pattern: "OmnitrixFlyingWatch",
    },
  },
  {
    id: "notchHud",
    name: "Native Electron Dynamic Notch HUD / Top-Bezel Pill",
    files: [
      "apps/desktop/src/omnitrix/OmnitrixOverlayManager.ts",
      "apps/desktop/src/omnitrix/overlayHtml.ts",
      "apps/desktop/src/omnitrix-overlay-preload.ts",
      "apps/web/src/components/omnitrix/OmnitrixDesktopBridge.tsx",
    ],
    marker: {
      file: "apps/desktop/src/omnitrix/OmnitrixOverlayManager.ts",
      pattern: "startOmnitrixOverlayManager",
    },
  },
  {
    id: "quickChat",
    name: "Native Floating Quick-Chat Overlay (Alt+Space)",
    files: [
      "apps/desktop/src/omnitrix/OmnitrixOverlayManager.ts",
      "apps/desktop/src/omnitrix/overlayHtml.ts",
    ],
    marker: {
      file: "apps/desktop/src/omnitrix/OmnitrixOverlayManager.ts",
      pattern: "toggleQuickChat",
    },
  },
  {
    id: "openDesignStudio",
    name: "Open Design Studio & Embedded Headless Engine",
    files: [
      "packages/provider-open-design/src/server/adapter.ts",
      "packages/provider-open-design/src/server/previewArtifact.ts",
      "packages/provider-open-design/src/server/daemon.ts",
      "apps/web/src/components/chat/OpenDesignComposerControls.tsx",
      "scripts/build-open-design-headless.mjs",
    ],
    marker: { file: "packages/provider-open-design/src/server/daemon.ts", pattern: "t3-od-daemon.mjs" },
  },
  {
    id: "promptEnhancer",
    name: "Prompt Enhancer (Web + Mobile + Notch v2)",
    files: [
      "packages/shared/src/enhancePromptTokens.ts",
      "apps/server/src/enhancePromptBuilder.ts",
      "apps/server/src/promptEnhancer/PromptEnhancerService.ts",
      "apps/web/src/enhancePromptSettings.ts",
      "apps/web/src/promptEnhancerStore.ts",
      "apps/web/src/components/chat/usePromptEnhancer.ts",
      "apps/web/src/components/chat/PromptEnhancerReviewBanner.tsx",
      "apps/web/src/components/chat/PromptEnhancerTrigger.tsx",
      "apps/web/src/components/settings/PromptEnhancerSettings.tsx",
      "apps/web/src/components/chat/ChatComposer.tsx",
      "apps/mobile/src/features/threads/promptEnhancerStore.ts",
      "apps/mobile/src/features/threads/ThreadComposer.tsx",
    ],
    marker: { file: "apps/server/src/ws.ts", pattern: "serverEnhancePrompt" },
  },
  {
    id: "previewStudio",
    name: "Interactive Chat Preview Studio",
    files: [
      "apps/web/src/components/chat/HtmlRenderDialog.tsx",
      "apps/web/src/components/chat/HtmlRenderStudioPanels.tsx",
      "apps/web/src/components/chat/htmlRenderExport.ts",
    ],
    marker: { file: "apps/web/src/components/chat/HtmlRenderStudioPanels.tsx", pattern: "HtmlRenderInspectPanel" },
  },
  {
    id: "inlineMediaAndReasoning",
    name: "Inline Chat Media Previews & Live Reasoning Stream",
    files: [
      "apps/web/src/components/ChatMarkdown.tsx",
      "apps/web/src/components/chat/MarkdownFileLink.tsx",
      "apps/web/src/components/chat/TimelineWorkGroupRows.tsx",
    ],
  },
  {
    id: "projectsRail",
    name: "Projects Sidebar Rail & Smart Icon Generator",
    files: [
      "apps/web/src/components/ProjectsSidebar.tsx",
      "apps/web/src/components/Sidebar.tsx",
      "apps/web/src/components/settings/ProjectIconPickerDialog.tsx",
    ],
    marker: { file: "apps/web/src/components/ProjectsSidebar.tsx", pattern: "generateSmartProjectIcon" },
  },
  {
    id: "artifactsExplorer",
    name: "Finder-Style Project Artifacts Browser & Quick Look",
    files: [
      "apps/web/src/components/ProjectArtifactsDialog.tsx",
      "apps/web/src/components/projectArtifacts.ts",
    ],
    marker: { file: "apps/web/src/components/ProjectArtifactsDialog.tsx", pattern: "export function ProjectArtifacts" },
  },
  {
    id: "pooledUsage",
    name: "Multi-Account Pooled Usage Dashboard",
    files: [
      "apps/web/src/components/usage/UsagePage.tsx",
      "apps/web/src/components/usage/UsageLimitsPooled.tsx",
      "apps/web/src/components/usage/UsageHoverPreview.tsx",
    ],
    marker: { file: "apps/web/src/components/usage/UsageLimitsPooled.tsx", pattern: "UsageLimitsPooled" },
  },
  {
    id: "enhancedModelPicker",
    name: "Upgraded Model Picker & Credit Tier Badges",
    files: [
      "apps/web/src/components/chat/modelCreditTier.ts",
      "apps/web/src/components/chat/ModelPickerContent.tsx",
      "apps/web/src/components/chat/ModelListRow.tsx",
    ],
  },
  {
    id: "omnitrixControlCenter",
    name: "Dedicated T3 Settings → Omnitrix Control Center & Upstream Sync",
    files: [
      "apps/web/src/routes/_chat.settings.omnitrix.tsx",
      "apps/web/src/components/settings/OmnitrixSettingsPanel.tsx",
      "apps/web/src/components/settings/CustomUpdateSection.tsx",
    ],
  },
  {
    id: "clipsAndDrops",
    name: "Clipboard History, Screenshot Clips & File Drop Shelf",
    files: [
      "apps/desktop/src/omnitrix/clipboardHistory.ts",
      "apps/web/src/components/omnitrix/clipboardStore.ts",
      "packages/shared/src/omnitrixDrop.ts",
    ],
    marker: {
      file: "apps/desktop/src/omnitrix/clipboardHistory.ts",
      pattern: "createClipboardHistory",
    },
  },
  {
    id: "unifiedProviderImport",
    name: "Unified Provider Chat Import Flow",
    files: [
      "apps/server/src/providerImport/ProviderImportService.ts",
      "apps/web/src/components/import/ProviderImportFlow.tsx",
      "packages/contracts/src/providerImport.ts",
    ],
    marker: {
      file: "apps/server/src/providerImport/ProviderImportService.ts",
      pattern: "ProviderImportService",
    },
  },
  {
    id: "appTester",
    name: "App Tester",
    files: [
      "packages/contracts/src/tester.ts",
      "apps/server/src/tester/TesterService.ts",
      "apps/server/src/tester/OracleSidecar.ts",
      "apps/server/src/tester/LoopController.ts",
      "apps/server/src/tester/vision/OmnitrixVisionAgent.ts",
      "apps/server/src/tester/providers/PlaywrightProvider.ts",
      "apps/web/src/components/tester/TesterPanel.tsx",
    ],
    marker: {
      file: "apps/server/src/tester/TesterService.ts",
      pattern: "class TesterService",
    },
  },
  {
    id: "usageReserves",
    name: "Usage Reserves & Quota Guardrails",
    files: [
      "apps/server/src/usage/UsageReserveGate.ts",
      "apps/web/src/components/usage/UsageReserves.tsx",
    ],
    marker: {
      file: "apps/server/src/usage/UsageReserveGate.ts",
      pattern: "UsageReserveGate",
    },
  },
  {
    id: "brainstorm",
    name: "Brainstorm (MagicPath Canvas & Unified External MCP Gateway)",
    files: [
      "packages/contracts/src/externalMcp.ts",
      "apps/server/src/mcp/ExternalMcpService.ts",
      "apps/server/src/mcp/ExternalMcpHttp.ts",
      "apps/web/src/brainstormStore.ts",
      "apps/web/src/browser/BrainstormBrowserHost.tsx",
      "apps/web/src/components/brainstorm/BrainstormPanel.tsx",
      "apps/web/src/components/brainstorm/BrainstormArtifactsTray.tsx",
      "apps/web/src/components/brainstorm/brainstormBoards.ts",
      "apps/web/src/components/brainstorm/brainstormPrompts.ts",
      "apps/web/src/components/settings/omnitrix/OmnitrixBrainstormSection.tsx",
    ],
    marker: {
      file: "apps/server/src/mcp/ExternalMcpService.ts",
      pattern: "ExternalMcpService",
    },
  },
  {
    id: "agentDesktop",
    name: "Agent Desktop (Shared Computer Control & Live View)",
    files: [
      "apps/server/src/desktop/DesktopControl.ts",
      "apps/server/src/desktop/CuaDriver.ts",
      "apps/server/src/desktop/driverInstall.ts",
      "apps/server/src/desktop/viewRoute.ts",
      "apps/server/src/mcp/toolkits/desktop/tools.ts",
      "apps/server/src/mcp/toolkits/desktop/handlers.ts",
      "apps/web/src/components/settings/omnitrix/OmnitrixDesktopSection.tsx",
    ],
    marker: {
      file: "apps/server/src/desktop/DesktopControl.ts",
      pattern: "DESKTOP_VIEW_PREFIX",
    },
  },
];

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/, "")
      .split("-")[0]!
      .split(".")
      .map((n) => Number(n) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

export type ModpackBaseAppDecision =
  | { readonly action: "use-installed"; readonly warning?: string }
  | {
      readonly action: "fetch-matching-mac";
      readonly targetVersion: string;
      readonly installedVersion: string | null;
    }
  | {
      readonly action: "mismatch-error";
      readonly targetVersion: string;
      readonly installedVersion: string;
      readonly reason: string;
    };

/**
 * Decides how `install` / `update` should handle differences between the user's installed
 * official T3 Code version and the version recorded in `omnitrix-manifest.json`.
 */
export function resolveModpackBaseAppDecision(params: {
  platform: NodeJS.Platform;
  officialVersion: string | null;
  manifestVersion: string | null;
  allowMismatch?: boolean;
}): ModpackBaseAppDecision {
  const { platform, officialVersion, manifestVersion, allowMismatch } = params;
  if (!manifestVersion) {
    return { action: "use-installed" };
  }
  if (allowMismatch) {
    if (officialVersion && compareSemver(officialVersion, manifestVersion) !== 0) {
      return {
        action: "use-installed",
        warning: `Installed T3 Code ${officialVersion} differs from mod-pack target ${manifestVersion} (continuing because --allow-version-mismatch was set).`,
      };
    }
    return { action: "use-installed" };
  }
  if (officialVersion && compareSemver(officialVersion, manifestVersion) === 0) {
    return { action: "use-installed" };
  }
  if (platform === "darwin") {
    return {
      action: "fetch-matching-mac",
      targetVersion: manifestVersion,
      installedVersion: officialVersion,
    };
  }
  if (!officialVersion) {
    return {
      action: "use-installed",
      warning: `Could not detect installed official T3 Code version; proceeding with mod-pack built for T3 Code ${manifestVersion}.`,
    };
  }
  return {
    action: "mismatch-error",
    targetVersion: manifestVersion,
    installedVersion: officialVersion,
    reason: `Installed official T3 Code is v${officialVersion}, but this Omnitrix mod-pack was built for v${manifestVersion}. Install T3 Code v${manifestVersion} from https://github.com/pingdotgg/t3code/releases/tag/v${manifestVersion} (or wait for an Omnitrix release targeting v${officialVersion}), or pass --allow-version-mismatch to force.`,
  };
}

/**
 * What to build Omnitrix on Windows from: official T3 Code when it is the version the release needs,
 * otherwise an installed Omnitrix already built on that version. Nothing on Windows can fetch an
 * older T3 Code, and official T3 Code keeps updating itself.
 */
export function windowsBaseApp(
  installs: {
    readonly officialAppPath: string | null;
    readonly officialVersion: string | null;
    readonly omnitrixAppPath: string;
  },
  wanted: string | null,
  allowMismatch?: boolean,
): string {
  const decision = resolveModpackBaseAppDecision({
    platform: "win32",
    officialVersion: installs.officialVersion,
    manifestVersion: wanted,
    allowMismatch,
  });
  if (decision.action !== "mismatch-error" && installs.officialAppPath) return installs.officialAppPath;
  if (wanted && readWindowsAppVersion(installs.omnitrixAppPath) === wanted) return installs.omnitrixAppPath;
  throw new Error(decision.action === "mismatch-error" ? decision.reason : "Official T3 Code was not found.");
}

export interface FeatureVerifyResult {
  id: string;
  name: string;
  ok: boolean;
  missingFiles: string[];
}

export function verifySourceFeatures(repoDir: string): {
  allOk: boolean;
  features: FeatureVerifyResult[];
} {
  const features: FeatureVerifyResult[] = [];
  for (const spec of OMNITRIX_FEATURE_SPECS) {
    let ok = true;
    const missingFiles: string[] = [];
    for (const rel of spec.files) {
      if (!fs.existsSync(path.join(repoDir, rel))) {
        ok = false;
        missingFiles.push(rel);
      }
    }
    if (ok && spec.marker) {
      const full = path.join(repoDir, spec.marker.file);
      if (!fs.existsSync(full) || !fs.readFileSync(full, "utf8").includes(spec.marker.pattern)) {
        ok = false;
        missingFiles.push(`${spec.marker.file} (missing ${spec.marker.pattern})`);
      }
    }
    features.push({ id: spec.id, name: spec.name, ok, missingFiles });
  }
  return { allOk: features.every((f) => f.ok), features };
}

export interface DetectedT3Install {
  platform: "darwin" | "win32" | "linux";
  officialAppPath: string | null;
  officialVersion: string | null;
  omnitrixAppPath: string;
  omnitrixInstalled: boolean;
  legacyCustomApps: string[];
}

export function computeAsarHeaderHash(asarBuffer: Buffer): string {
  const headerSize = asarBuffer.readUInt32LE(12);
  const headerStr = asarBuffer.toString("utf8", 16, 16 + headerSize);
  return crypto.createHash("sha256").update(headerStr).digest("hex");
}

export const OMNITRIX_BUNDLE_ID = "com.t3tools.omnitrix";
export const OMNITRIX_DISPLAY_NAME = "T3 Omnitrix";
export const OMNITRIX_IDENTITY_MARKER_FILE = "omnitrix-identity.json";

export function patchInfoPlistAsarHash(plistContent: string, newHash: string): string {
  return plistContent.replace(
    /(<key>Resources\/app\.asar<\/key>\s*<dict>[\s\S]*?<key>hash<\/key>\s*<string>)[a-f0-9]+(<\/string>)/,
    `$1${newHash}$2`,
  );
}

function replaceOrInsertPlistString(plistContent: string, key: string, value: string): string {
  const re = new RegExp(`(<key>${key}<\\/key>\\s*<string>)[^<]*(<\\/string>)`);
  if (re.test(plistContent)) {
    return plistContent.replace(re, `$1${value}$2`);
  }
  return plistContent.replace(
    /<\/dict>\s*<\/plist>/,
    `\t<key>${key}</key>\n\t<string>${value}</string>\n</dict>\n</plist>`,
  );
}

/**
 * Gives T3 Omnitrix its own macOS bundle identity (separate bundle id, display name, and URL
 * schemes) so it can run side-by-side with official T3 Code without hijacking `t3code://` links
 * or colliding on single-instance locks.
 */
export function patchInfoPlistIdentity(plistContent: string): string {
  let updated = replaceOrInsertPlistString(plistContent, "CFBundleIdentifier", OMNITRIX_BUNDLE_ID);
  // Keep CFBundleName matching the upstream Electron Helper*.app names in Contents/Frameworks/
  // (Electron resolves `<CFBundleName> Helper.app` at boot and aborts if renamed without renaming helpers).
  updated = replaceOrInsertPlistString(updated, "CFBundleDisplayName", OMNITRIX_DISPLAY_NAME);
  // Strip official t3code URL schemes so official T3 Code owns t3code:// links.
  updated = updated.replace(/[ \t]*<string>t3code(?:-dev)?<\/string>\r?\n?/g, "");
  if (!updated.includes("<string>t3omnitrix</string>")) {
    if (updated.includes("<key>CFBundleURLSchemes</key>")) {
      updated = updated.replace(
        /(<key>CFBundleURLSchemes<\/key>\s*<array>)/,
        "$1\n\t\t\t\t<string>t3omnitrix</string>",
      );
    } else {
      updated = updated.replace(
        /<\/dict>\s*<\/plist>/,
        `\t<key>CFBundleURLTypes</key>\n\t<array>\n\t\t<dict>\n\t\t\t<key>CFBundleURLName</key>\n\t\t\t<string>${OMNITRIX_DISPLAY_NAME}</string>\n\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>t3omnitrix</string>\n\t\t\t</array>\n\t\t</dict>\n\t</array>\n</dict>\n</plist>`,
      );
    }
  }
  return updated;
}

/** Where an Omnitrix bundle keeps its identity marker (`Contents/Resources` on macOS, `resources` on Windows). */
export function omnitrixIdentityMarkerPath(
  appPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "darwin"
    ? path.join(appPath, "Contents", "Resources", OMNITRIX_IDENTITY_MARKER_FILE)
    : path.join(appPath, "resources", OMNITRIX_IDENTITY_MARKER_FILE);
}

export function hasIsolatedOmnitrixIdentity(
  appPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!appPath || !fs.existsSync(appPath)) return false;
  const markerPath = omnitrixIdentityMarkerPath(appPath, platform);
  if (fs.existsSync(markerPath)) return true;
  if (platform === "darwin") {
    const plistPath = path.join(appPath, "Contents", "Info.plist");
    if (fs.existsSync(plistPath)) {
      const content = fs.readFileSync(plistPath, "utf8");
      if (content.includes(`<string>${OMNITRIX_BUNDLE_ID}</string>`)) return true;
    }
  }
  return false;
}

/**
 * What an installed Omnitrix build records about itself. `releaseTag` is null for builds made from a
 * local checkout, which therefore never claim to be behind a published release.
 */
export interface OmnitrixBuildMetadata {
  readonly releaseTag: string | null;
  readonly t3Version: string | null;
  readonly commit: string | null;
  readonly builtAt: string | null;
}

export function writeOmnitrixIdentityMarker(
  resourcesDir: string,
  meta?: Partial<OmnitrixBuildMetadata> | null,
): void {
  fs.mkdirSync(resourcesDir, { recursive: true });
  fs.writeFileSync(
    path.join(resourcesDir, OMNITRIX_IDENTITY_MARKER_FILE),
    `${JSON.stringify(
      {
        app: "t3-omnitrix",
        bundleId: OMNITRIX_BUNDLE_ID,
        displayName: OMNITRIX_DISPLAY_NAME,
        isolatedData: true,
        ...(meta
          ? {
              releaseTag: meta.releaseTag ?? null,
              t3Version: meta.t3Version ?? null,
              commit: meta.commit ?? null,
              builtAt: meta.builtAt ?? null,
            }
          : {}),
      },
      null,
      2,
    )}\n`,
  );
}

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

export interface OmnitrixIdentityMetadata extends OmnitrixBuildMetadata {
  /**
   * True when the build wrote its metadata at all. A local build records `releaseTag: null` on purpose;
   * a build from before metadata existed records nothing, so its install record is still the best source.
   */
  readonly recorded: boolean;
}

/**
 * Reads the build metadata an Omnitrix bundle recorded about itself. Returns null when the bundle has
 * no identity marker at all.
 */
export function readOmnitrixIdentityMetadata(
  appPath: string,
  platform: NodeJS.Platform = process.platform,
): OmnitrixIdentityMetadata | null {
  try {
    const raw = JSON.parse(fs.readFileSync(omnitrixIdentityMarkerPath(appPath, platform), "utf8")) as Record<
      string,
      unknown
    >;
    return {
      releaseTag: nonEmptyString(raw["releaseTag"]),
      t3Version: nonEmptyString(raw["t3Version"]),
      commit: nonEmptyString(raw["commit"]),
      builtAt: nonEmptyString(raw["builtAt"]),
      recorded: "releaseTag" in raw || "builtAt" in raw,
    };
  } catch {
    return null;
  }
}

/** True for a bundle that is T3 Omnitrix: its identity marker, its bundle id, or its own app name. */
export function isOmnitrixBundle(appPath: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!appPath || !fs.existsSync(appPath)) return false;
  return hasIsolatedOmnitrixIdentity(appPath, platform) || /t3 omnitrix/i.test(path.basename(appPath));
}

/**
 * Resolves an explicitly named Omnitrix app (for example the bundle the running app lives in) and
 * refuses anything that is not one, because an update swaps this path out wholesale.
 */
export function resolveExplicitOmnitrixAppPath(
  explicitPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const resolved = path.resolve(explicitPath);
  if (platform === "darwin" && !resolved.endsWith(".app")) {
    throw new Error(`"${resolved}" is not an app bundle.`);
  }
  if (!isOmnitrixBundle(resolved, platform)) {
    throw new Error(`"${resolved}" is not a T3 Omnitrix app, so it was left alone.`);
  }
  return resolved;
}

function readMacAppVersion(appPath: string): string | null {
  const plist = path.join(appPath, "Contents", "Info.plist");
  if (!fs.existsSync(plist)) return null;
  const content = fs.readFileSync(plist, "utf8");
  const match = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(content);
  return match?.[1] ? match[1].trim() : null;
}

/**
 * Finds the installed apps. `explicitOmnitrixAppPath` names the Omnitrix bundle that is actually running
 * (for example one dragged to /Applications from a DMG), instead of assuming the default install folder.
 */
/** The T3 Code version a Windows install carries, or `null` when it can't be read. */
export function readWindowsAppVersion(appPath: string): string | null {
  try {
    const manifest = readAsarFile(path.join(appPath, "resources", "app.asar"), "package.json");
    const version: unknown = manifest ? JSON.parse(manifest.toString("utf8")).version : null;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/** Windows' own tar. Git's, when first on PATH, takes `C:` for the name of another computer. */
export function tarCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
}

export function detectT3Installs(
  homeDir: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  explicitOmnitrixAppPath?: string | null,
): DetectedT3Install {
  if (platform === "darwin") {
    const officialCandidates = [
      "/Applications/T3 Code.app",
      "/Applications/T3 Code (Beta).app",
      "/Applications/T3 Code (Alpha).app",
      "/Applications/T3 Code (Nightly).app",
    ];
    const officialAppPath = officialCandidates.find((p) => fs.existsSync(p)) ?? null;
    const officialVersion = officialAppPath ? readMacAppVersion(officialAppPath) : null;
    const omnitrixAppPath = explicitOmnitrixAppPath
      ? resolveExplicitOmnitrixAppPath(explicitOmnitrixAppPath, platform)
      : path.join(homeDir, "Applications", "T3 Omnitrix.app");
    const legacyCandidates = [path.join(homeDir, "Applications", "T3 Code Projects.app")];
    return {
      platform: "darwin",
      officialAppPath,
      officialVersion,
      omnitrixAppPath,
      omnitrixInstalled: fs.existsSync(omnitrixAppPath),
      legacyCustomApps: legacyCandidates.filter((p) => fs.existsSync(p)),
    };
  }

  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(homeDir, "AppData", "Local");
    const programsDir = path.join(localAppData, "Programs");
    const candidates = [
      // Where the official installer puts it: its package name, not its display name.
      path.join(programsDir, "t3code"),
      path.join(programsDir, "T3 Code"),
      path.join(programsDir, "t3-code"),
      path.join(programsDir, "T3 Code (Beta)"),
    ];
    const officialAppPath = candidates.find((p) => fs.existsSync(p)) ?? null;
    const omnitrixAppPath = explicitOmnitrixAppPath
      ? resolveExplicitOmnitrixAppPath(explicitOmnitrixAppPath, platform)
      : path.join(programsDir, "T3 Omnitrix");
    return {
      platform: "win32",
      officialAppPath,
      officialVersion: officialAppPath ? readWindowsAppVersion(officialAppPath) : null,
      omnitrixAppPath,
      omnitrixInstalled: fs.existsSync(omnitrixAppPath),
      legacyCustomApps: [],
    };
  }

  return {
    platform: "linux",
    officialAppPath: null,
    officialVersion: null,
    omnitrixAppPath: path.join(homeDir, ".local", "share", "t3-omnitrix"),
    omnitrixInstalled: false,
    legacyCustomApps: [],
  };
}

export function runExec(
  cmd: string,
  args: string[],
  opts: { cwd?: string; check?: boolean; env?: NodeJS.ProcessEnv } = {},
): string {
  const res = childProcess.spawnSync(cmd, args, {
    cwd: opts.cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: { ...process.env, ...(opts.env ?? {}) },
  });
  if (opts.check !== false && res.status !== 0) {
    throw new Error(
      `Command failed: ${cmd} ${args.join(" ")}\n${res.stderr || res.stdout || `exit ${res.status}`}`,
    );
  }
  return (res.stdout ?? "").trim();
}

export const ASAR_ACTION = "__asar";

/** `extract <archive> <dir>` or `pack <dir> <archive> [--unpack <glob>]`, as the asar CLI takes them. */
export async function runBundledAsar(args: readonly string[]): Promise<void> {
  const asar = (await import("@electron/asar")).default;
  const [command, from, to, flag, glob] = args;
  if (command === "extract" && from && to) asar.extractAll(from, to);
  else if (command === "pack" && from && to) {
    await asar.createPackageWithOptions(from, to, flag === "--unpack" && glob ? { unpack: glob } : {});
  } else throw new Error(`Unknown asar command: ${args.join(" ")}`);
}

export function runAsar(
  asarRunner: { kind: "bin"; path: string } | { kind: "npx" },
  asarArgs: string[],
): string {
  if (asarRunner.kind === "bin") {
    return runExec(process.execPath, [asarRunner.path, ...asarArgs]);
  }
  // The packaged repacker carries asar itself, so updating needs no Node, npm or network for it.
  const self = process.argv[1];
  if (self?.endsWith("omnitrix-repack.mjs")) {
    return runExec(process.execPath, [self, ASAR_ACTION, ...asarArgs]);
  }
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  return runExec(npxCmd, ["--yes", "@electron/asar@3.4.1", ...asarArgs]);
}

/** Oldest macOS the drag watcher is built for; both Apple Silicon and Intel Macs run it. */
const DRAG_WATCHER_MIN_MACOS = "12.0";

/**
 * Compiles the macOS Swift drag watcher helper when swiftc is available. The mod-pack is shared by every
 * Mac, so it builds for Apple Silicon and Intel and joins them with `lipo`; when a slice can't be built
 * (for example the SDK lacks one) it falls back to a build for this Mac alone.
 */
export function buildMacDragWatcher(sourceRepo: string, outBinPath: string): string | null {
  if (process.platform !== "darwin") return null;
  const swiftSrc = path.join(sourceRepo, "apps", "desktop", "src", "omnitrix", "dragWatcher.swift");
  if (!fs.existsSync(swiftSrc)) return null;
  fs.mkdirSync(path.dirname(outBinPath), { recursive: true });

  const sliceDir = fs.mkdtempSync(path.join(path.dirname(outBinPath), ".drag-watcher-"));
  try {
    const slices = (["arm64", "x86_64"] as const).map((arch) => {
      const out = path.join(sliceDir, arch);
      runExec(
        "xcrun",
        ["swiftc", "-O", swiftSrc, "-target", `${arch}-apple-macos${DRAG_WATCHER_MIN_MACOS}`, "-o", out],
        { cwd: sourceRepo },
      );
      return out;
    });
    runExec("lipo", ["-create", ...slices, "-output", outBinPath]);
  } catch {
    fs.rmSync(outBinPath, { force: true });
    runExec("xcrun", ["swiftc", "-O", swiftSrc, "-o", outBinPath], { cwd: sourceRepo });
  } finally {
    fs.rmSync(sliceDir, { recursive: true, force: true });
  }
  fs.chmodSync(outBinPath, 0o755);
  return outBinPath;
}

function patchExtractedAsarDir(params: {
  tmpDir: string;
  webDistDir: string;
  serverDistDir: string;
  desktopDistDir?: string | null;
}): void {
  const { tmpDir, webDistDir, serverDistDir, desktopDistDir } = params;

  const serverTargets = [
    path.join(tmpDir, "node_modules", "t3", "dist"),
    path.join(tmpDir, "apps", "server", "dist"),
  ];
  for (const targetServer of serverTargets) {
    if (fs.existsSync(targetServer)) {
      fs.rmSync(targetServer, { recursive: true, force: true });
      fs.cpSync(serverDistDir, targetServer, { recursive: true });
      const clientDir = path.join(targetServer, "client");
      fs.rmSync(clientDir, { recursive: true, force: true });
      fs.cpSync(webDistDir, clientDir, { recursive: true });
    }
  }
  const primaryClientDir = path.join(tmpDir, "apps", "server", "dist", "client");
  // Windows keeps its server in server.asar, so this archive has no server to give a web app to.
  if (fs.existsSync(path.join(tmpDir, "apps", "server")) && !fs.existsSync(path.join(primaryClientDir, "index.html"))) {
    fs.mkdirSync(primaryClientDir, { recursive: true });
    fs.cpSync(webDistDir, primaryClientDir, { recursive: true });
  }
  for (const targetWeb of [
    path.join(tmpDir, "node_modules", "@t3tools", "web", "dist"),
    path.join(tmpDir, "apps", "web", "dist"),
  ]) {
    if (fs.existsSync(targetWeb)) {
      fs.rmSync(targetWeb, { recursive: true, force: true });
      fs.cpSync(webDistDir, targetWeb, { recursive: true });
    }
  }

  // Patch Electron main + preload + Omnitrix native overlays (Notch HUD & Floating Quick Chat)
  if (desktopDistDir && fs.existsSync(path.join(desktopDistDir, "main.cjs"))) {
    const targetDesktopDist = path.join(tmpDir, "apps", "desktop", "dist-electron");
    if (fs.existsSync(targetDesktopDist)) {
      fs.rmSync(targetDesktopDist, { recursive: true, force: true });
      fs.cpSync(desktopDistDir, targetDesktopDist, { recursive: true });
    }
  }
}

const ASAR_UNPACK_GLOB =
  "{**/*.node,**/*.dylib,**/*.dll,**/*.so,**/*.so.*,**/node_modules/@ff-labs/**/*,**/node_modules/@yuuang/**/*,**/node_modules/@koromix/**/*,**/node_modules/@clerk/**/*,**/node_modules/node-pty/**/*}";

export function repackMacAppFromDists(params: {
  upstreamAppPath: string;
  targetAppPath: string;
  asarBinPath?: string | null;
  webDistDir: string;
  serverDistDir: string;
  desktopDistDir?: string | null;
  openDesignHeadlessDir?: string | null;
  iconIcnsPath?: string | null;
  /** Recorded in the bundle's identity marker so the app can tell which release it is. */
  buildMeta?: Partial<OmnitrixBuildMetadata> | null;
  workDir: string;
}): { appPath: string; asarIntegrity: string } {
  const {
    upstreamAppPath,
    targetAppPath,
    asarBinPath,
    webDistDir,
    serverDistDir,
    desktopDistDir,
    openDesignHeadlessDir,
    iconIcnsPath,
    buildMeta,
    workDir,
  } = params;

  if (!fs.existsSync(upstreamAppPath)) {
    throw new Error(`Official T3 Code app not found at ${upstreamAppPath}`);
  }

  const asarRunner = asarBinPath ? ({ kind: "bin", path: asarBinPath } as const) : ({ kind: "npx" } as const);

  // Always copy the full official bundle so Electron framework, native modules and Info.plist
  // stay in sync (official app is NEVER modified). Use `ditto` on macOS to preserve symlinks.
  fs.mkdirSync(path.dirname(targetAppPath), { recursive: true });
  if (path.resolve(upstreamAppPath) !== path.resolve(targetAppPath)) {
    fs.rmSync(targetAppPath, { recursive: true, force: true });
    runExec("ditto", [upstreamAppPath, targetAppPath]);
  }

  const resourcesDir = path.join(targetAppPath, "Contents", "Resources");
  const asarPath = path.join(resourcesDir, "app.asar");
  const tmpDir = path.join(workDir, "_omnitrix_repack_tmp");
  fs.rmSync(tmpDir, { recursive: true, force: true });

  runAsar(asarRunner, ["extract", asarPath, tmpDir]);
  patchExtractedAsarDir({ tmpDir, webDistDir, serverDistDir, desktopDistDir });
  runAsar(asarRunner, ["pack", tmpDir, asarPath, "--unpack", ASAR_UNPACK_GLOB]);
  fs.rmSync(tmpDir, { recursive: true, force: true });

  writeOmnitrixIdentityMarker(resourcesDir, buildMeta);

  const asarIntegrity = computeAsarHeaderHash(fs.readFileSync(asarPath));
  const plistPath = path.join(targetAppPath, "Contents", "Info.plist");
  if (fs.existsSync(plistPath)) {
    let updatedPlist = patchInfoPlistAsarHash(fs.readFileSync(plistPath, "utf8"), asarIntegrity);
    updatedPlist = patchInfoPlistIdentity(updatedPlist);
    fs.writeFileSync(plistPath, updatedPlist);
  }

  if (openDesignHeadlessDir && fs.existsSync(path.join(openDesignHeadlessDir, ".build-fingerprint.json"))) {
    const targetOdDir = path.join(resourcesDir, "open-design-headless");
    const srcFp = fs.readFileSync(path.join(openDesignHeadlessDir, ".build-fingerprint.json"), "utf8");
    const dstFpPath = path.join(targetOdDir, ".build-fingerprint.json");
    const dstFp = fs.existsSync(dstFpPath) ? fs.readFileSync(dstFpPath, "utf8") : null;
    if (dstFp !== srcFp) {
      fs.rmSync(targetOdDir, { recursive: true, force: true });
      fs.cpSync(openDesignHeadlessDir, targetOdDir, { recursive: true, verbatimSymlinks: true });
    }
  }

  // Bundle the zero-permission Swift drag watcher (auto-drop notch shelf + Mission Control guard).
  if (desktopDistDir) {
    const srcWatcher = path.join(desktopDistDir, "omnitrix-drag-watcher");
    if (fs.existsSync(srcWatcher)) {
      const dstWatcher = path.join(resourcesDir, "omnitrix-drag-watcher");
      fs.copyFileSync(srcWatcher, dstWatcher);
      fs.chmodSync(dstWatcher, 0o755);
    }
  }

  // Apply custom T3 Omnitrix macOS app icon if included in the mod-pack
  if (iconIcnsPath && fs.existsSync(iconIcnsPath)) {
    const iconCandidates = ["icon.icns", "electron.icns"];
    for (const iconName of iconCandidates) {
      const targetIcon = path.join(resourcesDir, iconName);
      if (fs.existsSync(targetIcon)) {
        fs.copyFileSync(iconIcnsPath, targetIcon);
      }
    }
  }

  // A quarantine flag copied from a browser-downloaded T3 Code makes Gatekeeper reject the re-signed copy.
  runExec("xattr", ["-cr", targetAppPath], { check: false });
  // Signed with this Mac's own certificate, so granted folder permissions survive updates.
  withSigningIdentity((identity) => {
    const watcher = path.join(resourcesDir, "omnitrix-drag-watcher");
    if (fs.existsSync(watcher)) {
      runExec("codesign", ["--force", ...identity, watcher], { check: true });
    }
    runExec("codesign", ["--force", "--deep", ...identity, targetAppPath], { check: true });
  });
  return { appPath: targetAppPath, asarIntegrity };
}

/**
 * Packaged T3 Code for Windows starts its server and serves its web app from `server.asar`, so this
 * is where Omnitrix's builds of both have to go. `app.asar` only holds the desktop shell there.
 */
function patchWindowsServerArchive(params: {
  upstreamAppPath: string;
  targetAppPath: string;
  webDistDir: string;
  serverDistDir: string;
  workDir: string;
}): void {
  const source = path.join(params.upstreamAppPath, "resources", "server.asar");
  if (!fs.existsSync(source)) return;
  const target = path.join(params.targetAppPath, "resources", "server.asar");

  const staged = path.join(params.workDir, "_omnitrix_server_dist");
  fs.rmSync(staged, { recursive: true, force: true });
  // Without source maps, as the official build ships it: they would double its size.
  const shipped = { recursive: true, filter: (file: string) => !file.endsWith(".map") };
  fs.cpSync(params.serverDistDir, staged, shipped);
  fs.rmSync(path.join(staged, "client"), { recursive: true, force: true });
  fs.cpSync(params.webDistDir, path.join(staged, "client"), shipped);

  if (path.resolve(source) !== path.resolve(target) && fs.existsSync(`${source}.unpacked`)) {
    fs.rmSync(`${target}.unpacked`, { recursive: true, force: true });
    fs.cpSync(`${source}.unpacked`, `${target}.unpacked`, { recursive: true, verbatimSymlinks: true });
  }
  replaceAsarDirectory({ source, target, directory: "apps/server/dist", from: staged });
  fs.rmSync(staged, { recursive: true, force: true });
  if (!readAsarFile(target, "apps/server/dist/bin.mjs")) {
    throw new Error("The Omnitrix server is missing from the rebuilt app. Run the installer again.");
  }
}

export function repackWinAppFromDists(params: {
  upstreamAppPath: string;
  targetAppPath: string;
  asarBinPath?: string | null;
  webDistDir: string;
  serverDistDir: string;
  desktopDistDir?: string | null;
  /** Recorded in the bundle's identity marker so the app can tell which release it is. */
  buildMeta?: Partial<OmnitrixBuildMetadata> | null;
  workDir: string;
}): { appPath: string; asarIntegrity: string } {
  const {
    upstreamAppPath,
    targetAppPath,
    asarBinPath,
    webDistDir,
    serverDistDir,
    desktopDistDir,
    buildMeta,
    workDir,
  } = params;

  if (!fs.existsSync(upstreamAppPath)) {
    throw new Error(`Official T3 Code folder not found at ${upstreamAppPath}`);
  }

  const asarRunner = asarBinPath ? ({ kind: "bin", path: asarBinPath } as const) : ({ kind: "npx" } as const);

  fs.mkdirSync(path.dirname(targetAppPath), { recursive: true });
  if (!fs.existsSync(targetAppPath)) {
    fs.cpSync(upstreamAppPath, targetAppPath, { recursive: true, verbatimSymlinks: true });
  } else {
    const upAsar = path.join(upstreamAppPath, "resources", "app.asar");
    const dstAsar = path.join(targetAppPath, "resources", "app.asar");
    if (fs.existsSync(upAsar) && path.resolve(upAsar) !== path.resolve(dstAsar)) {
      fs.copyFileSync(upAsar, dstAsar);
    }
    const upUnpacked = path.join(upstreamAppPath, "resources", "app.asar.unpacked");
    const dstUnpacked = path.join(targetAppPath, "resources", "app.asar.unpacked");
    if (fs.existsSync(upUnpacked) && path.resolve(upUnpacked) !== path.resolve(dstUnpacked)) {
      fs.rmSync(dstUnpacked, { recursive: true, force: true });
      fs.cpSync(upUnpacked, dstUnpacked, { recursive: true, verbatimSymlinks: true });
    }
  }

  patchWindowsServerArchive({ upstreamAppPath, targetAppPath, webDistDir, serverDistDir, workDir });

  const asarPath = path.join(targetAppPath, "resources", "app.asar");
  const tmpDir = path.join(workDir, "_omnitrix_repack_tmp");
  fs.rmSync(tmpDir, { recursive: true, force: true });

  runAsar(asarRunner, ["extract", asarPath, tmpDir]);
  patchExtractedAsarDir({ tmpDir, webDistDir, serverDistDir, desktopDistDir });
  runAsar(asarRunner, ["pack", tmpDir, asarPath, "--unpack", ASAR_UNPACK_GLOB]);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  writeOmnitrixIdentityMarker(path.join(targetAppPath, "resources"), buildMeta);

  const asarIntegrity = computeAsarHeaderHash(fs.readFileSync(asarPath));
  return { appPath: targetAppPath, asarIntegrity };
}

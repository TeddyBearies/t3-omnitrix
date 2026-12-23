import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const read = (path: string) => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

function expoApp(cwd: string, platform: "ios" | "android") {
  const text = read(NodePath.join(cwd, "app.json"));
  if (!text) return null;
  try {
    const expo = (
      JSON.parse(text) as {
        expo?: { ios?: { bundleIdentifier?: string }; android?: { package?: string } };
      }
    ).expo;
    const id = platform === "ios" ? expo?.ios?.bundleIdentifier : expo?.android?.package;
    return id ? { appId: id, buildCommand: `npx expo run:${platform}` } : null;
  } catch {
    return null;
  }
}

function gradleApp(cwd: string) {
  const windows = NodeFS.existsSync("C:\\Windows");
  for (const root of ["", "android"]) {
    for (const file of ["app/build.gradle.kts", "app/build.gradle"]) {
      const appId = read(NodePath.join(cwd, root, file))?.match(
        /applicationId\s*=?\s*["']([\w.]+)["']/,
      )?.[1];
      if (!appId) continue;
      const gradle = windows ? "gradlew.bat" : "./gradlew";
      const install = `${gradle} installDebug`;
      return { appId, buildCommand: root ? `cd ${root} && ${install}` : install };
    }
  }
  return null;
}

function xcodeApp(cwd: string) {
  for (const root of ["", "ios"]) {
    let entries: string[];
    try {
      entries = NodeFS.readdirSync(NodePath.join(cwd, root));
    } catch {
      continue;
    }
    const project = entries.find((name) => name.endsWith(".xcodeproj"));
    if (!project) continue;
    const appId = read(NodePath.join(cwd, root, project, "project.pbxproj"))?.match(
      /PRODUCT_BUNDLE_IDENTIFIER = "?([\w.-]+)"?;/,
    )?.[1];
    // Xcode builds need a scheme and a destination nobody can guess, so only the id is offered.
    if (appId) return { appId };
  }
  // xtool builds SwiftPM apps on Windows (through WSL) and Linux: https://github.com/xtool-org/xtool
  const bundle = read(NodePath.join(cwd, "xtool.yml"))?.match(/bundleID:\s*([\w.-]+)/)?.[1];
  return bundle && NodeFS.existsSync(NodePath.join(cwd, "Package.swift"))
    ? { appId: bundle, buildCommand: "xtool dev" }
    : null;
}

/** Unity keeps each platform's id in its project settings. Building it is left to the person. */
function unityApp(cwd: string, platform: "ios" | "android") {
  const text = read(NodePath.join(cwd, "ProjectSettings", "ProjectSettings.asset"));
  const ids = text?.match(/\n {2}applicationIdentifier:((?:\r?\n {4}.*)+)/)?.[1];
  const appId = ids?.match(
    platform === "ios" ? /\n {4}iPhone:\s*([\w.-]+)/ : /\n {4}Android:\s*([\w.-]+)/,
  )?.[1];
  return appId ? { appId } : null;
}

/** The app this project builds for a platform, read from its own files. Never a guess. */
export function suggestPhoneApp(
  cwd: string,
  platform: "ios" | "android",
): { readonly suggestedAppId?: string; readonly suggestedBuildCommand?: string } {
  const found: { readonly appId: string; readonly buildCommand?: string } | null =
    expoApp(cwd, platform) ??
    unityApp(cwd, platform) ??
    (platform === "android" ? gradleApp(cwd) : xcodeApp(cwd));
  if (!found) return {};
  return {
    suggestedAppId: found.appId,
    ...(found.buildCommand ? { suggestedBuildCommand: found.buildCommand } : {}),
  };
}

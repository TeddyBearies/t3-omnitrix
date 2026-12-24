/**
 * The pinned Cua Driver build (https://github.com/trycua/cua, MIT) that Omnitrix uses. Omnitrix
 * keeps its own copy beside its data, so a driver the user installed for other tools is never
 * replaced, and an update is one directory swap. A download must match the hash below, and on
 * macOS also be signed by Cua.
 */
import * as Digest from "effect/crypto/Digest";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ProcessRunner from "../processRunner.ts";

export const DRIVER_VERSION = "0.84.1";
const CUA_TEAM = "YCK386LBJ7";
const RELEASE = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${DRIVER_VERSION}`;

/** SHA-256 of each release archive, from the release's `checksums.txt`. */
const ARCHIVES: Readonly<Record<string, { readonly build: string; readonly sha256: string }>> = {
  "darwin-arm64": {
    build: "darwin-arm64.tar.gz",
    sha256: "7e5dafe638814366f8d97bdb59eafbe06a5791503e05972e62941b68f13270a2",
  },
  "darwin-x64": {
    build: "darwin-x86_64.tar.gz",
    sha256: "5c71fc771ea2ab9b7928ca2807438fc9b4dbb152ab836f5d2a3c6eb5015951f1",
  },
  "win32-x64": {
    build: "windows-x86_64.zip",
    sha256: "73c012fa4b560ea4a7da4e506af82f18ed4fe64614b4f92f47a961cd9a749b3c",
  },
  "win32-arm64": {
    build: "windows-arm64.zip",
    sha256: "141d96162da4caff4860d029545619b81db9a57f7efcb45784cae5d47ee462f3",
  },
};

export class DriverInstallError extends Schema.TaggedError<DriverInstallError>()(
  "DriverInstallError",
  { message: Schema.String },
) {}
const fail = (message: string) => Effect.fail(new DriverInstallError({ message }));

export interface InstalledDriver {
  readonly binary: string;
  /** The macOS bundle that holds the permissions; `null` elsewhere. */
  readonly app: string | null;
  readonly version: string;
}

const parts = (version: string) => version.split(".").map(Number);
export const isAtLeast = (version: string, wanted: string): boolean => {
  const have = parts(version);
  for (const [index, need] of parts(wanted).entries()) {
    const has = have[index] ?? 0;
    if (has !== need) return has > need;
  }
  return true;
};

export const make = Effect.fn("driverInstall.make")(function* (stateDir: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processes = yield* ProcessRunner.ProcessRunner;
  const digest = yield* Digest.Digest;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;

  const archive = ARCHIVES[`${platform}-${architecture}`];
  const managed = path.join(stateDir, "desktop", `cua-driver-${DRIVER_VERSION}`);
  const bundled = (app: string) => ({
    app,
    binary: path.join(app, "Contents", "MacOS", "cua-driver"),
  });

  /** Omnitrix's copy first, then one the user installed, if it is new enough. */
  const candidates: ReadonlyArray<{ readonly app: string | null; readonly binary: string }> =
    platform === "darwin"
      ? [
          bundled(path.join(managed, "CuaDriver.app")),
          bundled("/Applications/CuaDriver.app"),
          bundled(path.join(home, "Applications", "CuaDriver.app")),
        ]
      : platform === "win32"
        ? [
            { app: null, binary: path.join(managed, "cua-driver.exe") },
            {
              app: null,
              binary: path.join(
                environment["LOCALAPPDATA"] ?? path.join(home, "AppData", "Local"),
                "Programs",
                "Cua",
                "cua-driver",
                "bin",
                "cua-driver.exe",
              ),
            },
          ]
        : [];

  const run = (
    command: string,
    args: ReadonlyArray<string>,
    timeout: Duration.Input,
    failure: string,
  ) =>
    processes
      .run({
        command,
        args,
        env: { CUA_DRIVER_RS_TELEMETRY_ENABLED: "0" },
        timeout,
        maxOutputBytes: 256 * 1024,
        outputMode: "truncate",
      })
      .pipe(
        Effect.mapError(() => new DriverInstallError({ message: failure })),
        Effect.filterOrFail(
          (output) => output.code === 0,
          (output) =>
            new DriverInstallError({
              message: `${failure} ${output.stderr.trim().slice(-300)}`.trim(),
            }),
        ),
      );

  const exists = (file: string) => fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false));

  const found = new Map<string, string>();
  const versionOf = Effect.fnUntraced(function* (binary: string) {
    const known = found.get(binary);
    if (known !== undefined) return known;
    if (!(yield* exists(binary))) return undefined;
    const version = yield* run(binary, ["--version"], "20 seconds", "The driver did not run.").pipe(
      Effect.map((output) => /(\d+\.\d+\.\d+)/.exec(output.stdout)?.[1]),
      Effect.orElseSucceed(() => undefined),
    );
    if (version !== undefined) found.set(binary, version);
    return version;
  });

  const locate = Effect.gen(function* () {
    for (const candidate of candidates) {
      const version = yield* versionOf(candidate.binary);
      if (version !== undefined && isAtLeast(version, DRIVER_VERSION)) {
        return { ...candidate, version } satisfies InstalledDriver;
      }
    }
    return undefined;
  });

  const download = Effect.gen(function* () {
    if (archive === undefined) {
      return yield* fail("Cua Driver has no build for this computer.");
    }
    const top = `cua-driver-rs-${DRIVER_VERSION}-${archive.build.replace(/\.(tar\.gz|zip)$/, "")}`;
    yield* fileSystem.makeDirectory(path.dirname(managed), { recursive: true });
    const work = yield* fileSystem.makeTempDirectoryScoped({
      directory: path.dirname(managed),
      prefix: "download-",
    });
    const file = path.join(work, archive.build);
    yield* run(
      "curl",
      [
        "-fsSL",
        "--retry",
        "3",
        "-o",
        file,
        `${RELEASE}/cua-driver-rs-${DRIVER_VERSION}-${archive.build}`,
      ],
      "900 seconds",
      "The download failed. Check the connection and try again.",
    );
    const bytes = yield* fileSystem.readFile(file);
    const hash = yield* digest.digest(Digest.sha256, bytes);
    const actual = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (actual !== archive.sha256) {
      return yield* fail("The download did not match its published hash, so it was not installed.");
    }
    // bsdtar, on macOS and on Windows 10 and later, reads both kinds of archive. Named in full
    // on Windows, where Git's own tar on PATH would take `C:` for another computer.
    const tar =
      platform === "win32"
        ? path.join(environment["SystemRoot"] ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    yield* run(tar, ["-xf", file, "-C", work], "180 seconds", "Could not unpack the download.");

    const unpacked = path.join(work, top);
    if (platform === "darwin") {
      const app = path.join(unpacked, "CuaDriver.app");
      const refused = "The download is not signed by Cua, so it was not installed.";
      yield* run(
        "/usr/bin/codesign",
        ["--verify", "--deep", "--strict", app],
        "120 seconds",
        refused,
      );
      const signature = yield* run("/usr/bin/codesign", ["-dv", app], "60 seconds", refused);
      if (!signature.stderr.includes(`TeamIdentifier=${CUA_TEAM}`)) return yield* fail(refused);
      yield* fileSystem.remove(managed, { recursive: true, force: true });
      yield* fileSystem.makeDirectory(managed, { recursive: true });
      yield* fileSystem.rename(app, path.join(managed, "CuaDriver.app"));
    } else {
      yield* fileSystem.remove(managed, { recursive: true, force: true });
      yield* fileSystem.rename(unpacked, managed);
    }
    found.clear();
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) =>
      error._tag === "DriverInstallError"
        ? error
        : new DriverInstallError({ message: "Could not save the driver on this computer." }),
    ),
  );

  return {
    supported: archive !== undefined,
    locate,
    install: download,
  };
});

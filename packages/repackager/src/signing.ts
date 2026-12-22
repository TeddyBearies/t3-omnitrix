import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * macOS ties permissions (Desktop, Documents, …) to an app's signature. Ad-hoc signatures change
 * with every build, so each update lost them. Instead, sign with a certificate created once on
 * this Mac: updates then count as the same app, and only the holder of its private key can.
 */

const KEYCHAIN = "omnitrix-signing.keychain-db";
const PASSWORD = "password";
const COMMON_NAME = "T3 Omnitrix Local Signing";

export type Run = (command: string, args: string[]) => string;

const run: Run = (command, args) =>
  childProcess.execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export const defaultSigningDir = () => path.join(os.homedir(), ".t3", "omnitrix-repacker", "signing");

function createIdentity(dir: string, keychain: string, password: string, exec: Run) {
  const temp = fs.mkdtempSync(path.join(dir, "new-"));
  const key = path.join(temp, "key.pem");
  const cert = path.join(temp, "cert.pem");
  const p12 = path.join(temp, "identity.p12");
  try {
    // The system's LibreSSL writes a .p12 that `security` can read; newer OpenSSL builds do not.
    exec("/usr/bin/openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "7300",
      "-subj", `/CN=${COMMON_NAME}`,
      "-addext", "keyUsage=critical,digitalSignature",
      "-addext", "extendedKeyUsage=critical,codeSigning",
      "-keyout", key, "-out", cert,
    ]);
    exec("/usr/bin/openssl", [
      "pkcs12", "-export", "-inkey", key, "-in", cert, "-out", p12, "-passout", `pass:${password}`,
    ]);
    exec("/usr/bin/security", ["create-keychain", "-p", password, keychain]);
    exec("/usr/bin/security", ["unlock-keychain", "-p", password, keychain]);
    exec("/usr/bin/security", [
      "import", p12, "-k", keychain, "-P", password, "-T", "/usr/bin/codesign",
    ]);
    // Lets codesign use the key without a password dialog.
    exec("/usr/bin/security", [
      "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", password, keychain,
    ]);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const userKeychains = (exec: Run) =>
  exec("/usr/bin/security", ["list-keychains", "-d", "user"])
    .split("\n")
    .map((line) => line.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);

/**
 * Runs `sign` with the codesign arguments for this Mac's identity, creating it the first time.
 * Falls back to ad-hoc signing (`-`) if anything about the identity fails, so installs never break.
 */
export function withSigningIdentity(
  sign: (identityArgs: string[]) => void,
  options: { dir?: string; run?: Run; warn?: (message: string) => void } = {},
): { stable: boolean } {
  const dir = options.dir ?? defaultSigningDir();
  const exec = options.run ?? run;
  const keychain = path.join(dir, KEYCHAIN);
  const passwordFile = path.join(dir, PASSWORD);
  let previous: string[] | null = null;
  let identityArgs: string[] | null = null;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(keychain) || !fs.existsSync(passwordFile)) {
      fs.rmSync(keychain, { force: true });
      const password = crypto.randomBytes(24).toString("hex");
      createIdentity(dir, keychain, password, exec);
      fs.writeFileSync(passwordFile, password, { mode: 0o600 });
    }
    const password = fs.readFileSync(passwordFile, "utf8").trim();
    exec("/usr/bin/security", ["unlock-keychain", "-p", password, keychain]);
    const found = exec("/usr/bin/security", [
      "find-certificate", "-c", COMMON_NAME, "-Z", keychain,
    ]);
    const hash = /SHA-1 hash: ([0-9A-F]{40})/.exec(found)?.[1];
    if (!hash) throw new Error("signing certificate not found");
    // codesign only finds identities in searched keychains; the list is put back afterwards.
    previous = userKeychains(exec);
    exec("/usr/bin/security", ["list-keychains", "-d", "user", "-s", keychain, ...previous]);
    identityArgs = ["--sign", hash, "--keychain", keychain];
    sign(identityArgs);
    return { stable: true };
  } catch (error) {
    (options.warn ?? console.warn)(
      `Could not use a stable signature (${error instanceof Error ? error.message : String(error)}). ` +
        "Signing ad-hoc: macOS may ask for folder permissions again after updates.",
    );
    sign(["--sign", "-"]);
    return { stable: false };
  } finally {
    if (previous) exec("/usr/bin/security", ["list-keychains", "-d", "user", "-s", ...previous]);
  }
}

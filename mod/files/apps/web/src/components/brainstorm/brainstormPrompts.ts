/* oxlint-disable t3code/no-untranslated-copy -- the string here is a message written for the model */
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";

export function appendBrainstormPrompt(existingPrompt: string, addition: string): string {
  const trimmedAddition = addition.trim();
  if (!trimmedAddition) return existingPrompt;
  const trimmedExisting = existingPrompt.trimEnd();
  if (!trimmedExisting) return trimmedAddition;
  return `${trimmedExisting}\n\n${trimmedAddition}`;
}

export function buildArtifactIdeationPrompt(fullPath: string, itemName: string): string {
  const mention = serializeComposerFileLink(fullPath);
  return `${mention} Ideate visual screens and flows on the Brainstorm canvas based on ${itemName}.`;
}

/** The folder a scope's snapshots go in, so the tray can show "this board" on its own. */
export function brainstormSnapshotFolder(scope: string): string {
  const cleaned = scope
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `artifacts/brainstorm/${cleaned || "project"}`;
}

export function buildBrainstormSnapshotFilename(
  url: string,
  now: Date = new Date(),
  scope?: string,
): string {
  let slug = "board";
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname
      .split("/")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const tail = segments.at(-1) ?? parsed.hostname;
    const cleaned = tail
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    if (cleaned.length > 0) slug = cleaned;
  } catch {
    // Keep default slug for non-URL strings.
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "-",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join("");
  return scope === undefined
    ? `artifacts/brainstorm-${slug}-${stamp}.png`
    : `${brainstormSnapshotFolder(scope)}/${slug}-${stamp}.png`;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return `data:${mimeType};base64,${btoa(parts.join(""))}`;
}

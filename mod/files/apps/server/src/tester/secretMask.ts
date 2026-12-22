/**
 * Multi-layer secret & PII redaction for Omnitrix Tester.
 *
 * Combines:
 * 1. Aho-Corasick linear-time multi-pattern secret scanner (Steel Browser pattern)
 *    for known env/project/auth secret values.
 * 2. Structural credential/token/query/email redaction for unknown leaks.
 * 3. `maskTree` accessibility-tree scrubber that preserves `[ref=eN]` handles so
 *    semantic locators remain intact while sensitive values are scrubbed.
 * 4. Shadow-DOM & `-webkit-text-security` sensitive-field detection script for browsers.
 */

interface AhoNode {
  readonly next: Map<string, number>;
  fail: number;
  outputs: number[];
}

export class AhoCorasickMasker {
  private readonly nodes: AhoNode[] = [{ next: new Map(), fail: 0, outputs: [] }];
  private readonly patternLengths: number[] = [];

  constructor(secrets: ReadonlyArray<string>) {
    const filtered = Array.from(
      new Set(
        secrets
          .map((s) => s.trim())
          .filter((s) => s.length >= 6),
      ),
    );

    for (const secret of filtered) {
      let state = 0;
      for (const ch of secret) {
        const lower = ch.toLowerCase();
        let nextState = this.nodes[state]!.next.get(lower);
        if (nextState === undefined) {
          nextState = this.nodes.length;
          this.nodes.push({ next: new Map(), fail: 0, outputs: [] });
          this.nodes[state]!.next.set(lower, nextState);
        }
        state = nextState;
      }
      const idx = this.patternLengths.length;
      this.patternLengths.push(secret.length);
      this.nodes[state]!.outputs.push(idx);
    }

    // BFS failure links
    const queue: number[] = [];
    for (const nextState of this.nodes[0]!.next.values()) {
      this.nodes[nextState]!.fail = 0;
      queue.push(nextState);
    }
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const [ch, nextState] of this.nodes[current]!.next.entries()) {
        queue.push(nextState);
        let f = this.nodes[current]!.fail;
        while (f !== 0 && !this.nodes[f]!.next.has(ch)) {
          f = this.nodes[f]!.fail;
        }
        const failTarget = this.nodes[f]!.next.get(ch) ?? 0;
        this.nodes[nextState]!.fail = failTarget;
        if (this.nodes[failTarget]!.outputs.length > 0) {
          this.nodes[nextState]!.outputs = [
            ...this.nodes[nextState]!.outputs,
            ...this.nodes[failTarget]!.outputs,
          ];
        }
      }
    }
  }

  mask(input: string, replacement = "[REDACTED_SECRET]"): string {
    if (!input || this.patternLengths.length === 0) return input;
    const ranges: Array<[number, number]> = [];
    let state = 0;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i]!.toLowerCase();
      while (state !== 0 && !this.nodes[state]!.next.has(ch)) {
        state = this.nodes[state]!.fail;
      }
      state = this.nodes[state]!.next.get(ch) ?? 0;
      const outputs = this.nodes[state]!.outputs;
      if (outputs.length > 0) {
        let maxLen = 0;
        for (const patIdx of outputs) {
          const len = this.patternLengths[patIdx] ?? 0;
          if (len > maxLen) maxLen = len;
        }
        ranges.push([i - maxLen + 1, i + 1]);
      }
    }
    if (ranges.length === 0) return input;

    // Merge overlapping intervals
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged: Array<[number, number]> = [];
    for (const range of ranges) {
      const prev = merged.at(-1);
      if (!prev || range[0] > prev[1]) {
        merged.push([range[0], range[1]]);
      } else if (range[1] > prev[1]) {
        prev[1] = range[1];
      }
    }

    let out = "";
    let cursor = 0;
    for (const [start, end] of merged) {
      out += input.slice(cursor, start) + replacement;
      cursor = end;
    }
    out += input.slice(cursor);
    return out;
  }
}

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const URL_QUERY_RE = /(https?:\/\/[^\s?#)"']+)[?#][^\s)"']*/gi;
const AUTH_HEADER_RE = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9+_.=/:-]{6,}/gi;
const KV_SECRET_RE =
  /((?:api[_-]?key|password|passwd|secret|client[_-]?secret|access[_-]?token|refresh[_-]?token|session[_-]?id|cookie|authorization|x-api-key)\s*[:=]\s*["']?)[^\s,;'"&}]+/gi;
const KNOWN_TOKEN_PREFIX_RE =
  /\b(?:sk-[a-zA-Z0-9_-]{10,}|gh[pousr]_[a-zA-Z0-9]{10,}|github_pat_[a-zA-Z0-9_]{10,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,})\b/g;
const EMAIL_RE = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi;
const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/g;

export function redactText(
  text: string,
  options?: {
    readonly masker?: AhoCorasickMasker | undefined;
    readonly maxLength?: number | undefined;
    readonly preserveEmails?: boolean | undefined;
  },
): string {
  if (!text) return "";
  let cleaned = text.replace(ANSI_RE, "");
  if (options?.masker) {
    cleaned = options.masker.mask(cleaned);
  }
  cleaned = cleaned
    .replace(URL_QUERY_RE, "$1?[redacted]")
    .replace(AUTH_HEADER_RE, "$1 [redacted]")
    .replace(KV_SECRET_RE, "$1[redacted]")
    .replace(KNOWN_TOKEN_PREFIX_RE, "[redacted-token]")
    .replace(CARD_RE, (match) => {
      const digits = match.replace(/\D/g, "");
      return digits.length >= 13 && digits.length <= 19 ? "[redacted-card]" : match;
    });
  if (!options?.preserveEmails) {
    cleaned = cleaned.replace(EMAIL_RE, "[email]");
  }
  const limit = options?.maxLength ?? 4000;
  return cleaned.length > limit ? cleaned.slice(0, limit) + "…" : cleaned;
}

/**
 * Scrubs an accessibility / ARIA snapshot while strictly preserving `[ref=eN]`
 * element tokens used by T3 semantic locators.
 */
export function maskAccessibilityTree(
  snapshot: string,
  masker?: AhoCorasickMasker,
): string {
  if (!snapshot) return "";
  const lines = snapshot.split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const refs: string[] = [];
    const withPlaceholders = line.replace(/\[ref=[a-zA-Z0-9_-]+\]/g, (m) => {
      const idx = refs.length;
      refs.push(m);
      return `__T3_REF_${idx}__`;
    });

    // Mask values on password/secret/otp input lines completely
    const isSensitiveLine =
      /\b(password|passcode|otp|one-time-code|secret|token|cvv|ssn|credit card)\b/i.test(
        withPlaceholders,
      );
    let sanitized = isSensitiveLine
      ? withPlaceholders.replace(/:\s*"[^"]*"/g, ': "[sensitive]"')
      : redactText(withPlaceholders, { masker, maxLength: 600 });

    for (let i = 0; i < refs.length; i++) {
      sanitized = sanitized.replace(`__T3_REF_${i}__`, refs[i]!);
    }
    out.push(sanitized);
  }
  return out.join("\n").slice(0, 16_000);
}

/**
 * Strips volatile UUIDs, timestamps, hex hashes, and run IDs to build stable
 * Allure-style cross-loop fingerprints.
 */
export function normalizeForFingerprint(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\b\d{4}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?z?\b/gi, "<ts>")
    .replace(/\b[0-9a-f]{16,64}\b/gi, "<hex>")
    .replace(/\b\d{5,}\b/g, "<num>")
    .replace(/\s+/g, " ")
    .trim();
}

export const SENSITIVE_FIELD_SELECTOR =
  'input[type="password"],input[autocomplete*="password"],input[autocomplete="one-time-code"],input[autocomplete^="cc-"],[data-private],[data-sensitive],[data-testid*="password" i]';

/**
 * Browser-side evaluation snippet that walks both light DOM and open shadow DOM
 * and detects password inputs, `-webkit-text-security` masked nodes, and `[data-private]`.
 */
export const DETECT_SENSITIVE_DOM_FN = `(selector) => {
  const isVisible = (el) => {
    const rects = el.getClientRects();
    if (!rects || rects.length === 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const walk = (root) => {
    for (const el of root.querySelectorAll(selector)) {
      if (isVisible(el)) return { sensitive: true, reason: "Sensitive or credential field visible" };
    }
    for (const el of root.querySelectorAll("input,textarea,[contenteditable],span,div")) {
      if (!isVisible(el)) continue;
      const style = getComputedStyle(el);
      const textSecurity = style.getPropertyValue("-webkit-text-security");
      if (textSecurity && textSecurity !== "none") {
        return { sensitive: true, reason: "Masked text-security field visible" };
      }
      if (el.shadowRoot) {
        const nested = walk(el.shadowRoot);
        if (nested.sensitive) return nested;
      }
    }
    return { sensitive: false, reason: null };
  };
  return walk(document);
}`;

export function extractAllowedOrigin(urlString: string): string | null {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

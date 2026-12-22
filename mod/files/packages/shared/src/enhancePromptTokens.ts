import { collectAssistantCitations } from "./assistantCitations.ts";
import { collectComposerContextReferences } from "./composerContextReferences.ts";
import { collectComposerInlineTokens } from "./composerInlineTokens.ts";

export type LockedPromptTokenKind =
  | "code"
  | "context"
  | "citation"
  | "slash"
  | "mention"
  | "skill";

export interface LockedPromptToken {
  readonly id: string;
  readonly kind: LockedPromptTokenKind;
  readonly placeholder: string;
  readonly source: string;
  readonly label: string;
  readonly start: number;
  readonly end: number;
}

export interface LockPromptTokensOptions {
  readonly lockCodeBlocks?: boolean | undefined;
}

export interface LockPromptTokensResult {
  readonly original: string;
  readonly maskedText: string;
  readonly tokens: ReadonlyArray<LockedPromptToken>;
  readonly leadingSlashCommand: LockedPromptToken | null;
}

export interface RestorePromptTokensResult {
  readonly text: string;
  readonly restoredCount: number;
  readonly missingTokens: ReadonlyArray<LockedPromptToken>;
  readonly warnings: ReadonlyArray<string>;
}

export interface PromptDiffSegment {
  readonly kind: "equal" | "added" | "removed";
  readonly text: string;
}

interface RawSpan {
  readonly kind: LockedPromptTokenKind;
  readonly priority: number;
  readonly start: number;
  readonly end: number;
  readonly source: string;
  readonly label: string;
}

const FENCED_CODE_BLOCK_REGEX = /(^|\n)([ \t]*)(`{3,}|~{3,})([^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/g;
const LEADING_SLASH_COMMAND_REGEX = /^([ \t]*)(\/[a-zA-Z][a-zA-Z0-9:_-]*)(?=\s|$)/;
const EXPLICIT_FILE_MENTION_REGEX =
  /(^|\s)@((?:\.\.?\/|\/)[^\s@"]+|[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+\.[A-Za-z0-9]{1,8})(?=[\s,.;:!?)]|$)/g;

const TOKEN_PREFIX_BY_KIND: Readonly<Record<LockedPromptTokenKind, string>> = {
  code: "CODE",
  context: "CTX",
  citation: "CITE",
  slash: "SLASH",
  mention: "FILE",
  skill: "SKILL",
};

function sanitizePlaceholderLabel(raw: string, maxChars = 48): string {
  const cleaned = raw
    .replace(/[\r\n\[\]`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

function collectFencedCodeSpans(text: string): RawSpan[] {
  const spans: RawSpan[] = [];
  for (const match of text.matchAll(FENCED_CODE_BLOCK_REGEX)) {
    const leadingNewline = match[1] ?? "";
    const info = (match[4] ?? "").trim().split(/\s+/)[0] ?? "";
    const start = (match.index ?? 0) + leadingNewline.length;
    const end = (match.index ?? 0) + match[0].length;
    spans.push({
      kind: "code",
      priority: 100,
      start,
      end,
      source: text.slice(start, end),
      label: info || "code",
    });
  }
  return spans;
}

function collectContextSpans(text: string): RawSpan[] {
  return collectComposerContextReferences(text).map((ref) => ({
    kind: "context",
    priority: 90,
    start: ref.start,
    end: ref.end,
    source: ref.source,
    label: `${ref.kind}: ${ref.label}`,
  }));
}

function collectCitationSpans(text: string): RawSpan[] {
  return collectAssistantCitations(text).map((match) => ({
    kind: "citation",
    priority: 85,
    start: match.start,
    end: match.end,
    source: match.source,
    label: match.citation.text || "citation",
  }));
}

function collectLeadingSlashSpan(text: string): RawSpan | null {
  const match = LEADING_SLASH_COMMAND_REGEX.exec(text);
  if (!match?.[2]) return null;
  const start = match[1]?.length ?? 0;
  const end = start + match[2].length;
  return {
    kind: "slash",
    priority: 80,
    start,
    end,
    source: match[2],
    label: match[2],
  };
}

function collectInlineMentionAndSkillSpans(text: string): RawSpan[] {
  // Append a trailing space when scanning so tokens at the very end of the draft are matched too.
  const tokens = collectComposerInlineTokens(`${text} `);
  const spans: RawSpan[] = [];
  for (const token of tokens) {
    if (token.end > text.length) continue;
    spans.push({
      kind: token.type === "skill" ? "skill" : "mention",
      priority: 70,
      start: token.start,
      end: token.end,
      source: text.slice(token.start, token.end),
      label: token.type === "skill" ? `$${token.value}` : token.value,
    });
  }
  // Also preserve explicit @path/to/file.ext mentions that composerInlineTokens treats as scoped packages.
  for (const match of text.matchAll(EXPLICIT_FILE_MENTION_REGEX)) {
    const prefix = match[1] ?? "";
    const filePath = match[2];
    if (!filePath) continue;
    const start = (match.index ?? 0) + prefix.length;
    const end = start + 1 + filePath.length;
    spans.push({
      kind: "mention",
      priority: 65,
      start,
      end,
      source: text.slice(start, end),
      label: filePath,
    });
  }
  return spans;
}

function resolveNonOverlappingSpans(candidates: ReadonlyArray<RawSpan>): RawSpan[] {
  const ordered = [...candidates].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.start !== b.start) return a.start - b.start;
    return b.end - a.end;
  });

  const accepted: RawSpan[] = [];
  for (const span of ordered) {
    if (span.end <= span.start) continue;
    const overlaps = accepted.some((other) => span.start < other.end && span.end > other.start);
    if (!overlaps) {
      accepted.push(span);
    }
  }
  return accepted.sort((a, b) => a.start - b.start);
}

/**
 * Replaces composer chips (`t3-context://`), citations, `@file` mentions, `$skill` tokens,
 * leading `/slash` commands, and optionally fenced code blocks with readable opaque anchors
 * (`[[CTX_1: terminal: build log]]`) so LLMs preserve grammatical placement without corrupting
 * machine-readable tokens.
 */
export function lockPromptTokens(
  text: string,
  options: LockPromptTokensOptions = {},
): LockPromptTokensResult {
  const lockCodeBlocks = options.lockCodeBlocks !== false;
  const rawSpans: RawSpan[] = [
    ...(lockCodeBlocks ? collectFencedCodeSpans(text) : []),
    ...collectContextSpans(text),
    ...collectCitationSpans(text),
    ...collectInlineMentionAndSkillSpans(text),
  ];
  const leadingSlash = collectLeadingSlashSpan(text);
  if (leadingSlash) {
    rawSpans.push(leadingSlash);
  }

  const resolved = resolveNonOverlappingSpans(rawSpans);
  if (resolved.length === 0) {
    return {
      original: text,
      maskedText: text,
      tokens: [],
      leadingSlashCommand: null,
    };
  }

  const counters: Record<LockedPromptTokenKind, number> = {
    code: 0,
    context: 0,
    citation: 0,
    slash: 0,
    mention: 0,
    skill: 0,
  };

  const tokens: LockedPromptToken[] = [];
  let maskedText = "";
  let cursor = 0;
  let leadingSlashCommand: LockedPromptToken | null = null;

  for (const span of resolved) {
    counters[span.kind] += 1;
    const id = `${TOKEN_PREFIX_BY_KIND[span.kind]}_${counters[span.kind]}`;
    const safeLabel = sanitizePlaceholderLabel(span.label);
    const placeholder = safeLabel ? `[[${id}: ${safeLabel}]]` : `[[${id}]]`;
    const token: LockedPromptToken = {
      id,
      kind: span.kind,
      placeholder,
      source: span.source,
      label: safeLabel || span.kind,
      start: span.start,
      end: span.end,
    };
    tokens.push(token);
    if (span.kind === "slash" && span.start === (leadingSlash?.start ?? -1)) {
      leadingSlashCommand = token;
    }
    maskedText += text.slice(cursor, span.start) + placeholder;
    cursor = span.end;
  }
  maskedText += text.slice(cursor);

  return {
    original: text,
    maskedText,
    tokens,
    leadingSlashCommand,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function placeholderRegexForId(id: string): RegExp {
  const escapedId = escapeRegExp(id);
  // Tolerate exact [[ID: label]], shortened [[ID]], markdown-escaped \[\[ID\]\], or backtick-wrapped `[[ID]]`.
  return new RegExp(
    String.raw`(?:\x60)?\\?\[\\?\[${escapedId}(?:\s*:\s*[^\]\r\n]{0,120})?\\?\]\\?\](?:\x60)?`,
    "g",
  );
}

/**
 * Restores all locked tokens in-place inside `rewritten`. If the model dropped a locked
 * chip, mention, skill, citation, slash command, or code block, deterministically re-attaches
 * it and returns non-empty `warnings` so the UI can notify the user.
 */
export function restorePromptTokens(
  rewritten: string,
  locked: LockPromptTokensResult,
): RestorePromptTokensResult {
  if (locked.tokens.length === 0) {
    return {
      text: rewritten,
      restoredCount: 0,
      missingTokens: [],
      warnings: [],
    };
  }

  let output = rewritten;
  let restoredCount = 0;
  const missingTokens: LockedPromptToken[] = [];

  for (const token of locked.tokens) {
    const regex = placeholderRegexForId(token.id);
    if (regex.test(output)) {
      regex.lastIndex = 0;
      output = output.replace(regex, () => token.source);
      restoredCount += 1;
    } else if (output.includes(token.source)) {
      // Model kept the literal token source verbatim instead of the placeholder.
      restoredCount += 1;
    } else {
      missingTokens.push(token);
    }
  }

  const warnings: string[] = [];

  // Ensure a leading /slash command stays anchored at the start of the prompt.
  const slash = locked.leadingSlashCommand;
  if (slash) {
    const trimmed = output.trimStart();
    const startsWithSlash =
      trimmed === slash.source ||
      (trimmed.startsWith(slash.source) && /^\s/.test(trimmed.slice(slash.source.length)));
    if (!startsWithSlash) {
      const stripped = trimmed
        .replace(new RegExp(`(^|\\s)${escapeRegExp(slash.source)}(?=\\s|$)`), "$1")
        .trimStart();
      output = stripped ? `${slash.source} ${stripped}` : slash.source;
      const missingIdx = missingTokens.findIndex((candidate) => candidate.id === slash.id);
      if (missingIdx >= 0) {
        missingTokens.splice(missingIdx, 1);
      }
      warnings.push(`Preserved leading command ${slash.source} at the start.`);
    }
  }

  const missingCodeBlocks = missingTokens.filter((token) => token.kind === "code");
  const missingInline = missingTokens.filter(
    (token) => token.kind !== "code" && token.kind !== "slash",
  );

  if (missingCodeBlocks.length > 0) {
    output = `${output.trimEnd()}\n\n${missingCodeBlocks.map((token) => token.source).join("\n\n")}`;
    warnings.push(
      missingCodeBlocks.length === 1
        ? "Re-attached 1 code block the model omitted."
        : `Re-attached ${missingCodeBlocks.length} code blocks the model omitted.`,
    );
  }

  if (missingInline.length > 0) {
    output = `${output.trimEnd()} ${missingInline.map((token) => token.source).join(" ")}`.trim();
    warnings.push(
      missingInline.length === 1
        ? `Re-attached omitted reference (${missingInline[0]!.label}).`
        : `Re-attached ${missingInline.length} omitted references/chips.`,
    );
  }

  return {
    text: output,
    restoredCount,
    missingTokens,
    warnings,
  };
}

const WORD_DIFF_TOKEN_LIMIT = 450;

function splitDiffTokens(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

function pushMergedDiff(
  out: PromptDiffSegment[],
  kind: PromptDiffSegment["kind"],
  text: string,
): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) {
    out[out.length - 1] = { kind, text: last.text + text };
    return;
  }
  out.push({ kind, text });
}

/**
 * Lightweight word-level diff for the Review Banner. Uses LCS for normal drafts and falls back
 * to prefix/suffix diffing on very long prompts so diff rendering never stalls the UI thread.
 */
export function computeWordDiff(before: string, after: string): ReadonlyArray<PromptDiffSegment> {
  if (before === after) {
    return before ? [{ kind: "equal", text: before }] : [];
  }
  const a = splitDiffTokens(before);
  const b = splitDiffTokens(after);

  if (a.length === 0) return [{ kind: "added", text: after }];
  if (b.length === 0) return [{ kind: "removed", text: before }];

  // Trim shared prefix and suffix first to shrink DP table dramatically.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: PromptDiffSegment[] = [];
  if (prefix > 0) {
    pushMergedDiff(out, "equal", a.slice(0, prefix).join(""));
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length === 0 && midB.length === 0) {
    if (suffix > 0) pushMergedDiff(out, "equal", a.slice(a.length - suffix).join(""));
    return out;
  }

  if (midA.length * midB.length > WORD_DIFF_TOKEN_LIMIT * WORD_DIFF_TOKEN_LIMIT) {
    if (midA.length > 0) pushMergedDiff(out, "removed", midA.join(""));
    if (midB.length > 0) pushMergedDiff(out, "added", midB.join(""));
    if (suffix > 0) pushMergedDiff(out, "equal", a.slice(a.length - suffix).join(""));
    return out;
  }

  const rows = midA.length + 1;
  const cols = midB.length + 1;
  const dp = new Uint32Array(rows * cols);
  for (let i = midA.length - 1; i >= 0; i -= 1) {
    for (let j = midB.length - 1; j >= 0; j -= 1) {
      if (midA[i] === midB[j]) {
        dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)]! + 1;
      } else {
        const down = dp[(i + 1) * cols + j]!;
        const right = dp[i * cols + (j + 1)]!;
        dp[i * cols + j] = down >= right ? down : right;
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) {
      pushMergedDiff(out, "equal", midA[i]!);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
      pushMergedDiff(out, "removed", midA[i]!);
      i += 1;
    } else {
      pushMergedDiff(out, "added", midB[j]!);
      j += 1;
    }
  }
  while (i < midA.length) {
    pushMergedDiff(out, "removed", midA[i]!);
    i += 1;
  }
  while (j < midB.length) {
    pushMergedDiff(out, "added", midB[j]!);
    j += 1;
  }

  if (suffix > 0) {
    pushMergedDiff(out, "equal", a.slice(a.length - suffix).join(""));
  }
  return out;
}

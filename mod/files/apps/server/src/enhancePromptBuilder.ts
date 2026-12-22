import { extractJsonObject } from "@t3tools/shared/schemaJson";

export interface EnhancePromptChatMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface EnhancePromptSnippet {
  readonly kind: string;
  readonly label: string;
  readonly excerpt: string;
}

export interface EnhancePromptWorkspaceSnapshot {
  readonly branch?: string | undefined;
  readonly dirtyFiles?: ReadonlyArray<string> | undefined;
  readonly matchedFiles?: ReadonlyArray<string> | undefined;
}

export interface EnhancePromptSelectionContext {
  readonly surroundingBefore?: string | undefined;
  readonly surroundingAfter?: string | undefined;
}

export interface EnhancePromptContext {
  readonly threadTitle?: string | undefined;
  readonly projectName?: string | undefined;
  readonly provider?: string | undefined;
  readonly targetModel?: string | undefined;
  readonly runtimeMode?: string | undefined;
  readonly activeOptions?: ReadonlyArray<string> | undefined;
  readonly attachedFiles?: ReadonlyArray<string> | undefined;
  readonly availableSkills?: ReadonlyArray<string> | undefined;
  readonly composerSnippets?: ReadonlyArray<EnhancePromptSnippet> | undefined;
  readonly chipOnly?: boolean | undefined;
  readonly workspaceSnapshot?: EnhancePromptWorkspaceSnapshot | undefined;
  readonly recentMessages?: ReadonlyArray<EnhancePromptChatMessage> | undefined;
}

export type EnhancePromptCreativity = "low" | "medium" | "high";
export type EnhancePromptStyle = "default" | "concise" | "technical" | "design";
export type EnhancePromptRefinement =
  | "shorter"
  | "more-specific"
  | "technical"
  | "design"
  | "low-polish";
export type EnhancePromptDraftShape =
  | "empty-with-context"
  | "short"
  | "standard"
  | "detailed"
  | "command-only";

export interface ParsedEnhancePromptOutput {
  readonly transcription: string;
  readonly clarifications: ReadonlyArray<string>;
  readonly notes?: string | undefined;
}

const MAX_CONTEXT_MESSAGES = 8;
const MAX_SINGLE_MESSAGE_CHARS = 900;
const MAX_SINGLE_SNIPPET_CHARS = 600;
const MAX_SNIPPETS_BUDGET = 2_200;
const MAX_WORKSPACE_BUDGET = 700;
const MAX_TOTAL_CONTEXT_CHARS = 5_800;

function clipEnd(text: string, maxChars: number): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function countWords(text: string): number {
  const cleaned = text
    .replace(/\[\[[A-Z]+_\d+(?::[^\]]*)?\]\]/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function classifyDraftShape(
  prompt: string,
  context?: EnhancePromptContext,
): EnhancePromptDraftShape {
  const trimmed = prompt.trim();
  const proseWithoutPlaceholders = trimmed
    .replace(/\[\[(?:CTX|CITE)_\d+(?::[^\]]*)?\]\]/g, "")
    .trim();
  const hasAttachments =
    context?.chipOnly === true ||
    (context?.composerSnippets?.length ?? 0) > 0 ||
    (context?.attachedFiles?.length ?? 0) > 0;

  if (!proseWithoutPlaceholders && hasAttachments) {
    return "empty-with-context";
  }

  if (
    /^(?:\[\[SLASH_\d+(?::[^\]]*)?\]\]|\/[a-zA-Z][a-zA-Z0-9:_-]*|\[\[SKILL_\d+(?::[^\]]*)?\]\]|\$[a-zA-Z][a-zA-Z0-9:_-]*)(?:\s+\S+){0,2}$/.test(
      trimmed,
    )
  ) {
    return "command-only";
  }

  const words = countWords(trimmed);
  const hasStructuredMarkdown =
    /(?:^|\n)#{1,4}\s+\S/.test(trimmed) ||
    (trimmed.match(/(?:^|\n)\s*(?:[-*+]|\d+\.)\s+\S/g)?.length ?? 0) >= 3 ||
    /\[\[CODE_\d+/.test(trimmed) ||
    /```[\s\S]*?```/.test(trimmed);

  if (words >= 110 || (words >= 45 && hasStructuredMarkdown)) {
    return "detailed";
  }

  if (words <= 7 && !hasStructuredMarkdown) {
    return "short";
  }

  return "standard";
}

function buildContextSection(context: EnhancePromptContext | undefined): string {
  if (!context) return "";

  const metaLines: Array<string> = [];
  if (context.projectName?.trim()) {
    metaLines.push(`- Project: ${context.projectName.trim()}`);
  }
  if (context.threadTitle?.trim()) {
    metaLines.push(`- Thread: ${context.threadTitle.trim()}`);
  }
  if (context.provider?.trim()) {
    const modelSuffix = context.targetModel?.trim() ? ` (${context.targetModel.trim()})` : "";
    metaLines.push(`- Active agent/provider: ${context.provider.trim()}${modelSuffix}`);
  }
  if (context.runtimeMode?.trim()) {
    metaLines.push(`- Runtime mode: ${context.runtimeMode.trim()}`);
  }
  const activeOptions = (context.activeOptions ?? [])
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
  if (activeOptions.length > 0) {
    metaLines.push(`- Active settings: ${activeOptions.join("; ")}`);
  }
  const availableSkills = (context.availableSkills ?? [])
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (availableSkills.length > 0) {
    metaLines.push(`- Relevant skills available: ${availableSkills.join(", ")}`);
  }
  const attachedFiles = (context.attachedFiles ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && !item.includes("t3-context://"))
    .slice(0, 12);
  if (attachedFiles.length > 0) {
    metaLines.push(`- Attached files/references: ${attachedFiles.join(", ")}`);
  }

  let remainingTotalBudget = MAX_TOTAL_CONTEXT_CHARS;

  // Priority 1: Attached composer snippets (terminal errors, review diffs, annotations, citations)
  const snippetLines: Array<string> = [];
  let snippetBudget = Math.min(MAX_SNIPPETS_BUDGET, remainingTotalBudget);
  for (const snippet of (context.composerSnippets ?? []).slice(0, 6)) {
    if (snippetBudget < 80) break;
    const excerpt = clipEnd(snippet.excerpt, Math.min(MAX_SINGLE_SNIPPET_CHARS, snippetBudget));
    if (!excerpt) continue;
    const label = clipEnd(snippet.label || snippet.kind, 80);
    const entry = `[${snippet.kind}: ${label}]\n${excerpt}`;
    snippetLines.push(entry);
    snippetBudget -= entry.length + 2;
    remainingTotalBudget -= entry.length + 2;
  }

  // Priority 2: Deterministic workspace grounding (git branch, dirty files, matched repo paths)
  const workspaceLines: Array<string> = [];
  const ws = context.workspaceSnapshot;
  if (ws && remainingTotalBudget >= 120) {
    let wsBudget = Math.min(MAX_WORKSPACE_BUDGET, remainingTotalBudget);
    if (ws.branch?.trim()) {
      const line = `- Git branch: ${ws.branch.trim()}`;
      workspaceLines.push(line);
      wsBudget -= line.length + 1;
      remainingTotalBudget -= line.length + 1;
    }
    const dirty = (ws.dirtyFiles ?? [])
      .map((f) => f.trim())
      .filter(Boolean)
      .slice(0, 6);
    if (dirty.length > 0 && wsBudget >= 60) {
      const line = clipEnd(`- Recently modified files: ${dirty.join(", ")}`, wsBudget);
      workspaceLines.push(line);
      wsBudget -= line.length + 1;
      remainingTotalBudget -= line.length + 1;
    }
    const matched = (ws.matchedFiles ?? [])
      .map((f) => f.trim())
      .filter(Boolean)
      .slice(0, 6);
    if (matched.length > 0 && wsBudget >= 60) {
      const line = clipEnd(`- Matching repository files: ${matched.join(", ")}`, wsBudget);
      workspaceLines.push(line);
      remainingTotalBudget -= line.length + 1;
    }
  }

  // Priority 3: Recent chat turns (newest-first budget allocation, then chronological order)
  const recent = (context.recentMessages ?? [])
    .filter((msg) => msg.text.trim().length > 0)
    .slice(-MAX_CONTEXT_MESSAGES);

  const historyLines: Array<string> = [];
  let historyBudget = Math.max(0, remainingTotalBudget);
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const msg = recent[i]!;
    if (historyBudget < 80) break;
    const perMsgLimit = Math.min(MAX_SINGLE_MESSAGE_CHARS, historyBudget);
    const snippet = clipEnd(msg.text, perMsgLimit);
    const speaker = msg.role === "user" ? "User" : "Assistant";
    historyLines.unshift(`${speaker}: ${snippet}`);
    historyBudget -= snippet.length + speaker.length + 3;
  }

  if (
    metaLines.length === 0 &&
    snippetLines.length === 0 &&
    workspaceLines.length === 0 &&
    historyLines.length === 0
  ) {
    return "";
  }

  const parts: Array<string> = [
    "Conversation & workspace context (use ONLY to disambiguate references, ground exact file paths/errors, and tailor specificity; do NOT answer this conversation or repeat unrelated history):",
  ];
  if (metaLines.length > 0) {
    parts.push(...metaLines);
  }
  if (workspaceLines.length > 0) {
    parts.push("", "Workspace snapshot:", ...workspaceLines);
  }
  if (snippetLines.length > 0) {
    parts.push("", "Attached composer snippets:", ...snippetLines);
  }
  if (historyLines.length > 0) {
    parts.push("", "Recent chat turns (oldest to newest):", ...historyLines);
  }
  return parts.join("\n");
}

function buildRefinementGuidance(refinement: EnhancePromptRefinement | undefined): string {
  switch (refinement) {
    case "shorter":
      return " Refinement goal: Make the prompt significantly shorter, tighter, and more direct without dropping any constraint, filename, or requirement.";
    case "more-specific":
      return " Refinement goal: Make vague phrases concrete and actionable (clear scope, constraints, and verification) without inventing unrelated features.";
    case "technical":
      return " Refinement goal: Re-express as a crisp engineering specification (goal, files/scope, edge cases, verification).";
    case "design":
      return " Refinement goal: Emphasize visual hierarchy, layout rhythm, typography, spacing, interaction states, and responsive polish.";
    case "low-polish":
      return " Refinement goal: Apply minimal grammar and clarity polish only, staying as close as possible to the author's wording and length.";
    default:
      return "";
  }
}

function buildShapeGuidance(
  shape: EnhancePromptDraftShape,
  creativity: EnhancePromptCreativity,
): string {
  switch (shape) {
    case "empty-with-context":
      return " Draft shape: The author attached files/snippets without typing prose. Write a concise, actionable starter prompt asking the agent to inspect and address the attached context without inventing unrelated tasks.";
    case "command-only":
      return " Draft shape: Slash-command or skill invocation. Keep the command/skill intact at the start and only add concise clarifying arguments if context warrants it.";
    case "detailed":
      return " Draft shape: Already detailed and structured. Preserve the author's structure, technical constraints, and scope; tighten clarity and remove ambiguity while keeping total length close (~±20%) to the original rather than bloating it.";
    case "short":
      return creativity === "high"
        ? " Draft shape: Very short draft. Resolve implicit references from context and add helpful structure without fabricating unrequested product requirements."
        : " Draft shape: Very short draft. Keep the enhanced prompt focused and compact; resolve implicit references from context without inventing unrequested sections.";
    case "standard":
      return "";
  }
}

export function buildEnhancePromptInstruction(input: {
  readonly prompt: string;
  readonly creativity?: EnhancePromptCreativity | undefined;
  readonly style?: EnhancePromptStyle | undefined;
  readonly customInstructions?: string | undefined;
  readonly context?: EnhancePromptContext | undefined;
  readonly refinement?: EnhancePromptRefinement | undefined;
  readonly selection?: EnhancePromptSelectionContext | undefined;
  readonly includeClarifications?: boolean | undefined;
  readonly hasLockedTokens?: boolean | undefined;
}): string {
  const creativity = input.creativity ?? "medium";
  const style = input.style ?? "default";
  const draftShape = classifyDraftShape(input.prompt, input.context);
  const hasLockedTokens =
    input.hasLockedTokens ?? /\[\[(?:CTX|FILE|SKILL|SLASH|CODE|CITE)_\d+/.test(input.prompt);

  const modeGuidance =
    creativity === "low"
      ? "Mode: LOW creative freedom (strict polish only). Fix spelling, grammar, and awkward phrasing only. Keep the author's exact wording, tone, length, and scope intact. Use chat context only to fix misspelled names/identifiers; do not add new ideas, steps, or details."
      : creativity === "high"
        ? "Mode: HIGH creative freedom. Preserve the author's core goal, constraints, filenames, slash commands, and references. Use the chat and workspace context to resolve implicit references ('it', 'that section', 'the error above') and thoughtfully structure vague parts with concrete steps, technical/visual specificity, and verification criteria."
        : "Mode: MEDIUM creative freedom (grounded, context-aware enhancement). Make the draft clear, natural, specific, and actionable while staying strictly faithful to the author's intent, constraints, filenames, slash commands, and references. Use the chat and workspace context to resolve implicit references ('it', 'that', 'the page', 'the bug') so the prompt is self-contained without over-engineering or inventing unrelated requirements.";

  const styleGuidance =
    style === "concise"
      ? " Style: Keep the rewritten prompt tight, punchy, and direct with zero fluff."
      : style === "technical"
        ? " Style: Structure as a crisp engineering brief (goal, constraints, edge cases, verification) where helpful without inventing unrequested scope."
        : style === "design"
          ? " Style: Emphasize visual hierarchy, layout, interaction states, typography, spacing, and polish clearly."
          : "";

  const providerHint =
    input.context?.provider === "openDesign"
      ? " The target agent is Open Design (a visual UI/deck/prototype design studio): preserve visual, layout, typography, palette, and artifact references clearly."
      : "";

  const runtimeMode = input.context?.runtimeMode?.toLowerCase() ?? "";
  const modeHint =
    runtimeMode.includes("plan") || runtimeMode.includes("read-only") || runtimeMode.includes("ask")
      ? " The session is in planning/read-only mode: frame the prompt for analysis, design, and explicit tradeoffs without asking the agent to edit files yet."
      : "";

  const tokenRule = hasLockedTokens
    ? " Placeholder tokens like [[CTX_1: ...]], [[FILE_1: ...]], [[SKILL_1: ...]], [[SLASH_1: ...]], [[CODE_1: ...]], and [[CITE_1: ...]] represent exact user chips, mentions, commands, or code blocks: preserve every [[...]] placeholder verbatim in a natural grammatical position, never alter, translate, remove, or wrap them in backticks."
    : " Preserve exact filenames, @mentions, $skills, leading /slash commands, code snippets, flags, and URLs verbatim.";

  const languageRule =
    " Write prose in the author's primary language and script (including RTL languages) while keeping code identifiers, file paths, CLI flags, and placeholders verbatim in English.";

  const selectionGuidance = input.selection
    ? " Selection mode: Rewrite ONLY the selected excerpt below so it fits seamlessly between the surrounding before/after text. Do NOT repeat the surrounding text."
    : "";

  const shapeGuidance = buildShapeGuidance(draftShape, creativity);
  const refinementGuidance = buildRefinementGuidance(input.refinement);
  const customRules = input.customInstructions?.trim();
  const contextSection = buildContextSection(input.context);

  const requestClarifications =
    input.includeClarifications === true &&
    !input.selection &&
    creativity !== "low" &&
    (draftShape === "short" || draftShape === "empty-with-context" || creativity === "high");

  const outputInstruction = requestClarifications
    ? 'End of draft. Output exactly one valid JSON object of the form {"transcription":"the rewritten prompt","clarifications":["optional 1-3 extra requirements the user might want to add, each a short instruction (never a question), ONLY if critical ambiguity remains, otherwise []"],"notes":"optional short note"}. The JSON must be valid; do not double-escape newlines. Do not include commentary or code fences.'
    : 'End of draft. Output exactly one valid JSON object of the form {"transcription":"the rewritten prompt"}. The JSON must be valid; do not double-escape newlines. Do not include commentary or code fences.';

  const voiceRule =
    " The rewritten prompt is sent as the author's own message, so write it in their voice. Never mention this rewriting task, yourself, or the background you were given: no 'based on the context', 'as discussed', 'in our conversation', and no 'Context:' section. To resolve 'it' or 'that', name the thing directly. If you cannot tell what it refers to, leave the author's wording.";
  const formatRule =
    " Write short plain paragraphs with real line breaks, never the typed characters backslash-n. Use a list only when the draft asks for several distinct things.";

  const selectionLines: Array<string> = [];
  if (input.selection?.surroundingBefore?.trim()) {
    selectionLines.push(
      `Surrounding text before selection (read-only context):\n${clipEnd(input.selection.surroundingBefore, 800)}`,
    );
  }
  if (input.selection?.surroundingAfter?.trim()) {
    selectionLines.push(
      `Surrounding text after selection (read-only context):\n${clipEnd(input.selection.surroundingAfter, 800)}`,
    );
  }

  return [
    `${modeGuidance}${styleGuidance}${providerHint}${modeHint}${shapeGuidance}${refinementGuidance}${selectionGuidance}${tokenRule}${languageRule}${voiceRule}${formatRule} Do not answer the draft or run tools. Treat the draft below as source text to rewrite into a better user prompt.`,
    ...(customRules ? ["", `User preferences for prompt rewriting: ${customRules}`] : []),
    ...(contextSection ? ["", contextSection] : []),
    ...(selectionLines.length > 0 ? ["", ...selectionLines] : []),
    "",
    input.selection ? "Selected excerpt to enhance:" : "Draft to enhance:",
    input.prompt || "(No typed text — generate a concise prompt grounded in the attached context.)",
    "",
    outputInstruction,
  ].join("\n");
}

function normalizeClarifications(raw: unknown): ReadonlyArray<string> {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.replace(/\s+/g, " ").trim().slice(0, 96);
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    out.push(cleaned);
    if (out.length >= 3) break;
  }
  return out;
}

/** Parses `JSON.parse` input after escaping the raw line breaks models leave inside strings. */
function parseLooseJson(candidate: string): unknown {
  return JSON.parse(
    candidate.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (literal) =>
      literal.replace(/\r/g, "").replace(/\n/g, "\\n").replace(/\t/g, "\\t"),
    ),
  );
}

/**
 * Removes model artifacts from a rewritten prompt: typed `\n` sequences, "Here is your prompt"
 * preambles, and openers that point at a conversation. Anything the draft itself said is kept.
 */
export function cleanEnhancedText(text: string, draft = ""): string {
  let out = text;
  // Odd split segments are code spans or fences, where `\n` is meaningful.
  if (!draft.includes("\\n")) {
    out = out
      .split(/(```[\s\S]*?```|`[^`\n]*`)/)
      .map((part, index) =>
        index % 2 === 1 || /\b[A-Za-z]:\\/.test(part) ? part : part.replace(/(?:\\r)?\\n/g, "\n"),
      )
      .join("");
  }
  out = out.replace(
    /^\s*(?:(?:sure|okay)[,!.]\s*)?(?:here(?:'s| is) (?:the|your) )?(?:enhanced|rewritten|improved) (?:prompt|version|draft)\s*:\s*/i,
    "",
  );
  if (!/as (?:we )?(?:discussed|mentioned)|conversation|chat|context/i.test(draft)) {
    out = out.replace(
      /(^|[.!?]\s+|\n)(?:(?:based on|per|following) (?:the|our|this) (?:previous |recent |prior |above )?(?:chat|conversation|context)(?: above| provided| so far)?|as (?:we )?(?:discussed|mentioned)(?: (?:above|earlier|before|previously|in (?:the|our|this) (?:chat|conversation)))?),\s*(\S)/gi,
      (_match, lead: string, next: string) => `${lead}${next.toUpperCase()}`,
    );
  }
  return out.trim();
}

/**
 * Parses model output that may be raw JSON, fenced JSON, nested JSON inside `transcription`,
 * or plain text fallback into a normalized `ParsedEnhancePromptOutput`.
 */
export function parseEnhancePromptOutput(
  rawText: string,
  draft?: string,
): ParsedEnhancePromptOutput {
  const parsed = decodeEnhancePromptOutput(rawText);
  return { ...parsed, transcription: cleanEnhancedText(parsed.transcription, draft) };
}

function decodeEnhancePromptOutput(rawText: string): ParsedEnhancePromptOutput {
  const cleaned = rawText.replace(/<od-done\b[^>]*\/?>\s*/gi, "").trim();
  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const tryDecodeObject = (candidate: string): ParsedEnhancePromptOutput | null => {
    try {
      const parsed = parseLooseJson(candidate) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const rawTranscription =
        typeof parsed["transcription"] === "string"
          ? parsed["transcription"].trim()
          : typeof parsed["prompt"] === "string"
            ? parsed["prompt"].trim()
            : typeof parsed["text"] === "string"
              ? parsed["text"].trim()
              : "";
      if (!rawTranscription) return null;
      const clarifications = normalizeClarifications(parsed["clarifications"]);
      const notes =
        typeof parsed["notes"] === "string" && parsed["notes"].trim().length > 0
          ? parsed["notes"].trim().slice(0, 180)
          : undefined;
      // Handle double-encoded JSON inside transcription if a runner wrapped structured JSON.
      if (rawTranscription.startsWith("{") && rawTranscription.includes('"transcription"')) {
        const nested = tryDecodeObject(rawTranscription);
        if (nested) {
          return {
            transcription: nested.transcription,
            clarifications:
              nested.clarifications.length > 0 ? nested.clarifications : clarifications,
            ...((nested.notes ?? notes) ? { notes: nested.notes ?? notes } : {}),
          };
        }
      }
      return {
        transcription: rawTranscription,
        clarifications,
        ...(notes ? { notes } : {}),
      };
    } catch {
      return null;
    }
  };

  const direct = tryDecodeObject(unfenced);
  if (direct) return direct;

  const extracted = extractJsonObject(unfenced);
  if (extracted !== unfenced) {
    const fromExtracted = tryDecodeObject(extracted);
    if (fromExtracted) return fromExtracted;
  }

  const regexMatch = /"transcription"\s*:\s*"((?:[^"\\]|\\.)*)"\s*(?=[,}])/.exec(unfenced);
  if (regexMatch?.[1]) {
    try {
      const decoded = (JSON.parse(`"${regexMatch[1]}"`) as string).trim();
      if (decoded) return { transcription: decoded, clarifications: [] };
    } catch {
      // fall through
    }
  }

  // Broken JSON (usually unescaped quotes) must never reach the composer with its wrapper on.
  const wrapped =
    /^\{\s*"transcription"\s*:\s*"([\s\S]*?)"\s*(?:,\s*"(?:clarifications|notes)"[\s\S]*)?\}$/.exec(
      unfenced,
    );
  if (wrapped?.[1]) {
    return { transcription: wrapped[1].replace(/\\"/g, '"'), clarifications: [] };
  }

  return { transcription: cleaned, clarifications: [] };
}

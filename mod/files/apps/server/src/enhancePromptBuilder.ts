export interface EnhancePromptChatMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface EnhancePromptContext {
  readonly threadTitle?: string | undefined;
  readonly projectName?: string | undefined;
  readonly provider?: string | undefined;
  readonly activeOptions?: ReadonlyArray<string> | undefined;
  readonly attachedFiles?: ReadonlyArray<string> | undefined;
  readonly recentMessages?: ReadonlyArray<EnhancePromptChatMessage> | undefined;
}

const MAX_CONTEXT_MESSAGES = 8;
const MAX_SINGLE_MESSAGE_CHARS = 900;
const MAX_TOTAL_HISTORY_CHARS = 4_800;

function clipMiddleOrEnd(text: string, maxChars: number): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1).trimEnd()}…`;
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
    metaLines.push(`- Active agent/provider: ${context.provider.trim()}`);
  }
  const activeOptions = (context.activeOptions ?? [])
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
  if (activeOptions.length > 0) {
    metaLines.push(`- Active settings: ${activeOptions.join("; ")}`);
  }
  const attachedFiles = (context.attachedFiles ?? [])
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (attachedFiles.length > 0) {
    metaLines.push(`- Attached files/references: ${attachedFiles.join(", ")}`);
  }

  const recent = (context.recentMessages ?? [])
    .filter((msg) => msg.text.trim().length > 0)
    .slice(-MAX_CONTEXT_MESSAGES);

  const historyLines: Array<string> = [];
  let remainingBudget = MAX_TOTAL_HISTORY_CHARS;
  // Walk newest-first so recent turns always win budget, then restore chronological order
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const msg = recent[i]!;
    if (remainingBudget < 80) break;
    const perMsgLimit = Math.min(MAX_SINGLE_MESSAGE_CHARS, remainingBudget);
    const snippet = clipMiddleOrEnd(msg.text, perMsgLimit);
    const speaker = msg.role === "user" ? "User" : "Assistant";
    historyLines.unshift(`${speaker}: ${snippet}`);
    remainingBudget -= snippet.length + speaker.length + 3;
  }

  if (metaLines.length === 0 && historyLines.length === 0) {
    return "";
  }

  const parts: Array<string> = [
    "Conversation & workspace context (use ONLY to disambiguate references, understand what is being worked on, and tailor specificity; do NOT answer this conversation or repeat unrelated history):",
  ];
  if (metaLines.length > 0) {
    parts.push(...metaLines);
  }
  if (historyLines.length > 0) {
    parts.push("", "Recent chat turns (oldest to newest):", ...historyLines);
  }
  return parts.join("\n");
}

export type EnhancePromptStyle = "default" | "concise" | "technical" | "design";

export function buildEnhancePromptInstruction(input: {
  readonly prompt: string;
  readonly creativity?: "low" | "medium" | "high" | undefined;
  readonly style?: EnhancePromptStyle | undefined;
  readonly customInstructions?: string | undefined;
  readonly context?: EnhancePromptContext | undefined;
}): string {
  const creativity = input.creativity ?? "medium";
  const style = input.style ?? "default";
  const modeGuidance =
    creativity === "low"
      ? "Mode: LOW creative freedom (strict polish only). Fix spelling, grammar, and awkward phrasing only. Keep the author's exact wording, tone, length, and scope intact. Use chat context only to fix misspelled names/identifiers; do not add new ideas, steps, or details."
      : creativity === "high"
        ? "Mode: HIGH creative freedom. Preserve the author's core goal, constraints, filenames, slash commands, and references. Use the chat context to resolve implicit references ('it', 'that section', 'the error above') and thoughtfully expand vague parts with concrete structure, steps, visual/technical specificity, and acceptance criteria."
        : "Mode: MEDIUM creative freedom (grounded, context-aware enhancement). Make the draft clear, natural, specific, and actionable while staying strictly faithful to the author's intent, constraints, filenames, slash commands, and references. Use the chat context to resolve implicit references ('it', 'that', 'the page', 'the bug') so the prompt is self-contained without over-engineering or inventing unrelated requirements.";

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

  const customRules = input.customInstructions?.trim();
  const contextSection = buildContextSection(input.context);

  return [
    `${modeGuidance}${styleGuidance}${providerHint} Write in the author's language. Do not answer the draft or run tools. Treat the draft below as source text to rewrite into a better user prompt.`,
    ...(customRules ? ["", `User preferences for prompt rewriting: ${customRules}`] : []),
    ...(contextSection ? ["", contextSection] : []),
    "",
    "Draft to enhance:",
    input.prompt,
    "",
    'End of draft. Output exactly one valid JSON object of the form {"transcription":"the rewritten prompt"}. Escape newlines and quotation marks inside the string. Do not include commentary or code fences.',
  ].join("\n");
}

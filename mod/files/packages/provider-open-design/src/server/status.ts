// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";

import {
  type ModelCapabilities,
  type ProviderOptionChoice,
  type ProviderOptionDescriptor,
  type RuntimeMode,
  type ServerProviderAuth,
  type ServerProviderModel,
  type ServerProviderSkill,
  type ServerProviderSlashCommand,
  type ServerProviderSubProvider,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import {
  buildServerProvider,
  providerModelsFromSettings,
  type ProviderProbeResult,
  type ServerProviderDraft,
} from "@t3tools/provider-core/server/snapshotProbe";
import { includesOpenDesignAgent } from "@t3tools/shared/openDesignAgents";
import { createModelCapabilities } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { OPEN_DESIGN_DRIVER_KIND } from "../client.ts";
import { parseOpenDesignEnabledAgents, type OpenDesignSettings } from "../settings.ts";
import {
  fetchOpenDesignJson,
  getLastOpenDesignDaemonError,
  resolveOpenDesignAppPaths,
  resolveOpenDesignDaemon,
} from "./daemon.ts";

import { openDesignProjectTypeChoices } from "./projectTypes.ts";

export const OPEN_DESIGN_DEFAULT_MODEL_SLUG = "amr:deepseek-v4.1-flash";

export const OPEN_DESIGN_SUPPORTED_RUNTIME_MODES: ReadonlyArray<RuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export const OPEN_DESIGN_SLASH_COMMANDS: ReadonlyArray<ServerProviderSlashCommand> = [
  {
    name: TrimmedNonEmptyString.make("design"),
    description: TrimmedNonEmptyString.make(
      "Run in Open Design Studio mode (full OD Next design pipeline, skills, design system & artifacts)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<design brief or change request>") },
  },
  {
    name: TrimmedNonEmptyString.make("chat"),
    description: TrimmedNonEmptyString.make(
      "Run in Open Design Direct Chat mode (fast conversational & implementation mode)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<prompt>") },
  },
  {
    name: TrimmedNonEmptyString.make("plan"),
    description: TrimmedNonEmptyString.make(
      "Run in Open Design Plan mode (architecture & design specification planning)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<design goal>") },
  },
  {
    name: TrimmedNonEmptyString.make("brief"),
    description: TrimmedNonEmptyString.make(
      "Run an interactive Open Design Discovery Brief form (<question-form>) before generating",
    ),
    input: { hint: TrimmedNonEmptyString.make("<what you want to design>") },
  },
  {
    name: TrimmedNonEmptyString.make("design-system"),
    description: TrimmedNonEmptyString.make(
      "Apply one of Open Design's 152+ brand design systems (e.g. linear, stripe, vercel, apple, airbnb)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<design-system-id> [prompt]") },
  },
  {
    name: TrimmedNonEmptyString.make("create-design-system"),
    description: TrimmedNonEmptyString.make(
      "Create a reusable design system from a title and Markdown spec",
    ),
    input: {
      hint: TrimmedNonEmptyString.make(
        "<title> followed by an optional Markdown spec on a new line",
      ),
    },
  },
  {
    name: TrimmedNonEmptyString.make("skill"),
    description: TrimmedNonEmptyString.make(
      "Activate one of Open Design's 166+ specialized design skills (e.g. web-design, app-design, slide-deck, live-artifact)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<skill-id> [prompt]") },
  },
  {
    name: TrimmedNonEmptyString.make("media"),
    description: TrimmedNonEmptyString.make(
      "Run Open Design media toolkit (generate, scaffold, stock-search, reference, compare)",
    ),
    input: { hint: TrimmedNonEmptyString.make("generate --type image --prompt '...' -o hero.png") },
  },
  {
    name: TrimmedNonEmptyString.make("lint"),
    description: TrimmedNonEmptyString.make(
      "Run Open Design's anti-slop visual & HTML/CSS linter (od lint) on project artifacts",
    ),
    input: { hint: TrimmedNonEmptyString.make("[file.html]") },
  },
  {
    name: TrimmedNonEmptyString.make("export"),
    description: TrimmedNonEmptyString.make(
      "Export Open Design artifacts to html, pdf, image (png), or pptx (od export)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<html|pdf|image|pptx> [entry.html]") },
  },
  {
    name: TrimmedNonEmptyString.make("critique"),
    description: TrimmedNonEmptyString.make(
      "Run an Open Design visual & UX critique on the current project artifacts",
    ),
    input: { hint: TrimmedNonEmptyString.make("[focus area or file]") },
  },
  {
    name: TrimmedNonEmptyString.make("directions"),
    description: TrimmedNonEmptyString.make(
      "Browse Open Design curated visual directions & aesthetic palettes (od tools directions)",
    ),
    input: { hint: TrimmedNonEmptyString.make("[search query]") },
  },
  {
    name: TrimmedNonEmptyString.make("research"),
    description: TrimmedNonEmptyString.make(
      "Run Open Design web & visual design research (od research search)",
    ),
    input: { hint: TrimmedNonEmptyString.make("<research query>") },
  },
  {
    name: TrimmedNonEmptyString.make("studio"),
    description: TrimmedNonEmptyString.make(
      "Open or inspect the current project in Open Design Studio & list generated artifacts",
    ),
  },
];

const CURATED_DESIGN_SYSTEM_CHOICES: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
}> = [
  { id: "default", label: "Auto / Project Default" },
  { id: "apple", label: "Apple HIG" },
  { id: "linear.app", label: "Linear" },
  { id: "stripe", label: "Stripe" },
  { id: "vercel", label: "Vercel" },
  { id: "anthropic", label: "Anthropic" },
  { id: "openai", label: "OpenAI" },
  { id: "figma", label: "Figma" },
  { id: "airbnb", label: "Airbnb" },
  { id: "notion", label: "Notion" },
  { id: "supabase", label: "Supabase" },
  { id: "raycast", label: "Raycast" },
  { id: "cursor", label: "Cursor" },
  { id: "framer", label: "Framer" },
  { id: "github", label: "GitHub" },
  { id: "spotify", label: "Spotify" },
  { id: "uber", label: "Uber" },
  { id: "shopify", label: "Shopify" },
];

const CURATED_SKILL_CHOICES: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
}> = [
  { id: "auto", label: "Auto-detect Skill (OD Next Router)" },
  { id: "web-design", label: "Web & Landing Page Design" },
  { id: "app-design", label: "App & Product UI Prototype" },
  { id: "slide-deck", label: "Slide Deck & Presentation" },
  { id: "design-system", label: "Design System & Token Spec" },
  { id: "live-artifact", label: "Interactive Live Artifact" },
  { id: "motion-design", label: "Motion Design & Animation" },
  { id: "brand-guidelines", label: "Brand Identity & Guidelines" },
  { id: "infographic", label: "Infographic & Data Visual" },
  { id: "poster-design", label: "Poster & Editorial Graphic" },
];

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const AMR_MODEL_METADATA: Readonly<
  Record<string, { readonly name: string; readonly priority: number }>
> = {
  "claude-opus-4.8": { name: "Claude Opus 4.8", priority: 110 },
  "claude-sonnet-4.6": { name: "Claude Sonnet 4.6", priority: 105 },
  "deepseek-v4.1-flash": { name: "DeepSeek V4.1 Flash", priority: 100 },
  "gpt-5.5": { name: "GPT-5.5", priority: 96 },
  "gemini-3.1-pro-preview": { name: "Gemini 3.1 Pro", priority: 94 },
  "deepseek-v4-pro": { name: "DeepSeek V4 Pro", priority: 90 },
  "gemini-3-flash-preview": { name: "Gemini 3 Flash", priority: 88 },
  "gpt-5.4-mini": { name: "GPT-5.4 Mini", priority: 86 },
  "gpt-6-luna": { name: "GPT-6 Luna", priority: 85 },
  "claude-haiku-5.5": { name: "Claude Haiku 5.5", priority: 80 },
  "kimi-k2.7-code": { name: "Kimi K2.7 Code", priority: 75 },
  "kimi-k2.6": { name: "Kimi K2.6", priority: 72 },
  "deepseek-v4-flash-vision-exp": { name: "DeepSeek V4 Vision", priority: 70 },
  "deepseek-v4-flash": { name: "DeepSeek V4 Flash", priority: 60 },
  "deepseek-v4.1-flash-eco": { name: "DeepSeek V4.1 Eco", priority: 50 },
  "glm-5.3-flash": { name: "GLM-5.3 Flash", priority: 40 },
  "glm-5.3-flashx": { name: "GLM-5.3 FlashX", priority: 35 },
  "glm-5.1": { name: "GLM-5.1", priority: 32 },
  "minimax-m3.1-flash": { name: "MiniMax M3.1 Flash", priority: 30 },
  "minimax-m2.7": { name: "MiniMax M2.7", priority: 28 },
  "mimo-v2.6-pro": { name: "MiMo V2.6 Pro", priority: 25 },
  "mimo-v2.6-flash": { name: "MiMo V2.6 Flash", priority: 20 },
  "hy4-preview": { name: "HY 4.0 Preview", priority: 15 },
};

/** Friendly group names for agents we know; any other agent uses the name the daemon reports. */
const KNOWN_AGENT_GROUP_NAMES: Readonly<Record<string, string>> = {
  antigravity: "Antigravity",
  codex: "Codex",
  amr: "Open Design Cloud",
  claude: "Claude Code",
};

function agentGroupName(agent: { readonly id: string; readonly name?: string }): string {
  const known = KNOWN_AGENT_GROUP_NAMES[agent.id];
  if (known) return known;
  const reported = agent.name?.trim();
  if (reported) return reported;
  return agent.id.replace(/[-_]+/gu, " ").replace(/\b[a-z]/gu, (char) => char.toUpperCase());
}

const SUB_PROVIDER_ORDER: Readonly<Record<string, number>> = {
  "Open Design Cloud": 0,
  Antigravity: 1,
  Codex: 2,
};

const CODEX_SKIP_MODEL_IDS = new Set(["default", "codex-auto-review"]);

const FALLBACK_AMR_MODELS: ReadonlyArray<{ readonly id: string; readonly label: string }> =
  Object.entries(AMR_MODEL_METADATA).map(([id, meta]) => ({ id, label: meta.name }));

const EFFORT_SUFFIX_RE = /\s*\((low|medium|high|xhigh|thinking)\)\s*$/i;
const EFFORT_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  thinking: "Thinking",
};
const EFFORT_ORDER: ReadonlyArray<string> = ["low", "medium", "high", "xhigh", "thinking"];

interface AntigravityModelFamily {
  readonly baseName: string;
  readonly efforts: ReadonlyMap<string, string>;
}

const AGY_MODELS_CACHE_TTL_MS = 300_000;
let cachedAgyModels: {
  readonly binPath: string;
  readonly fetchedAt: number;
  readonly models: ReadonlyArray<{ readonly id: string; readonly label: string }>;
} | null = null;
const knownAgyLabelByFamilyAndEffort = new Map<string, Map<string, string>>();

export function parseAgyModelsOutput(
  rawStdout: string,
): ReadonlyArray<{ readonly id: string; readonly label: string }> {
  // Strip ANSI escape codes and carriage-return spinner frames.
  const cleaned = rawStdout.replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\r/g, "\n");
  const parsed: Array<{ readonly id: string; readonly label: string }> = [];
  const seen = new Set<string>();
  for (const line of cleaned.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.includes("Fetching available models")) continue;
    const match = /^([a-z0-9][a-z0-9._-]*)(?:\t+|\s{2,})(.+)$/i.exec(trimmed);
    if (!match?.[1] || !match[2]) continue;
    const slug = match[1].trim();
    const label = match[2].trim();
    if (!slug || !label) continue;
    // Skip internal orchestrator router entries unless nothing else is available.
    if (/^orchestrator\b/i.test(label) || slug.includes("orchestrator")) continue;
    if (seen.has(label)) continue;
    seen.add(label);
    parsed.push({ id: label, label });
  }
  return parsed;
}

export function groupAntigravityModelFamilies(
  entries: ReadonlyArray<{ readonly id: string; readonly label?: string }>,
): ReadonlyArray<AntigravityModelFamily> {
  const byFamily = new Map<string, Map<string, string>>();
  for (const entry of entries) {
    const rawLabel = (entry.label?.trim() || entry.id.trim()).trim();
    if (!rawLabel || rawLabel === "default") continue;
    const match = EFFORT_SUFFIX_RE.exec(rawLabel);
    const baseName = match ? rawLabel.slice(0, match.index).trim() : rawLabel;
    const effortKey = match?.[1] ? match[1].toLowerCase() : "default";
    let familyMap = byFamily.get(baseName);
    if (!familyMap) {
      familyMap = new Map<string, string>();
      byFamily.set(baseName, familyMap);
    }
    if (!familyMap.has(effortKey)) {
      familyMap.set(effortKey, rawLabel);
    }
  }
  const result: Array<AntigravityModelFamily> = [];
  for (const [baseName, efforts] of byFamily) {
    knownAgyLabelByFamilyAndEffort.set(baseName.toLowerCase(), efforts);
    result.push({ baseName, efforts });
  }
  return result;
}

export function resolveAntigravityAgyLabel(
  modelId: string,
  reasoningEffort?: string | null,
): string {
  const trimmed = modelId.trim();
  const explicitSuffix = EFFORT_SUFFIX_RE.exec(trimmed);
  const baseName = explicitSuffix ? trimmed.slice(0, explicitSuffix.index).trim() : trimmed;
  const normalizedEffort = reasoningEffort?.trim().toLowerCase() || "";
  const effectiveEffort =
    normalizedEffort && normalizedEffort !== "default"
      ? normalizedEffort
      : (explicitSuffix?.[1]?.toLowerCase() ?? "high");

  const familyMap = knownAgyLabelByFamilyAndEffort.get(baseName.toLowerCase());
  if (familyMap) {
    const exact = familyMap.get(effectiveEffort);
    if (exact) return exact;
    for (const fallback of ["high", "medium", "xhigh", "low", "thinking", "default"]) {
      const hit = familyMap.get(fallback);
      if (hit) return hit;
    }
  }

  if (explicitSuffix && (!normalizedEffort || normalizedEffort === "default")) {
    return trimmed;
  }
  const suffixLabel = EFFORT_DISPLAY_LABELS[effectiveEffort] ?? "High";
  return `${baseName} (${suffixLabel})`;
}

function buildAntigravityModelCapabilities(
  baseCapabilities: ModelCapabilities,
  family: AntigravityModelFamily,
): ModelCapabilities {
  const orderedEfforts = EFFORT_ORDER.filter((key) => family.efforts.has(key));
  if (orderedEfforts.length === 0) return baseCapabilities;
  const defaultEffort = orderedEfforts.includes("high")
    ? "high"
    : orderedEfforts.includes("medium")
      ? "medium"
      : orderedEfforts[0]!;
  const baseDescriptors = baseCapabilities.optionDescriptors ?? [];
  const nextDescriptors: Array<ProviderOptionDescriptor> = baseDescriptors.map((descriptor) => {
    if (descriptor.id !== "reasoningEffort" || descriptor.type !== "select") {
      return descriptor;
    }
    return {
      ...descriptor,
      label: TrimmedNonEmptyString.make("Thinking Level"),
      currentValue: TrimmedNonEmptyString.make(defaultEffort),
      options: orderedEfforts.map((effortKey) => ({
        id: TrimmedNonEmptyString.make(effortKey),
        label: TrimmedNonEmptyString.make(EFFORT_DISPLAY_LABELS[effortKey] ?? effortKey),
        ...(effortKey === defaultEffort ? { isDefault: true } : {}),
      })),
    };
  });
  return createModelCapabilities({ optionDescriptors: nextDescriptors });
}

async function discoverLiveAntigravityModels(
  agyPath: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<ReadonlyArray<{ readonly id: string; readonly label: string }> | null> {
  const binPath = agyPath?.trim() || "agy";
  const now = Date.now();
  if (
    cachedAgyModels &&
    cachedAgyModels.binPath === binPath &&
    now - cachedAgyModels.fetchedAt < AGY_MODELS_CACHE_TTL_MS
  ) {
    return cachedAgyModels.models;
  }
  try {
    const { stdout } = await execFileAsync(binPath, ["models"], {
      env,
      timeout: 12_000,
      maxBuffer: 1024 * 1024,
    });
    const models = parseAgyModelsOutput(String(stdout ?? ""));
    if (models.length > 0) {
      cachedAgyModels = { binPath, fetchedAt: now, models };
      return models;
    }
  } catch {
    // Fall back to Open Design daemon's reported antigravity models.
  }
  return null;
}

function modelSortPriority(agentId: string, modelId: string): number {
  if (agentId === "amr") {
    return AMR_MODEL_METADATA[modelId]?.priority ?? 0;
  }
  if (agentId === "antigravity") {
    const lower = modelId.toLowerCase();
    let score = 10;
    if (lower.includes("gemini 4 neon")) score = 100;
    else if (lower.includes("claude opus")) score = 90;
    else if (lower.includes("claude sonnet")) score = 85;
    else if (lower.includes("gemini 4 carbon")) score = 75;
    else if (lower.includes("gemini 4 hydrogen")) score = 70;
    else if (lower.includes("gemini 4 argon")) score = 65;
    else if (lower.includes("gemini 3.8 flash")) score = 55;
    else if (lower.includes("gemini 3.5 flash")) score = 45;
    else if (lower.includes("gemini 3.1 pro")) score = 40;
    if (lower.includes("(high)")) score += 4;
    else if (lower.includes("(xhigh)")) score += 3;
    else if (lower.includes("(medium)")) score += 2;
    else if (lower.includes("(low)")) score += 1;
    return score;
  }
  if (agentId === "codex") {
    const lower = modelId.toLowerCase();
    if (lower === "gpt-6.2-sol") return 100;
    if (lower === "gpt-6.2-astra") return 95;
    if (lower === "gpt-6.1-terra") return 90;
    if (lower === "gpt-6.1-sol") return 85;
    if (lower === "gpt-reserve") return 80;
    if (lower === "gpt-6-astra") return 75;
    if (lower === "gpt-6-sol") return 70;
    if (lower === "gpt-6-luna") return 65;
    if (lower === "gpt-5.6-sol") return 55;
    if (lower === "gpt-5.6-terra") return 50;
    if (lower === "gpt-5.6-luna") return 45;
    return 10;
  }
  return 0;
}

function formatOpenDesignModelName(
  agentId: string,
  model: { readonly id: string; readonly label?: string },
): string {
  if (agentId === "amr") {
    const meta = AMR_MODEL_METADATA[model.id];
    if (meta) return meta.name;
  }
  if (agentId === "codex") {
    const raw = (model.label?.trim() || model.id).replace(/-/g, " ");
    return raw
      .replace(/^gpt\s+/i, "GPT-")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (model.label?.trim() && model.label !== model.id) {
    return model.label.trim();
  }
  if (agentId === "antigravity") {
    return model.id.trim();
  }
  return model.id
    .split("/")
    .pop()!
    .replace(/[-_]+/g, " ")
    .replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

export function buildOpenDesignOptionDescriptors(
  designSystems?: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly title?: string;
    readonly summary?: string;
  }>,
  skills?: ReadonlyArray<{ readonly id: string; readonly name?: string }>,
): ReadonlyArray<ProviderOptionDescriptor> {
  const dsSeen = new Set<string>();
  const dsChoices: Array<ProviderOptionChoice> = [];
  for (const item of designSystems
    ? CURATED_DESIGN_SYSTEM_CHOICES.slice(0, 1)
    : CURATED_DESIGN_SYSTEM_CHOICES) {
    dsSeen.add(item.id);
    dsChoices.push({
      id: TrimmedNonEmptyString.make(item.id),
      label: TrimmedNonEmptyString.make(item.label),
      ...(item.id === "default" ? { isDefault: true } : {}),
    });
  }
  for (const ds of designSystems ?? []) {
    const id = ds.id?.trim();
    const label = (ds.name ?? ds.title ?? ds.id)?.trim();
    if (!id || !label || dsSeen.has(id)) continue;
    dsSeen.add(id);
    dsChoices.push({
      id: TrimmedNonEmptyString.make(id),
      label: TrimmedNonEmptyString.make(label),
      ...(ds.summary?.trim() ? { description: TrimmedNonEmptyString.make(ds.summary.trim()) } : {}),
    });
  }

  const skillSeen = new Set<string>();
  const skillChoices: Array<ProviderOptionChoice> = [];
  for (const item of skills ? CURATED_SKILL_CHOICES.slice(0, 1) : CURATED_SKILL_CHOICES) {
    skillSeen.add(item.id);
    skillChoices.push({
      id: TrimmedNonEmptyString.make(item.id),
      label: TrimmedNonEmptyString.make(item.label),
      ...(item.id === "auto" ? { isDefault: true } : {}),
    });
  }
  for (const sk of skills ?? []) {
    const id = sk.id?.trim();
    const label = (sk.name ?? sk.id)?.trim();
    if (!id || !label || skillSeen.has(id)) continue;
    skillSeen.add(id);
    skillChoices.push({
      id: TrimmedNonEmptyString.make(id),
      label: TrimmedNonEmptyString.make(`${label} (${id})`),
    });
  }

  return [
    {
      id: TrimmedNonEmptyString.make("projectType"),
      label: TrimmedNonEmptyString.make("Project type"),
      type: "select",
      currentValue: TrimmedNonEmptyString.make("auto"),
      options: openDesignProjectTypeChoices,
    },
    {
      id: TrimmedNonEmptyString.make("sessionMode"),
      label: TrimmedNonEmptyString.make("Design Mode"),
      description: TrimmedNonEmptyString.make(
        "Open Design session mode: Design Studio (full OD Next pipeline & artifacts), Direct Chat, or Plan.",
      ),
      type: "select",
      currentValue: TrimmedNonEmptyString.make("design"),
      options: [
        {
          id: TrimmedNonEmptyString.make("design"),
          label: TrimmedNonEmptyString.make("Design Studio"),
          description: TrimmedNonEmptyString.make(
            "Full Open Design pipeline: discovery brief, skills, design systems, live artifacts & HTML deliverables",
          ),
          isDefault: true,
        },
        {
          id: TrimmedNonEmptyString.make("chat"),
          label: TrimmedNonEmptyString.make("Direct Chat"),
          description: TrimmedNonEmptyString.make(
            "Fast conversational & direct implementation mode without discovery brief gate",
          ),
        },
        {
          id: TrimmedNonEmptyString.make("plan"),
          label: TrimmedNonEmptyString.make("Design Plan"),
          description: TrimmedNonEmptyString.make(
            "Plan design architecture, visual direction, and component specifications first",
          ),
        },
      ],
    },
    {
      id: TrimmedNonEmptyString.make("designSystem"),
      label: TrimmedNonEmptyString.make("Design System"),
      description: TrimmedNonEmptyString.make(
        "Brand design system injected into Open Design's prompt & token pipeline.",
      ),
      type: "select",
      currentValue: TrimmedNonEmptyString.make("default"),
      options: dsChoices,
    },
    {
      id: TrimmedNonEmptyString.make("skill"),
      label: TrimmedNonEmptyString.make("Design Skill"),
      description: TrimmedNonEmptyString.make(
        "Specialized Open Design skill package to stage for the turn.",
      ),
      type: "select",
      currentValue: TrimmedNonEmptyString.make("auto"),
      options: skillChoices,
    },
    {
      id: TrimmedNonEmptyString.make("reasoningEffort"),
      label: TrimmedNonEmptyString.make("Reasoning"),
      type: "select",
      role: "reasoning",
      currentValue: TrimmedNonEmptyString.make("default"),
      options: [
        {
          id: TrimmedNonEmptyString.make("default"),
          label: TrimmedNonEmptyString.make("Default"),
          isDefault: true,
        },
        { id: TrimmedNonEmptyString.make("low"), label: TrimmedNonEmptyString.make("Low") },
        { id: TrimmedNonEmptyString.make("medium"), label: TrimmedNonEmptyString.make("Medium") },
        { id: TrimmedNonEmptyString.make("high"), label: TrimmedNonEmptyString.make("High") },
        { id: TrimmedNonEmptyString.make("xhigh"), label: TrimmedNonEmptyString.make("XHigh") },
      ],
    },
  ];
}

export function openDesignModelSlug(agentId: string, modelId: string): string {
  return `${agentId}:${modelId}`;
}

export function parseOpenDesignModelSlug(rawSlug: string | null | undefined): {
  readonly agentId: string;
  readonly modelId: string;
} {
  const trimmed = rawSlug?.trim() || OPEN_DESIGN_DEFAULT_MODEL_SLUG;
  if (trimmed === "default") {
    return { agentId: "amr", modelId: "deepseek-v4.1-flash" };
  }
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const prefix = trimmed.slice(0, colonIdx);
    const rest = trimmed.slice(colonIdx + 1);
    if (/^[a-z][a-z0-9-]*$/.test(prefix) && rest) {
      return { agentId: prefix, modelId: rest };
    }
  }
  return { agentId: "amr", modelId: trimmed };
}

interface DaemonAgentsResponse {
  readonly agents?: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly path?: string;
    readonly available?: boolean;
    readonly authStatus?: string;
    readonly plan?: string;
    readonly balanceUsd?: string;
    readonly models?: ReadonlyArray<{
      readonly id: string;
      readonly label?: string;
      readonly enabled?: boolean;
      readonly isDefault?: boolean;
      readonly default?: boolean;
    }>;
  }>;
}

interface DaemonSkillsResponse {
  readonly skills?: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly description?: string;
    readonly category?: string;
    readonly scenario?: string;
    readonly dir?: string;
  }>;
}

interface DaemonDesignSystemsResponse {
  readonly designSystems?: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly title?: string;
    readonly summary?: string;
    readonly category?: string;
  }>;
}

interface DaemonAmrModelsResponse {
  readonly source?: string;
  readonly models?: ReadonlyArray<{
    readonly id: string;
    readonly label?: string;
    readonly enabled?: boolean;
    readonly isDefault?: boolean;
    readonly default?: boolean;
  }>;
}

const openDesignPresentation = () => ({
  displayName: "Open Design",
  showInteractionModeToggle: true,
  supportedRuntimeModes: OPEN_DESIGN_SUPPORTED_RUNTIME_MODES,
});

function buildModelsList(
  settings: OpenDesignSettings,
  capabilities: ModelCapabilities,
  daemonAgents?: DaemonAgentsResponse["agents"],
  liveAntigravityModels?: ReadonlyArray<{ readonly id: string; readonly label: string }> | null,
  amrModels?: DaemonAmrModelsResponse["models"],
): {
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly subProviders: ReadonlyArray<ServerProviderSubProvider>;
} {
  const rawModels: Array<ServerProviderModel> = [];
  const subProviders: Array<ServerProviderSubProvider> = [];
  const fallbackAmrModels = FALLBACK_AMR_MODELS.map((model) => ({
    ...model,
    default: model.id === "deepseek-v4.1-flash",
  }));
  const agents: NonNullable<DaemonAgentsResponse["agents"]> = daemonAgents ?? [
    {
      id: "amr",
      models: amrModels && amrModels.length > 0 ? amrModels : fallbackAmrModels,
    } satisfies NonNullable<DaemonAgentsResponse["agents"]>[number],
  ];

  const enabledAgents = parseOpenDesignEnabledAgents(settings.enabledAgents);
  for (const agent of agents) {
    if (
      !includesOpenDesignAgent(enabledAgents, agent.id) ||
      agent.available === false ||
      agent.authStatus === "missing"
    ) {
      continue;
    }
    const sourceModels =
      agent.id === "antigravity" && liveAntigravityModels && liveAntigravityModels.length > 0
        ? liveAntigravityModels
        : agent.id === "amr"
          ? agent.models && agent.models.length > 0
            ? agent.models
            : amrModels && amrModels.length > 0
              ? amrModels
              : fallbackAmrModels
          : (agent.models ?? []);
    const models = sourceModels.filter((model) => {
      const id = model.id.trim();
      if (!id) return false;
      if ("enabled" in model && model.enabled === false) return false;
      if (agent.id === "antigravity" && id === "default") return false;
      if (agent.id === "codex" && CODEX_SKIP_MODEL_IDS.has(id)) return false;
      return true;
    });
    if (models.length === 0) continue;

    const groupName = agentGroupName(agent);
    const group = TrimmedNonEmptyString.make(groupName);
    if (!subProviders.some((item) => item.name === group)) {
      subProviders.push({ name: group });
    }

    if (agent.id === "antigravity") {
      const families = groupAntigravityModelFamilies(models);
      for (const family of families) {
        const slugValue = openDesignModelSlug("antigravity", family.baseName);
        if (rawModels.some((item) => item.slug === slugValue)) continue;
        rawModels.push({
          slug: TrimmedNonEmptyString.make(slugValue),
          name: TrimmedNonEmptyString.make(family.baseName),
          subProvider: group,
          isCustom: false,
          capabilities: buildAntigravityModelCapabilities(capabilities, family),
        });
      }
      continue;
    }

    for (const model of models) {
      const slugValue = openDesignModelSlug(agent.id, model.id);
      if (rawModels.some((item) => item.slug === slugValue)) continue;
      const name = formatOpenDesignModelName(agent.id, model);
      const isDefault =
        agent.id === "amr" &&
        (("isDefault" in model && model.isDefault === true) ||
          ("default" in model && model.default === true));
      rawModels.push({
        slug: TrimmedNonEmptyString.make(slugValue),
        name: TrimmedNonEmptyString.make(name),
        subProvider: group,
        isCustom: false,
        ...(isDefault ? { isDefault: true } : {}),
        capabilities,
      });
    }
  }

  return {
    models: providerModelsFromSettings(
      rawModels.sort((a, b) => {
        const aGroupRank = SUB_PROVIDER_ORDER[a.subProvider ?? ""] ?? 99;
        const bGroupRank = SUB_PROVIDER_ORDER[b.subProvider ?? ""] ?? 99;
        if (aGroupRank !== bGroupRank) return aGroupRank - bGroupRank;
        const aParsed = parseOpenDesignModelSlug(a.slug);
        const bParsed = parseOpenDesignModelSlug(b.slug);
        const aPriority = modelSortPriority(aParsed.agentId, aParsed.modelId);
        const bPriority = modelSortPriority(bParsed.agentId, bParsed.modelId);
        return (
          Number(!!b.isDefault) - Number(!!a.isDefault) ||
          bPriority - aPriority ||
          a.name.localeCompare(b.name, undefined, { numeric: true })
        );
      }),
      settings.customModels,
      capabilities,
    ),
    subProviders: subProviders.sort(
      (a, b) =>
        (SUB_PROVIDER_ORDER[a.name] ?? 99) - (SUB_PROVIDER_ORDER[b.name] ?? 99) ||
        a.name.localeCompare(b.name),
    ),
  };
}

export function mapOpenDesignSkillsToServerSkills(
  skillsDir: string,
  skills: DaemonSkillsResponse["skills"],
): ReadonlyArray<ServerProviderSkill> {
  const out: Array<ServerProviderSkill> = [];
  const seen = new Set<string>();
  for (const skill of skills ?? []) {
    const id = skill.id?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displayName = skill.name?.trim() || id;
    const description = skill.description?.trim();
    const skillPath = skill.dir?.trim() || `${skillsDir}/${id}/SKILL.md`;
    out.push({
      name: TrimmedNonEmptyString.make(id),
      displayName: TrimmedNonEmptyString.make(displayName),
      ...(description
        ? {
            description: TrimmedNonEmptyString.make(description.slice(0, 500)),
            shortDescription: TrimmedNonEmptyString.make(description.slice(0, 140)),
          }
        : {}),
      path: TrimmedNonEmptyString.make(skillPath),
      scope: TrimmedNonEmptyString.make(skill.category?.trim() || "open-design"),
      enabled: true,
      userInvocable: true,
    });
  }
  return out;
}

export const buildInitialOpenDesignProviderSnapshot = (
  settings: OpenDesignSettings,
): Effect.Effect<ServerProviderDraft> =>
  Effect.map(DateTime.now, (now) => {
    const checkedAt = DateTime.formatIso(now);
    const capabilities = createModelCapabilities({
      optionDescriptors: buildOpenDesignOptionDescriptors(),
    });
    const { models, subProviders } = buildModelsList(settings, capabilities);
    return {
      ...buildServerProvider({
        driver: OPEN_DESIGN_DRIVER_KIND,
        presentation: openDesignPresentation(),
        enabled: settings.enabled,
        checkedAt,
        models,
        probe: {
          installed: settings.enabled,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: settings.enabled
            ? "Connecting to Open Design app daemon..."
            : "Open Design is disabled in T3 Code settings.",
        },
      }),
      subProviders,
      slashCommands: OPEN_DESIGN_SLASH_COMMANDS,
      supportsTextGeneration: false,
    };
  });

export const checkOpenDesignProviderStatus = Effect.fn("checkOpenDesignProviderStatus")(function* (
  settings: OpenDesignSettings,
  environment: NodeJS.ProcessEnv,
): Effect.fn.Return<ServerProviderDraft> {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const defaultCapabilities = createModelCapabilities({
    optionDescriptors: buildOpenDesignOptionDescriptors(),
  });
  if (!settings.enabled) {
    const { models, subProviders } = buildModelsList(settings, defaultCapabilities);
    return {
      ...buildServerProvider({
        driver: OPEN_DESIGN_DRIVER_KIND,
        presentation: openDesignPresentation(),
        enabled: false,
        checkedAt,
        models,
        probe: {
          installed: false,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: "Open Design is disabled in T3 Code settings.",
        },
      }),
      subProviders,
      slashCommands: OPEN_DESIGN_SLASH_COMMANDS,
      supportsTextGeneration: false,
    };
  }

  const appPaths = resolveOpenDesignAppPaths(settings, environment);
  if (!appPaths) {
    const { models, subProviders } = buildModelsList(settings, defaultCapabilities);
    return {
      ...buildServerProvider({
        driver: OPEN_DESIGN_DRIVER_KIND,
        presentation: openDesignPresentation(),
        enabled: true,
        checkedAt,
        models,
        probe: {
          installed: false,
          version: null,
          status: "error",
          auth: { status: "unknown" },
          message:
            "T3 Code's embedded headless Open Design engine was not found. Rebuild the headless runtime or set a custom path in Open Design provider settings.",
        },
      }),
      subProviders,
      slashCommands: OPEN_DESIGN_SLASH_COMMANDS,
      supportsTextGeneration: false,
    };
  }

  const daemon = yield* Effect.promise(() =>
    resolveOpenDesignDaemon(settings, environment, { autoStart: true }),
  );
  if (!daemon) {
    const { models, subProviders } = buildModelsList(settings, defaultCapabilities);
    const detail = getLastOpenDesignDaemonError();
    return {
      ...buildServerProvider({
        driver: OPEN_DESIGN_DRIVER_KIND,
        presentation: openDesignPresentation(),
        enabled: true,
        checkedAt,
        models,
        probe: {
          installed: true,
          version: null,
          status: "error",
          auth: { status: "unknown" },
          message: detail
            ? `T3 Code's embedded headless Open Design daemon could not be started or reached: ${detail}`
            : "T3 Code's embedded headless Open Design daemon could not be started or reached.",
        },
      }),
      subProviders,
      slashCommands: OPEN_DESIGN_SLASH_COMMANDS,
      supportsTextGeneration: false,
    };
  }

  const [agentsRes, amrModelsRes, skillsRes, designSystemsRes] = yield* Effect.promise(() =>
    Promise.all([
      fetchOpenDesignJson<DaemonAgentsResponse>(daemon.daemonUrl, "/api/agents", {
        timeoutMs: 12_000,
      }).catch((): DaemonAgentsResponse => ({})),
      fetchOpenDesignJson<DaemonAmrModelsResponse>(daemon.daemonUrl, "/api/amr/models", {
        timeoutMs: 8_000,
      }).catch((): DaemonAmrModelsResponse => ({})),
      fetchOpenDesignJson<DaemonSkillsResponse>(daemon.daemonUrl, "/api/skills", {
        timeoutMs: 8_000,
      }).catch((): DaemonSkillsResponse => ({})),
      fetchOpenDesignJson<DaemonDesignSystemsResponse>(daemon.daemonUrl, "/api/design-systems", {
        timeoutMs: 8_000,
      }).catch((): DaemonDesignSystemsResponse => ({})),
    ]),
  );

  const antigravityAgent = (agentsRes.agents ?? []).find((a) => a.id === "antigravity");
  const liveAntigravityModels =
    antigravityAgent && antigravityAgent.available !== false
      ? yield* Effect.promise(() =>
          discoverLiveAntigravityModels(antigravityAgent.path, environment),
        )
      : null;

  const optionDescriptors = buildOpenDesignOptionDescriptors(
    designSystemsRes.designSystems,
    skillsRes.skills,
  );
  const capabilities = createModelCapabilities({ optionDescriptors });
  const { models, subProviders } = buildModelsList(
    settings,
    capabilities,
    agentsRes.agents,
    liveAntigravityModels,
    amrModelsRes.models,
  );
  const skills = mapOpenDesignSkillsToServerSkills(daemon.paths.skillsDir, skillsRes.skills);

  const amrAgent = (agentsRes.agents ?? []).find((a) => a.id === "amr");
  const authLabelParts: Array<string> = [];
  if (amrAgent?.plan) {
    authLabelParts.push(`Open Design Cloud (${amrAgent.plan})`);
  } else {
    authLabelParts.push(appPaths.isEmbedded ? "Embedded Headless Engine" : "Open Design App");
  }
  if (amrAgent?.balanceUsd) {
    authLabelParts.push(`$${amrAgent.balanceUsd} credits`);
  }
  const auth: ServerProviderAuth =
    amrAgent?.authStatus === "missing"
      ? { status: "authenticated", label: TrimmedNonEmptyString.make("Local Runtimes Connected") }
      : {
          status: "authenticated",
          label: TrimmedNonEmptyString.make(authLabelParts.join(" · ")),
        };

  const probe: ProviderProbeResult = {
    installed: true,
    version: daemon.version ?? (appPaths.isEmbedded ? "0.27.3-headless" : "0.27.2"),
    status: models.length > 0 && agentsRes.agents ? "ready" : "warning",
    auth: models.length > 0 && agentsRes.agents ? auth : { status: "unknown" },
    ...(!agentsRes.agents ? { message: "Open Design's model catalog could not be loaded." } : {}),
    ...(agentsRes.agents && models.length === 0
      ? { message: "Open Design has no available models." }
      : {}),
  };

  return {
    ...buildServerProvider({
      driver: OPEN_DESIGN_DRIVER_KIND,
      presentation: openDesignPresentation(),
      enabled: true,
      checkedAt,
      models,
      probe,
    }),
    subProviders,
    skills,
    slashCommands: OPEN_DESIGN_SLASH_COMMANDS,
    supportsTextGeneration: false,
  };
});

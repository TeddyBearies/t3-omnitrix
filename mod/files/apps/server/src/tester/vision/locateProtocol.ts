import type {
  LogicalPoint,
  LogicalRect,
  SemanticLocatorSnapshot,
  TesterHitSource,
} from "@t3tools/contracts";
import type {
  AtomicObservation,
  TargetSurface,
  VlmMessageRequest,
  VlmMessageResponse,
} from "../types.ts";
import { projectBboxToLogical, rectCenter } from "./imagePreprocess.ts";
import { expandSearchArea, mergeSearchAreaResults } from "./sectionLocate.ts";
import type { TaskCache } from "./taskCache.ts";

export interface LocateRequest {
  readonly prompt: string;
  readonly route: string;
  readonly observation: AtomicObservation;
  readonly deepLocate: boolean;
  readonly planRect?: LogicalRect | null;
  readonly semanticHint?: string | null;
  readonly domControls?: ReadonlyArray<{
    readonly index: number;
    readonly label: string;
    readonly role: string;
    readonly testId?: string;
    readonly rect: LogicalRect;
  }>;
}

export interface LocateResult {
  readonly hitBy: TesterHitSource;
  readonly point: LogicalPoint;
  readonly targetRect: LogicalRect;
  readonly searchAreaRect: LogicalRect | null;
  readonly semanticLocator: SemanticLocatorSnapshot | null;
  readonly estimatedCostUsd: number;
}

function isWithin(point: LogicalPoint, area: LogicalRect): boolean {
  return (
    point.x >= area.left &&
    point.x <= area.left + area.width &&
    point.y >= area.top &&
    point.y <= area.top + area.height
  );
}

/** The model answered twice, and neither answer could be used. */
export class ModelReplyError extends Error {
  override readonly name = "ModelReplyError";
  constructor(reply: string) {
    super(`The AI's answer couldn't be read: ${reply.slice(0, 160)}`);
  }
}

/**
 * Extracts a JSON object from potentially noisy VLM output and retries once with
 * semantic correction feedback when the model emits malformed syntax
 * (Midscene `withSemanticRetryFeedback` pattern).
 */
export async function parseJsonWithSemanticRetry<T>(
  initialPrompt: VlmMessageRequest,
  askModel: (req: VlmMessageRequest) => Promise<VlmMessageResponse>,
  validate: (parsed: unknown) => T | null,
): Promise<{ readonly data: T; readonly costUsd: number }> {
  let totalCost = 0;
  let lastRaw = "";
  let req = initialPrompt;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await askModel(req);
    totalCost += res.estimatedCostUsd;
    lastRaw = res.text.trim();
    const cleaned = lastRaw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as unknown;
        const valid = validate(parsed);
        if (valid !== null) {
          return { data: valid, costUsd: totalCost };
        }
      } catch {
        // Fall through to semantic retry
      }
    }
    req = {
      ...initialPrompt,
      userPrompt:
        initialPrompt.userPrompt +
        `\n\nYour previous response was not valid JSON matching the required schema (${lastRaw.slice(0, 180)}). Return ONLY a single valid JSON object with no commentary.`,
    };
  }

  throw new ModelReplyError(lastRaw);
}

/**
 * 4-Tier Element Resolution Waterfall:
 * 1. `plan`     — Reuse inline coordinates supplied by the planner when `deepLocate` is off.
 * 2. `semantic` — Match stable testId / role+name / accessible label directly from DOM controls.
 * 3. `cache`    — Resolve durable semantic feature from `TaskCache` (marking stale on miss).
 * 4. `ai`       — VLM locate with optional two-stage `deepLocate` section expansion + back-projection,
 *                 then persist the resolved semantic locator back into `TaskCache`.
 */
export async function resolveElementWaterfall(
  request: LocateRequest,
  deps: {
    readonly surface: TargetSurface;
    readonly cache: TaskCache;
    readonly askModel: (req: VlmMessageRequest) => Promise<VlmMessageResponse>;
  },
): Promise<LocateResult> {
  const { surface, cache, askModel } = deps;
  const { prompt, route, observation, deepLocate, planRect, semanticHint, domControls } = request;

  // Tier 1: Direct Plan coordinates (when deepLocate is disabled)
  if (!deepLocate && planRect && planRect.width > 1 && planRect.height > 1) {
    const point = rectCenter(planRect);
    const semanticLocator =
      (await surface.resolveSemanticLocatorAt?.(point).catch(() => null)) ?? null;
    return {
      hitBy: "plan",
      point,
      targetRect: planRect,
      searchAreaRect: null,
      semanticLocator,
      estimatedCostUsd: 0,
    };
  }

  // Tier 2: Semantic hit (direct testId / role+label match on live target controls)
  if (domControls && domControls.length > 0) {
    const needle = (semanticHint || prompt).trim().toLowerCase();
    const direct =
      domControls.find((c) => c.testId && c.testId.toLowerCase() === needle) ??
      domControls.find((c) => c.label.trim().toLowerCase() === needle) ??
      domControls.find((c) => needle.length >= 4 && c.label.trim().toLowerCase().includes(needle));
    if (direct) {
      const point = rectCenter(direct.rect);
      const semanticLocator = (await surface
        .resolveSemanticLocatorAt?.(point)
        .catch(() => null)) ?? {
        ...(direct.testId ? { testId: direct.testId } : {}),
        role: direct.role,
        accessibleName: direct.label,
      };
      return {
        hitBy: "semantic",
        point,
        targetRect: direct.rect,
        searchAreaRect: null,
        semanticLocator,
        estimatedCostUsd: 0,
      };
    }
  }

  // Tier 3: Dual-level TaskCache hit (semantic-first cached locator)
  const cached = cache.matchLocate(route, prompt);
  if (cached && surface.resolveRectForCachedFeature) {
    const rect = await surface.resolveRectForCachedFeature(cached.entry.feature).catch(() => null);
    if (rect) {
      const point = rectCenter(rect);
      const semanticLocator = (await surface
        .resolveSemanticLocatorAt?.(point)
        .catch(() => null)) ?? {
        ...cached.entry.feature,
      };
      return {
        hitBy: "cache",
        point,
        targetRect: rect,
        searchAreaRect: null,
        semanticLocator,
        estimatedCostUsd: 0,
      };
    }
    // Cached locator went stale: mark index for in-place replacement after AI re-locate
    cache.markStale("locate", route, prompt, cached.index);
  }

  // Tier 4: AI Locate (+ Two-Stage Section Crop/Zoom when deepLocate is enabled)
  const size = observation.logicalSize;
  const controlSummary = (domControls ?? []).slice(0, 45).map((c) => ({
    index: c.index,
    role: c.role,
    label: c.label,
    ...(c.testId ? { testId: c.testId } : {}),
    bbox: [
      Math.round((c.rect.left / size.width) * 1000),
      Math.round((c.rect.top / size.height) * 1000),
      Math.round(((c.rect.left + c.rect.width) / size.width) * 1000),
      Math.round(((c.rect.top + c.rect.height) / size.height) * 1000),
    ],
  }));

  const locateSchemaPrompt = [
    `Locate the UI element described as: "${prompt}".`,
    `Viewport logical size: ${size.width}x${size.height}.`,
    `Return ONLY JSON: {"controlIndex": number | null, "bbox": [x1, y1, x2, y2], "references": [[x1,y1,x2,y2]]} using 0..1000 normalized coordinates.`,
    `Visible controls: ${JSON.stringify(controlSummary)}`,
  ].join("\n");

  const { data: pass1, costUsd: pass1Cost } = await parseJsonWithSemanticRetry(
    {
      systemPrompt:
        "You are a precision UI element locator. Return exact normalized [x1,y1,x2,y2] (0..1000) or matching controlIndex.",
      userPrompt: locateSchemaPrompt,
      imageBase64: observation.screenshotBase64,
      imageMime: observation.mime,
      maxTokens: 250,
    },
    askModel,
    (parsed) => {
      if (!parsed || typeof parsed !== "object") return null;
      const obj = parsed as {
        controlIndex?: unknown;
        bbox?: unknown;
        references?: unknown;
      };
      if (
        typeof obj.controlIndex === "number" &&
        domControls?.some((c) => c.index === obj.controlIndex)
      ) {
        return {
          controlIndex: obj.controlIndex,
          bbox: null as readonly [number, number, number, number] | null,
          references: [] as ReadonlyArray<readonly [number, number, number, number]>,
        };
      }
      if (
        Array.isArray(obj.bbox) &&
        obj.bbox.length === 4 &&
        obj.bbox.every((n) => typeof n === "number" && Number.isFinite(n))
      ) {
        const refs = Array.isArray(obj.references)
          ? obj.references.filter(
              (r): r is [number, number, number, number] =>
                Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === "number"),
            )
          : [];
        return {
          controlIndex: null as number | null,
          bbox: [obj.bbox[0], obj.bbox[1], obj.bbox[2], obj.bbox[3]] as const,
          references: refs,
        };
      }
      return null;
    },
  );

  let targetRect: LogicalRect;
  let searchAreaRect: LogicalRect | null = null;
  let totalCost = pass1Cost;

  if (pass1.controlIndex !== null) {
    const matched = domControls!.find((c) => c.index === pass1.controlIndex)!;
    targetRect = matched.rect;
  } else {
    const initialRect = projectBboxToLogical(pass1.bbox!, size);
    if (deepLocate) {
      const refRects = pass1.references.map((r) => projectBboxToLogical(r, size));
      const merged = mergeSearchAreaResults(initialRect, refRects);
      searchAreaRect = expandSearchArea(merged, size);
      // The second look gets the same whole picture, so it answers in the same coordinates.
      const toThousandths = [
        Math.round((searchAreaRect.left / size.width) * 1000),
        Math.round((searchAreaRect.top / size.height) * 1000),
        Math.round(((searchAreaRect.left + searchAreaRect.width) / size.width) * 1000),
        Math.round(((searchAreaRect.top + searchAreaRect.height) / size.height) * 1000),
      ];
      const finePrompt = [
        `Give the exact bounds of "${prompt}". It should be inside [${toThousandths.join(", ")}].`,
        `Return ONLY JSON: {"bbox":[x1,y1,x2,y2]} in 0..1000 coordinates of the whole picture.`,
      ].join("\n");
      const fine = await parseJsonWithSemanticRetry(
        {
          systemPrompt: "Refine the target element's bounding box. Look closely at the given area.",
          userPrompt: finePrompt,
          imageBase64: observation.screenshotBase64,
          imageMime: observation.mime,
          maxTokens: 160,
        },
        askModel,
        (parsed) => {
          if (!parsed || typeof parsed !== "object") return null;
          const b = (parsed as { bbox?: unknown }).bbox;
          if (Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number")) {
            return [b[0], b[1], b[2], b[3]] as const;
          }
          return null;
        },
      ).catch(() => null);

      const fineRect = fine ? projectBboxToLogical(fine.data, size) : null;
      if (fine) totalCost += fine.costUsd;
      // An answer outside the area it was asked about is a misread, so the first one stands.
      targetRect =
        fineRect && isWithin(rectCenter(fineRect), searchAreaRect) ? fineRect : initialRect;
    } else {
      targetRect = initialRect;
    }
  }

  const point = rectCenter(targetRect);
  const semanticLocator =
    (await surface.resolveSemanticLocatorAt?.(point).catch(() => null)) ?? null;
  if (semanticLocator) {
    cache.saveLocate(route, prompt, {
      ...(semanticLocator.playwrightLocator
        ? { playwrightLocator: semanticLocator.playwrightLocator }
        : {}),
      ...(semanticLocator.testId ? { testId: semanticLocator.testId } : {}),
      ...(semanticLocator.role ? { role: semanticLocator.role } : {}),
      ...(semanticLocator.accessibleName ? { accessibleName: semanticLocator.accessibleName } : {}),
      ...(semanticLocator.xpaths ? { xpaths: semanticLocator.xpaths } : {}),
    });
  }

  return {
    hitBy: "ai",
    point,
    targetRect,
    searchAreaRect,
    semanticLocator,
    estimatedCostUsd: totalCost,
  };
}

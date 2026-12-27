import type { Page } from "playwright-core";
import type {
  AtomicObservation,
  TargetSurface,
  VlmMessageRequest,
  VlmMessageResponse,
} from "../types.ts";
import { parseJsonWithSemanticRetry } from "./locateProtocol.ts";

/** A canvas this much of the window is the app itself, not a chart beside the text. */
const CANVAS_SHARE = 0.4;

/**
 * Whether the screen is a game or drawing surface that paints its own text, which only a picture
 * can check. A Unity screen on a phone reads as one unnamed view, or "Game view".
 */
export async function drawsItsOwnScreen(
  page: Page | null | undefined,
  surface: TargetSurface,
): Promise<boolean> {
  if (page) {
    return page
      .evaluate((share) => {
        const g = globalThis as any;
        return Array.from(g.document.querySelectorAll("canvas")).some((canvas: any) => {
          const box = canvas.getBoundingClientRect();
          return box.width * box.height >= share * g.innerWidth * g.innerHeight;
        });
      }, CANVAS_SHARE)
      .catch(() => false);
  }
  const screen = await surface.readScreen?.();
  if (!screen) return false;
  const words = screen.visibleText.split(/\s+/).filter(Boolean).length;
  return words <= 3 && screen.controls.length <= 1;
}

export async function seesInPicture(input: {
  readonly text: string;
  readonly observation: AtomicObservation;
  readonly askModel: (request: VlmMessageRequest) => Promise<VlmMessageResponse>;
}): Promise<{ readonly visible: boolean; readonly costUsd: number }> {
  const { data, costUsd } = await parseJsonWithSemanticRetry(
    {
      systemPrompt:
        "You check a screenshot of an app under test. Judge only what the picture shows.",
      userPrompt: `Is the text ${JSON.stringify(input.text)} shown in this picture? Reply with JSON only: {"visible":true|false}`,
      imageBase64: input.observation.screenshotBase64,
      imageMime: input.observation.mime,
    },
    input.askModel,
    (parsed) => {
      const visible = (parsed as { visible?: unknown } | null)?.visible;
      return typeof visible === "boolean" ? { visible } : null;
    },
  );
  return { visible: data.visible, costUsd };
}

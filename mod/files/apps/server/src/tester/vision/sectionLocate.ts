import type { LogicalRect, LogicalSize } from "@t3tools/contracts";

export interface CropMapping {
  readonly searchArea: LogicalRect;
  readonly scale: number;
}

/**
 * Merges a primary target area box with optional surrounding reference landmark boxes
 * (Midscene `section-locate.ts` `mergeSearchAreaResults` pattern).
 */
export function mergeSearchAreaResults(
  primary: LogicalRect,
  references: ReadonlyArray<LogicalRect> = [],
): LogicalRect {
  let minLeft = primary.left;
  let minTop = primary.top;
  let maxRight = primary.left + primary.width;
  let maxBottom = primary.top + primary.height;

  for (const ref of references) {
    minLeft = Math.min(minLeft, ref.left);
    minTop = Math.min(minTop, ref.top);
    maxRight = Math.max(maxRight, ref.left + ref.width);
    maxBottom = Math.max(maxBottom, ref.top + ref.height);
  }

  return {
    left: Math.round(minLeft),
    top: Math.round(minTop),
    width: Math.max(4, Math.round(maxRight - minLeft)),
    height: Math.max(4, Math.round(maxBottom - minTop)),
  };
}

/**
 * Expands a search area safely with padding while ensuring a minimum crop span and
 * clamping strictly within the viewport bounds (`expandSearchArea` pattern).
 */
export function expandSearchArea(
  area: LogicalRect,
  viewport: LogicalSize,
  options?: { readonly paddingRatio?: number; readonly minSpanPx?: number },
): LogicalRect {
  const paddingRatio = options?.paddingRatio ?? 0.25;
  const minSpanPx = options?.minSpanPx ?? 240;

  const padX = Math.max(24, Math.round(area.width * paddingRatio));
  const padY = Math.max(24, Math.round(area.height * paddingRatio));

  let left = Math.max(0, area.left - padX);
  let top = Math.max(0, area.top - padY);
  let right = Math.min(viewport.width, area.left + area.width + padX);
  let bottom = Math.min(viewport.height, area.top + area.height + padY);

  if (right - left < minSpanPx) {
    const grow = Math.ceil((minSpanPx - (right - left)) / 2);
    left = Math.max(0, left - grow);
    right = Math.min(viewport.width, right + grow);
  }
  if (bottom - top < minSpanPx) {
    const grow = Math.ceil((minSpanPx - (bottom - top)) / 2);
    top = Math.max(0, top - grow);
    bottom = Math.min(viewport.height, bottom + grow);
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.max(4, Math.round(right - left)),
    height: Math.max(4, Math.round(bottom - top)),
  };
}

/**
 * Projects a fine-locate bounding box inside a zoomed/cropped search area back into
 * full-viewport logical coordinates (`section-locate.ts` back-projection).
 */
export function projectFineBoxFromSection(
  fineBoxInCrop: LogicalRect,
  mapping: CropMapping,
  viewport: LogicalSize,
): LogicalRect {
  const scale = mapping.scale > 0 ? mapping.scale : 1;
  const left = Math.max(
    0,
    Math.min(viewport.width - 2, Math.round(mapping.searchArea.left + fineBoxInCrop.left / scale)),
  );
  const top = Math.max(
    0,
    Math.min(viewport.height - 2, Math.round(mapping.searchArea.top + fineBoxInCrop.top / scale)),
  );
  const width = Math.max(
    4,
    Math.min(viewport.width - left, Math.round(fineBoxInCrop.width / scale)),
  );
  const height = Math.max(
    4,
    Math.min(viewport.height - top, Math.round(fineBoxInCrop.height / scale)),
  );
  return { left, top, width, height };
}

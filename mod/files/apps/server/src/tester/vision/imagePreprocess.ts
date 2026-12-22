import type { LogicalPoint, LogicalRect, LogicalSize } from "@t3tools/contracts";

export interface PreparedImageGeometry {
  readonly contentSize: LogicalSize;
  readonly preparedSize: LogicalSize;
  readonly blockSize: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/**
 * Computes model-aligned padded image dimensions (Midscene `image-preprocess` pattern)
 * so returned bounding boxes clip cleanly back to `contentSize` and map accurately
 * into logical CSS/device pixels.
 */
export function prepareImageGeometry(
  logicalSize: LogicalSize,
  shotSize: LogicalSize,
  blockSize = 28,
): PreparedImageGeometry {
  const safeBlock = Math.max(1, Math.round(blockSize));
  const contentW = Math.max(1, Math.round(shotSize.width));
  const contentH = Math.max(1, Math.round(shotSize.height));
  const preparedW = Math.ceil(contentW / safeBlock) * safeBlock;
  const preparedH = Math.ceil(contentH / safeBlock) * safeBlock;

  return {
    contentSize: { width: contentW, height: contentH },
    preparedSize: { width: preparedW, height: preparedH },
    blockSize: safeBlock,
    scaleX: logicalSize.width / contentW,
    scaleY: logicalSize.height / contentH,
  };
}

/**
 * Projects a normalized `[0..1000]` or prepared-pixel bounding box `[x1, y1, x2, y2]`
 * back into clipped logical coordinates (`LogicalRect`).
 */
export function projectBboxToLogical(
  bbox: readonly [number, number, number, number],
  geometry: PreparedImageGeometry,
  coordSpace: "normalized-1000" | "prepared-px" = "normalized-1000",
): LogicalRect {
  const [rawX1, rawY1, rawX2, rawY2] = bbox;
  const x1Prep =
    coordSpace === "normalized-1000"
      ? (rawX1 / 1000) * geometry.preparedSize.width
      : rawX1;
  const y1Prep =
    coordSpace === "normalized-1000"
      ? (rawY1 / 1000) * geometry.preparedSize.height
      : rawY1;
  const x2Prep =
    coordSpace === "normalized-1000"
      ? (rawX2 / 1000) * geometry.preparedSize.width
      : rawX2;
  const y2Prep =
    coordSpace === "normalized-1000"
      ? (rawY2 / 1000) * geometry.preparedSize.height
      : rawY2;

  const clampedX1 = Math.max(0, Math.min(geometry.contentSize.width, Math.min(x1Prep, x2Prep)));
  const clampedY1 = Math.max(0, Math.min(geometry.contentSize.height, Math.min(y1Prep, y2Prep)));
  const clampedX2 = Math.max(clampedX1 + 1, Math.min(geometry.contentSize.width, Math.max(x1Prep, x2Prep)));
  const clampedY2 = Math.max(clampedY1 + 1, Math.min(geometry.contentSize.height, Math.max(y1Prep, y2Prep)));

  return {
    left: Math.round(clampedX1 * geometry.scaleX),
    top: Math.round(clampedY1 * geometry.scaleY),
    width: Math.max(2, Math.round((clampedX2 - clampedX1) * geometry.scaleX)),
    height: Math.max(2, Math.round((clampedY2 - clampedY1) * geometry.scaleY)),
  };
}

export function rectCenter(rect: LogicalRect): LogicalPoint {
  return {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
  };
}

/**
 * Computes a fast deterministic visual signature over sampled bytes of a JPEG/PNG frame
 * and estimates the percentage visual delta [0..1] between two consecutive frames.
 * Used for stuck-screen detection (`< 0.02` delta across 3 consecutive actions).
 */
export function computeFrameSampleSignature(base64: string | null): Uint8Array | null {
  if (!base64 || base64.length < 64) return null;
  const buf = Buffer.from(base64, "base64");
  const sampleCount = 256;
  const out = new Uint8Array(sampleCount);
  // Skip header bytes where JPEG/PNG headers are identical across frames
  const start = Math.min(128, Math.floor(buf.length * 0.1));
  const span = Math.max(1, buf.length - start);
  for (let i = 0; i < sampleCount; i++) {
    const idx = start + Math.floor((i / sampleCount) * span);
    out[i] = buf[Math.min(buf.length - 1, idx)] ?? 0;
  }
  return out;
}

export function computeVisualDelta(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 1;
  let diffCount = 0;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 6) {
      diffCount += 1;
    }
  }
  return diffCount / a.length;
}

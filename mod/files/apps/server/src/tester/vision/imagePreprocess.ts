import type { LogicalPoint, LogicalRect, LogicalSize } from "@t3tools/contracts";

/**
 * Turns a model's `[x1, y1, x2, y2]`, given in thousandths of the picture, into the app's own
 * pixels. The model sees the picture exactly as taken, so no padding or scale comes into it.
 */
export function projectBboxToLogical(
  bbox: readonly [number, number, number, number],
  size: LogicalSize,
): LogicalRect {
  const along = (value: number, length: number) =>
    Math.max(0, Math.min(length, (value / 1000) * length));
  const [x1, x2] = [along(bbox[0], size.width), along(bbox[2], size.width)].sort((a, b) => a - b);
  const [y1, y2] = [along(bbox[1], size.height), along(bbox[3], size.height)].sort((a, b) => a - b);
  return {
    left: Math.round(x1!),
    top: Math.round(y1!),
    width: Math.max(2, Math.round(x2! - x1!)),
    height: Math.max(2, Math.round(y2! - y1!)),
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

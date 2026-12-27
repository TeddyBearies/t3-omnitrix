import type { PreviewAnnotationPayload, PreviewAnnotationRect } from "@t3tools/contracts";

type Marked = Pick<PreviewAnnotationPayload, "elements" | "regions" | "strokes">;

/** Marks this close, in page pixels, are one thing: a circle and the arrow pointing at it. */
const TOUCHING = 8;
/** Keeps a very large board's picture within what a message can carry. */
const MAX_PICTURE_WIDTH = 2000;
const BADGE_COLOR = "#ea580c";

const touches = (a: PreviewAnnotationRect, b: PreviewAnnotationRect) =>
  a.x <= b.x + b.width + TOUCHING &&
  b.x <= a.x + a.width + TOUCHING &&
  a.y <= b.y + b.height + TOUCHING &&
  b.y <= a.y + a.height + TOUCHING;

const around = (a: PreviewAnnotationRect, b: PreviewAnnotationRect): PreviewAnnotationRect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/** The things that were marked, one box each, in the order they are numbered. */
export function boardMarks(marked: Marked): ReadonlyArray<PreviewAnnotationRect> {
  const boxes: PreviewAnnotationRect[] = [];
  for (const rect of [
    ...marked.elements.map((target) => target.rect),
    ...marked.regions.map((target) => target.rect),
    ...marked.strokes.map((target) => target.bounds),
  ]) {
    let box = rect;
    let at = boxes.length;
    // A box that grows may now touch one it did not touch before.
    for (let index = 0; index < boxes.length;) {
      if (!touches(boxes[index]!, box)) {
        index += 1;
        continue;
      }
      box = around(boxes[index]!, box);
      at = Math.min(at, index);
      boxes.splice(index, 1);
      index = 0;
    }
    boxes.splice(Math.min(at, boxes.length), 0, box);
  }
  return boxes;
}

/**
 * The whole board with the marks drawn back on and numbered. The crop the annotation tool
 * takes shows only what was circled, not which screen it is on.
 */
export async function numberedPicture(
  page: Blob,
  /** How wide the page was in its own pixels when it was marked. */
  pageWidth: number,
  marked: Marked,
): Promise<{ readonly picture: Blob; readonly width: number; readonly height: number }> {
  const bitmap = await createImageBitmap(page);
  const shrink = Math.min(1, MAX_PICTURE_WIDTH / bitmap.width);
  const width = Math.round(bitmap.width * shrink);
  const height = Math.round(bitmap.height * shrink);
  const canvas = new OffscreenCanvas(width, height);
  const draw = canvas.getContext("2d");
  if (draw === null) throw new Error("No drawing surface");
  draw.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const scale = width / pageWidth;
  draw.lineCap = "round";
  draw.lineJoin = "round";
  for (const stroke of marked.strokes) {
    draw.strokeStyle = stroke.color;
    draw.lineWidth = stroke.width * scale;
    draw.beginPath();
    stroke.points.forEach((point, index) => {
      if (index === 0) draw.moveTo(point.x * scale, point.y * scale);
      else draw.lineTo(point.x * scale, point.y * scale);
    });
    draw.stroke();
  }
  draw.strokeStyle = BADGE_COLOR;
  draw.lineWidth = 2 * scale;
  for (const { rect } of [...marked.elements, ...marked.regions]) {
    draw.strokeRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale);
  }

  const radius = 11 * scale;
  draw.font = `bold ${13 * scale}px system-ui, sans-serif`;
  draw.textAlign = "center";
  draw.textBaseline = "middle";
  boardMarks(marked).forEach((box, index) => {
    const x = Math.min(width - radius, Math.max(radius, box.x * scale));
    const y = Math.min(height - radius, Math.max(radius, box.y * scale));
    draw.fillStyle = BADGE_COLOR;
    draw.beginPath();
    draw.arc(x, y, radius, 0, Math.PI * 2);
    draw.fill();
    draw.fillStyle = "#ffffff";
    draw.fillText(String(index + 1), x, y);
  });

  return { picture: await canvas.convertToBlob({ type: "image/png" }), width, height };
}

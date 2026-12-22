export interface PreparedImage {
  readonly mimeType: "image/png" | "image/jpeg";
  /** Base64, without the `data:` prefix. */
  readonly data: string;
  readonly width: number;
  readonly height: number;
}

const LONGEST_SIDE = 1_600;
const MAX_BYTES = 3_000_000;

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the picture."));
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(blob);
  });

/**
 * Shrinks a picture before it is saved in the project, so a phone photo does not weigh the
 * board down. Screenshots with see-through parts stay PNG; everything else becomes a JPEG.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (context === null) throw new Error("Could not read the picture.");
      const keepPng = file.type === "image/png" && width * height <= 1_400_000;
      if (!keepPng) {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(bitmap, 0, 0, width, height);
      const mimeType = keepPng ? "image/png" : "image/jpeg";
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, mimeType, 0.85),
      );
      if (blob !== null && blob.size <= MAX_BYTES) {
        return { mimeType, data: await toBase64(blob), width, height };
      }
      scale *= 0.7;
    }
    throw new Error("That picture is too large.");
  } finally {
    bitmap.close();
  }
}

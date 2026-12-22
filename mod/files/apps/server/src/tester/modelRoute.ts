import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";

/** Why a model request failed, as far as its error message says. */
export type TesterModelErrorKind = "limit" | "auth" | "slow" | "missing" | "unknown";

/**
 * A model couldn't answer. This is never a problem with the app under test, so the run pauses for
 * the user instead of recording a finding.
 */
export class TesterModelError extends Error {
  readonly kind: TesterModelErrorKind;

  constructor(message: string, kind: TesterModelErrorKind = classifyModelError(message)) {
    super(message);
    this.name = "TesterModelError";
    this.kind = kind;
  }

  /** Whether the same request could work a moment later. */
  get worthRetrying(): boolean {
    return this.kind === "slow" || this.kind === "unknown";
  }
}

export function classifyModelError(message: string): TesterModelErrorKind {
  if (
    /usage limit|rate.?limit|quota|too many requests|\b429\b|insufficient.*credit/i.test(message)
  ) {
    return "limit";
  }
  if (/api key|unauthori[sz]ed|sign(ed)? ?(in|out)|log ?in|authenticat|\b40[13]\b/i.test(message)) {
    return "auth";
  }
  if (
    /not find that model|model.*(not found|does not exist|unavailable)|no longer|is off\b|\b404\b/i.test(
      message,
    )
  ) {
    return "missing";
  }
  if (/time[d ]?out|too long|overloaded|\b(502|503|504|529)\b|reach/i.test(message)) return "slow";
  return "unknown";
}

// 5x7 digits, one string per row.
const DIGITS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}

/** Draws digits in black on white as a PNG, large enough for any vision model to read. */
export function drawDigitsPng(digits: string): Buffer {
  const scale = 16;
  const margin = 2;
  const columns = margin * 2 + digits.length * 6 - 1;
  const rows = margin * 2 + 7;
  const width = columns * scale;
  const height = rows * scale;
  const raw = Buffer.alloc((width + 1) * height, 255);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    const row = Math.floor(y / scale) - margin;
    if (row < 0 || row > 6) continue;
    for (let x = 0; x < width; x++) {
      const column = Math.floor(x / scale) - margin;
      if (column < 0) continue;
      const glyph = DIGITS[digits[Math.floor(column / 6)] ?? ""];
      if (glyph?.[row]?.[column % 6] === "1") raw[y * (width + 1) + 1 + x] = 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8-bit greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", NodeZlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A picture only a model that can see is able to answer for. */
export function createVisionQuestion() {
  const digits = Array.from({ length: 5 }, () => String(NodeCrypto.randomInt(0, 10))).join("");
  return {
    digits,
    request: {
      systemPrompt:
        'A picture is attached. Reply with ONLY one JSON object: {"digits":"<the digits in the picture, or an empty string if you can\'t see a picture>"}. Don\'t use tools and don\'t guess.',
      userPrompt: "Which digits are in the picture?",
      imageBase64: drawDigitsPng(digits).toString("base64"),
      imageMime: "image/png" as const,
    },
  };
}

export function answersVisionQuestion(reply: string, digits: string): boolean {
  return reply.replace(/[\s,]/g, "").includes(digits);
}

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanupTempShots, guessMimeType, isImageMime, toCapturedShot } from "./capture";

describe("jetray capture helpers", () => {
  it("guesses image and file MIME types accurately", () => {
    expect(guessMimeType("shot.png")).toBe("image/png");
    expect(guessMimeType("photo.JPG")).toBe("image/jpeg");
    expect(guessMimeType("clip.webp")).toBe("image/webp");
    expect(guessMimeType("spec.pdf")).toBe("application/pdf");
    expect(isImageMime("image/png")).toBe(true);
    expect(isImageMime("application/pdf")).toBe(false);
  });

  it("wraps real files into CapturedShot and cleans up only temp files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jetray-test-"));
    const tempFile = path.join(dir, "temp.png");
    const keepFile = path.join(dir, "keep.png");
    fs.writeFileSync(tempFile, Buffer.from([137, 80, 78, 71]));
    fs.writeFileSync(keepFile, Buffer.from([137, 80, 78, 71]));

    const sTemp = toCapturedShot(tempFile, true);
    const sKeep = toCapturedShot(keepFile, false);
    expect(sTemp).not.toBeNull();
    expect(sKeep).not.toBeNull();

    cleanupTempShots([sTemp!, sKeep!]);
    expect(fs.existsSync(tempFile)).toBe(false);
    expect(fs.existsSync(keepFile)).toBe(true);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

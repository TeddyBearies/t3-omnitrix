import { describe, expect, it } from "vitest";
import { computeAsarHeaderHash, OMNITRIX_FEATURE_SPECS, patchInfoPlistAsarHash } from "./index.js";

describe("repackager", () => {
  it("verifies all 12 Omnitrix modules are registered in the integrity manifest", () => {
    const ids = OMNITRIX_FEATURE_SPECS.map((f) => f.id);
    expect(ids).toEqual([
      "flyingWatch",
      "notchHud",
      "quickChat",
      "openDesignStudio",
      "promptEnhancer",
      "previewStudio",
      "inlineMediaAndReasoning",
      "projectsRail",
      "artifactsExplorer",
      "pooledUsage",
      "enhancedModelPicker",
      "omnitrixControlCenter",
    ]);
  });

  it("computes SHA-256 over the ASAR header JSON and patches Info.plist hash cleanly", () => {
    const headerJson = JSON.stringify({ files: { "index.js": { size: 10, offset: "0" } } });
    const buf = Buffer.alloc(16 + Buffer.byteLength(headerJson));
    buf.writeUInt32LE(Buffer.byteLength(headerJson), 12);
    buf.write(headerJson, 16, "utf8");
    const hash = computeAsarHeaderHash(buf);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);

    const samplePlist = `
      <key>ElectronAsarIntegrity</key>
      <dict>
        <key>Resources/app.asar</key>
        <dict>
          <key>algorithm</key>
          <string>SHA256</string>
          <key>hash</key>
          <string>0000000000000000000000000000000000000000000000000000000000000000</string>
        </dict>
      </dict>
    `;
    const patched = patchInfoPlistAsarHash(samplePlist, hash);
    expect(patched).toContain(`<string>${hash}</string>`);
  });
});

import { describe, expect, it } from "@effect/vitest";

import { makeProbe, parseWindowsReading, WINDOWS_PROBE_SCRIPT } from "./windows.ts";

// Stands in for PowerShell: one line of JSON for each line it is sent.
const helper = (body: string) =>
  makeProbe({
    command: process.execPath,
    args: [
      "-e",
      `let count = 0;
       require("node:readline").createInterface({ input: process.stdin }).on("line", () => {
         count += 1;
         ${body}
       });`,
    ],
    timeoutMs: 5_000,
  });

describe("Windows readings", () => {
  it("reads what the helper reports and assumes nothing it left out", () => {
    expect(
      parseWindowsReading(
        '{"onPower":false,"batteryPercent":41,"externalDisplay":true,"remoteSession":true,"call":true}',
      ),
    ).toMatchObject({
      onPower: false,
      batteryPercent: 41,
      externalDisplay: true,
      remoteSession: true,
      call: true,
      thermalLevel: 0,
    });
    for (const line of ["", "{}", "null", "not json"]) {
      expect(parseWindowsReading(line)).toMatchObject({
        onPower: true,
        batteryPercent: null,
        externalDisplay: false,
        remoteSession: false,
        call: false,
      });
    }
  });

  it("asks the same helper each time", async () => {
    const probe = helper(`console.log(JSON.stringify({ count }));`);
    expect(await probe.read()).toBe('{"count":1}');
    expect(await Promise.all([probe.read(), probe.read()])).toEqual(['{"count":2}', '{"count":3}']);
    probe.close();
  });

  it("starts a new helper after one dies, and gives up on one that does not answer", async () => {
    const dying = helper(`if (count === 2) process.exit(1); console.log('{"n":' + count + '}');`);
    expect(await dying.read()).toBe('{"n":1}');
    expect(await dying.read()).toBe("");
    expect(await dying.read()).toBe('{"n":1}');
    dying.close();

    const silent = makeProbe({
      command: process.execPath,
      args: ["-e", "process.stdin.resume()"],
      timeoutMs: 200,
    });
    expect(await silent.read()).toBe("");
    silent.close();

    const missing = makeProbe({ command: "omnitrix-no-such-program", args: [] });
    expect(await missing.read()).toBe("");
  });

  it("keeps the script free of double quotes, which the Windows command line would mangle", () => {
    expect(WINDOWS_PROBE_SCRIPT).not.toContain('"');
  });
});

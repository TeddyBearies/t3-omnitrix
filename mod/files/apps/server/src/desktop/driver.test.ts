import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcessSpawner } from "effect/process";

import * as ProcessRunner from "../processRunner.ts";
import { readResult } from "./CuaDriver.ts";
import * as DriverInstall from "./driverInstall.ts";
import { driverIndex, numbering, parseTree, renderChanges, renderTree } from "./elements.ts";

it.effect("reads each way the driver says no", () =>
  Effect.gen(function* () {
    const refused = (result: Record<string, unknown>) =>
      readResult(result).pipe(
        Effect.flip,
        Effect.map((error) => error.message),
      );
    expect(yield* refused({ isError: true, content: [{ type: "text", text: "stale" }] })).toBe(
      "stale",
    );
    expect(
      yield* refused({ structuredContent: { effect: "refused", reason: "off the desktop" } }),
    ).toBe("off the desktop");
    expect(yield* refused({ structuredContent: { refusal: { reason: "denied" } } })).toBe("denied");
    const named = { isError: true, structuredContent: { code: "background_unavailable" } };
    expect((yield* readResult(named).pipe(Effect.flip)).code).toBe("background_unavailable");
    expect(yield* readResult({ structuredContent: { windows: [] } })).toEqual({
      data: { windows: [] },
      text: "",
    });
  }),
);

it("keeps what an agent acts on from a window listing", () => {
  const read = [
    "window_id=10 pid=100",
    '- AXWindow "Calculator" [id=main actions=[raise]]',
    '  - [1] AXButton (Delete) [id=Delete help="Delete" actions=[press]]',
    "  - [2] AXButton [id=Five actions=[press]]",
    "  - [3] AXButton (Next) [enabled=false]",
    "element_token for row N is s1:N",
  ].join("\n");
  expect(renderTree(parseTree(read), numbering())).toBe(
    'Window "Calculator"\n  [1] Button (Delete)\n  [2] Button #Five\n  [3] Button (Next) (disabled)',
  );
  expect(renderTree(parseTree(read), numbering(), "five")).toBe(
    'Window "Calculator"\n  [2] Button #Five',
  );
});

it("reads a PC's listing: values among the details, passwords left out", () => {
  const listing = (name: string) =>
    [
      `- Window "Invoices"`,
      `  - [0] Edit "Name" [value="${name}" id=nameBox actions=[set_value]]`,
      `  - [1] Button [id=saveButton actions=[invoke]]`,
      `  - [2] Edit "Secret" [value="hunter2" password actions=[set_value]]`,
    ].join("\n");
  const numbers = numbering();
  const before = parseTree(listing("Ada"));
  expect(renderTree(before, numbers)).toBe(
    [
      `Window "Invoices"`,
      `  [1] Edit "Name" = "Ada"`,
      `  [2] Button #saveButton`,
      `  [3] Edit "Secret"`,
    ].join("\n"),
  );
  // A field keeps its number when what is typed in it changes.
  expect(renderChanges(before, parseTree(listing("Bo")), numbers)).toBe(`~ [1] Edit "Name" = "Bo"`);
});

it("numbers a row once, and reports what changed by those numbers", () => {
  const before = parseTree(
    [
      '- AXWindow "Untitled"',
      '  - [1] AXTextArea = "hi" [actions=[]]',
      "  - [2] AXButton (Send) [actions=[press]]",
      "  - [3] AXButton (Cancel) [actions=[press]]",
    ].join("\n"),
  );
  const numbers = numbering();
  renderTree(before, numbers);
  expect(renderChanges(before, before, numbers)).toBeNull();
  // A renamed window, a button that appeared above, new text, and one button gone.
  const after = parseTree(
    [
      '- AXWindow "Draft"',
      "  - [1] AXButton (Undo) [actions=[press]]",
      '  - [2] AXTextArea = "hello" [actions=[]]',
      "  - [3] AXButton (Send) [actions=[press]]",
    ].join("\n"),
  );
  expect(renderChanges(before, after, numbers)).toBe(
    '~ Window "Draft"\n+ [4] Button (Undo)\n~ [1] TextArea = "hello"\n(1 removed)',
  );
  expect(driverIndex(after, numbers, 2)).toBe(3);
  expect(driverIndex(after, numbers, 3)).toBeUndefined();
});

it("accepts only a driver as new as the pinned one", () => {
  expect(DriverInstall.isAtLeast("0.84.1", "0.84.1")).toBe(true);
  expect(DriverInstall.isAtLeast("0.100.0", "0.84.1")).toBe(true);
  expect(DriverInstall.isAtLeast("0.28.2", "0.84.1")).toBe(false);
});

it.effect("installs nothing when the download is not the published build", () => {
  const commands: Array<string> = [];
  const layerProcesses = Layer.effect(
    ProcessRunner.ProcessRunner,
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      return ProcessRunner.ProcessRunner.of({
        run: ({ command, args }) =>
          Effect.gen(function* () {
            commands.push(command);
            const target = args[args.indexOf("-o") + 1];
            if (command === "curl" && target !== undefined) {
              yield* fileSystem.writeFileString(target, "not the driver").pipe(Effect.orDie);
            }
            return {
              stdout: "",
              stderr: "",
              code: ChildProcessSpawner.ExitCode(0),
              timedOut: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            };
          }),
      });
    }),
  );
  return Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const stateDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "driver-install-" });
    const driver = yield* DriverInstall.make(stateDir);
    if (!driver.supported) return;
    const error = yield* Effect.flip(driver.install);
    expect(error.message).toContain("did not match");
    expect(commands).toEqual(["curl"]);
    // The download is cleared away, and there is nothing to run.
    expect(yield* fileSystem.readDirectory(`${stateDir}/desktop`)).toEqual([]);
  }).pipe(
    Effect.provide(
      layerProcesses.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    ),
  );
});

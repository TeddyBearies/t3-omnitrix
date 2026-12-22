import { describe, expect, it } from "vite-plus/test";

import { collectChatFiles } from "./chatFiles";

const root = "/work/app";

describe("collectChatFiles", () => {
  it("joins checkpoint files and file tool calls, without repeats", () => {
    const files = collectChatFiles(
      root,
      [{ files: [{ path: "docs/plan.md" }, { path: "shot.png" }] }],
      [
        { item: { type: "file_change", fileName: "/work/app/docs/plan.md" } },
        { item: { type: "file_change", fileName: "./notes.txt" } },
        { item: { type: "command_execution", fileName: "ignored.md" } },
      ],
    );
    expect([...files].toSorted()).toEqual(["docs/plan.md", "notes.txt", "shot.png"]);
  });

  it("skips deletions and anything outside the workspace", () => {
    const files = collectChatFiles(
      root,
      [],
      [
        { item: { type: "file_change", fileName: "/elsewhere/secret.md" } },
        { item: { type: "file_change", fileName: "../up.md" } },
        {
          item: {
            type: "file_change",
            fileName: "gone.md",
            changes: [
              { path: "gone.md", operation: "delete" },
              { path: "kept.md", operation: "add" },
            ],
          },
        },
      ],
    );
    expect([...files]).toEqual(["kept.md"]);
  });

  it("reads Windows paths", () => {
    const files = collectChatFiles(
      "C:\\work\\app",
      [],
      [{ item: { type: "file_change", fileName: "C:\\work\\app\\out\\a.md" } }],
    );
    expect([...files]).toEqual(["out/a.md"]);
  });
});

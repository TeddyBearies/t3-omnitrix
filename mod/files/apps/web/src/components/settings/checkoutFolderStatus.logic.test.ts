import { describe, expect, it } from "vite-plus/test";

import { checkoutFolderState } from "./checkoutFolderStatus.logic";

describe("checkoutFolderState", () => {
  it("waits while the lookup is running", () => {
    expect(checkoutFolderState({ status: "pending" })).toBe("checking");
  });

  it("treats a folder as ready", () => {
    expect(checkoutFolderState({ status: "done", entry: { kind: "directory" } })).toBe("ready");
  });

  it("treats a missing entry or a plain file as missing", () => {
    expect(checkoutFolderState({ status: "done", entry: null })).toBe("missing");
    expect(checkoutFolderState({ status: "done", entry: { kind: "file" } })).toBe("missing");
  });

  it("does not raise an alarm when the lookup itself failed", () => {
    expect(checkoutFolderState({ status: "failed" })).toBe("unknown");
  });
});

import { describe, expect, it } from "vite-plus/test";

import { resolveBrainstormNavUpdate } from "./BrainstormBrowserHost";

describe("resolveBrainstormNavUpdate", () => {
  it("preserves a saved custom board URL on initial Idle or about:blank events", () => {
    expect(
      resolveBrainstormNavUpdate({
        savedUrl: "https://www.magicpath.ai/projects/checkout-v2",
        fallbackUrl: "https://www.magicpath.ai",
        nav: { kind: "Idle" },
      }),
    ).toEqual({
      url: "https://www.magicpath.ai/projects/checkout-v2",
      shouldPersist: false,
    });

    expect(
      resolveBrainstormNavUpdate({
        savedUrl: "http://localhost:5173/sprites",
        fallbackUrl: "http://localhost:3000",
        nav: { kind: "Loading", url: "about:blank", title: "" },
      }),
    ).toEqual({
      url: "http://localhost:5173/sprites",
      shouldPersist: false,
    });
  });

  it("persists real http(s) navigation updates", () => {
    expect(
      resolveBrainstormNavUpdate({
        savedUrl: "https://www.magicpath.ai",
        fallbackUrl: "https://www.magicpath.ai",
        nav: {
          kind: "Success",
          url: "https://www.magicpath.ai/projects/new-flow",
          title: "New Flow",
        },
      }),
    ).toEqual({
      url: "https://www.magicpath.ai/projects/new-flow",
      shouldPersist: true,
    });
  });
});

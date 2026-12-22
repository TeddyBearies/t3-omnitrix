import "~/index.css";

import type { TesterActivity } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { AgentPointer } from "./AgentPointer";

const activity: TesterActivity = {
  kind: "clicking",
  label: "Clicking Pay",
  point: { x: 640, y: 200 },
  size: { width: 1280, height: 800 },
  at: 1,
};

describe("the agent's pointer", () => {
  // The app is 16:10, so each of these leaves empty bars on a different side of the picture.
  it.each([
    { name: "a tall panel", width: 400, height: 600, x: 200, y: 175 + 62.5 },
    { name: "a wide panel", width: 800, height: 250, x: 400, y: 62.5 },
  ])("points at the same spot of the app in $name", async ({ width, height, x, y }) => {
    await using screen = await render(
      <div data-testid="stage" style={{ position: "relative", width, height }}>
        <AgentPointer activity={activity} />
      </div>,
    );
    const stage = screen.getByTestId("stage").element().getBoundingClientRect();
    const pointer = screen.getByTestId("agent-pointer").element().getBoundingClientRect();
    expect(pointer.left - stage.left).toBeCloseTo(x, 0);
    expect(pointer.top - stage.top).toBeCloseTo(y, 0);
    await expect.element(screen.getByText("Clicking Pay")).toBeVisible();
  });
});

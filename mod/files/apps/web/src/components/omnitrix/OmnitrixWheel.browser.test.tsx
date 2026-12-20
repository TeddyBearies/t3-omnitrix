import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { OmnitrixCore } from "./OmnitrixCore";
import {
  OmnitrixLogoCore,
  OMNITRIX_ANIMATION_CSS,
  type OmnitrixAlertState,
} from "./OmnitrixGlyphs";
import { OmnitrixWheelRing } from "./OmnitrixWheelRing";
import type { OmnitrixRingFrame, OmnitrixRingPod } from "./omnitrixWheelTypes";

const noop = () => {};
const project = {
  environmentId: EnvironmentId.make("env-1"),
  workspaceRoot: "/tmp/dorak",
  title: "Dorak",
  faviconPath: null,
  projectIcon: null,
} as never;

const pods: ReadonlyArray<OmnitrixRingPod> = [
  {
    id: "a",
    label: "Next waiting",
    category: "Urgent",
    description: "Jump",
    glyphId: "next-waiting",
    kind: "leaf",
    accent: "amber",
    badge: "2",
    onEngage: noop,
  },
  {
    id: "b",
    label: "Questions",
    category: "Urgent",
    description: "AI asked you to choose",
    glyphId: "approvals",
    kind: "branch",
    accent: "violet",
    badge: "?",
    childCountHint: 3,
    onEngage: noop,
  },
  {
    id: "c",
    label: "Dorak",
    category: "Action",
    description: "Project",
    glyphId: "threads",
    kind: "leaf",
    projectRef: project,
    onEngage: noop,
  },
  {
    id: "d",
    label: "Settings",
    category: "System",
    description: "Open settings",
    glyphId: "settings",
    kind: "leaf",
    onEngage: noop,
  },
  {
    id: "e",
    label: "Stop",
    category: "Urgent",
    description: "Stop run",
    glyphId: "stop-run",
    kind: "leaf",
    accent: "rose",
    pulsingDot: true,
    onEngage: noop,
  },
];
const frame: OmnitrixRingFrame = { id: "root", title: "Omnitrix", pods };

describe("Omnitrix dial rendering", () => {
  it("renders the open wheel with every accent and project icon without throwing", async () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(args));
    await using screen = await render(
      <div
        style={{ position: "fixed", right: 200, bottom: 330, background: "#101412", padding: 8 }}
      >
        <style>{OMNITRIX_ANIMATION_CSS}</style>
        <div className="relative flex items-center justify-center">
          <OmnitrixWheelRing
            frame={frame}
            depth={0}
            pods={pods}
            activeIndex={1}
            activePod={pods[1]}
            wheelAngle={-72}
            stepDeg={72}
            spinning={false}
            swapAnim="none"
            motionStyle="fluid"
            pinned={false}
            canPinSystemWide
            statusFeedback={null}
            onWheel={noop}
            onSpinBy={noop}
            onRotateToIndex={noop}
            onEngagePod={noop}
            onPushRing={noop}
            onPopRing={noop}
            onTogglePin={noop}
            onDockToEdge={noop}
            onHideUntilRelaunch={noop}
            onOpenSettings={noop}
            onClose={noop}
            onHideWatch={noop}
          />
          <OmnitrixCore
            open
            depth={0}
            branchTitle="Omnitrix"
            activePod={pods[1]}
            logoState="selected"
            alertState="question"
            wheelAngle={-72}
            spinning={false}
            slamming={false}
            hoveredCore={false}
            badgeCount={1}
            coreToast={null}
            inlinePrompt={null}
            closedHoverHint=""
            showClosedHintOnRight={false}
            onPointerDown={noop}
            onPointerMove={noop}
            onPointerUp={noop}
            onClick={noop}
            onPopRing={noop}
            onHoverChange={noop}
            onDismissPrompt={noop}
          />
        </div>
      </div>,
      { router: "/" },
    );
    await expect.element(page.getByRole("button", { name: "Questions" })).toBeVisible();
    await page.screenshot({ path: "./.omni-shot-wheel-open.png" });
    spy.mockRestore();
    expect(errors).toEqual([]);
    void screen;
  });

  it("renders the collapsed ring in every alert state", async () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(args));
    const states: ReadonlyArray<OmnitrixAlertState> = ["idle", "running", "waiting", "question"];
    await using screen = await render(
      <div style={{ display: "flex", gap: 24, padding: 24, background: "#101412" }}>
        <style>{OMNITRIX_ANIMATION_CSS}</style>
        {states.map((state, i) => (
          <div key={state} style={{ background: "#070b09", borderRadius: 999, padding: 10 }}>
            <OmnitrixLogoCore logoState="idle" alertState={state} size={92} pipCount={i + 1} />
          </div>
        ))}
      </div>,
    );
    await page.screenshot({ path: "./.omni-shot-collapsed.png" });
    spy.mockRestore();
    expect(errors).toEqual([]);
    void screen;
  });
});

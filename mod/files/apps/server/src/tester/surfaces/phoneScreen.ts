import type { LogicalRect, LogicalSize } from "@t3tools/contracts";
import type { ScreenReading } from "../types.ts";

/** One line of agent-device's `snapshot --json`, limited to what the tester reads. */
interface PhoneNode {
  readonly type?: string;
  readonly role?: string;
  readonly label?: string;
  readonly value?: string;
  readonly identifier?: string;
  readonly contentDescription?: string;
  readonly rect?: { x: number; y: number; width: number; height: number };
  readonly enabled?: boolean;
  readonly hittable?: boolean;
  readonly password?: boolean;
  readonly heading?: boolean;
}

export interface PhoneScreen extends ScreenReading {
  /** In the units taps are sent in: points on iOS, pixels on Android. Null when unreadable. */
  readonly size: LogicalSize | null;
  readonly sensitive: boolean;
}

const MAX_CONTROLS = 45;
const MAX_TEXT = 1200;

export function parsePhoneNodes(stdout: string): ReadonlyArray<PhoneNode> | null {
  try {
    const parsed = JSON.parse(stdout) as {
      nodes?: PhoneNode[];
      data?: { nodes?: PhoneNode[] };
    };
    return parsed.data?.nodes ?? parsed.nodes ?? null;
  } catch {
    return null;
  }
}

const isSecret = (node: PhoneNode) =>
  node.password === true || /securetextfield/i.test(node.type ?? "");

const words = (node: PhoneNode) =>
  (node.label || node.contentDescription || node.value || "").trim().replace(/\s+/g, " ");

export function readPhoneScreen(nodes: ReadonlyArray<PhoneNode>): PhoneScreen {
  let width = 0;
  let height = 0;
  for (const { rect } of nodes) {
    if (!rect) continue;
    width = Math.max(width, rect.x + rect.width);
    height = Math.max(height, rect.y + rect.height);
  }

  const headings: string[] = [];
  const text: string[] = [];
  const controls: Array<ScreenReading["controls"][number]> = [];
  for (const node of nodes) {
    // Nothing from a password field is read, so it can't reach a model or a report.
    if (isSecret(node)) continue;
    const label = words(node);
    if (label && text.at(-1) !== label) text.push(label);
    if (label && node.heading) headings.push(label.slice(0, 100));
    const rect = node.rect;
    const name = label || node.identifier || "";
    if (!rect || !name || !node.hittable || node.enabled === false) continue;
    if (rect.width < 4 || rect.height < 4 || controls.length >= MAX_CONTROLS) continue;
    const box: LogicalRect = {
      left: Math.round(rect.x),
      top: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    controls.push({
      index: controls.length,
      role: node.role || node.type || "control",
      label: name.slice(0, 100),
      ...(node.value && node.value !== name ? { value: node.value.slice(0, 80) } : {}),
      ...(node.identifier ? { testId: node.identifier } : {}),
      rect: box,
    });
  }

  return {
    headings: headings.slice(0, 12),
    visibleText: text.join(" ").slice(0, MAX_TEXT),
    controls,
    size: width > 0 && height > 0 ? { width, height } : null,
    sensitive: nodes.some(isSecret),
  };
}

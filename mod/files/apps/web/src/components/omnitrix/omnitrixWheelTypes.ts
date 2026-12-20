import type { DesktopOmnitrixProjectIcon } from "@t3tools/contracts";

import type { ProjectFaviconProject } from "../ProjectFavicon";
import type { OmnitrixSlotGlyphId } from "./OmnitrixGlyphs";

export type OmnitrixStatusTone = "ok" | "warn" | "info";

export interface OmnitrixCoreToast {
  readonly kind: "ok" | "warn";
  readonly label: string;
}

export interface OmnitrixInlinePrompt {
  readonly title: string;
  readonly command: string;
  readonly placeholder: string;
  readonly submitLabel?: string;
  readonly onSubmit: (argText: string) => Promise<void>;
}

export interface OmnitrixRingPod {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly category: "Urgent" | "Action" | "Slash" | "Workspace" | "System";
  readonly description: string;
  readonly glyphId: OmnitrixSlotGlyphId;
  readonly projectRef?: ProjectFaviconProject | undefined;
  readonly projectIcon?: DesktopOmnitrixProjectIcon | null | undefined;
  /** Provider logo data URL (e.g. Claude/OpenAI/Gemini) for model pods. */
  readonly providerLogo?: string | null | undefined;
  /** Thumbnail image data URL for screenshot/image clip pods. */
  readonly thumbUrl?: string | null | undefined;
  readonly kind: "leaf" | "branch";
  readonly accent?: "emerald" | "amber" | "rose" | "violet" | undefined;
  readonly badge?: string | null | undefined;
  readonly pulsingDot?: boolean | undefined;
  readonly spinnerArc?: boolean | undefined;
  readonly childCountHint?: number | undefined;
  readonly engageCue?: string | undefined;
  readonly onEngage: () => Promise<void> | void;
  readonly getLongPressRing?: () => OmnitrixRingFrame | null;
}

export interface OmnitrixRingFrame {
  readonly id: string;
  readonly title: string;
  readonly pods: ReadonlyArray<OmnitrixRingPod>;
  readonly defaultIndex?: number;
}

export type OmnitrixDropTarget =
  | {
      readonly kind: "thread";
      readonly id: string;
      readonly environmentId: string;
      readonly threadId: string;
      readonly label: string;
      readonly subtitle: string;
      readonly projectRef?: ProjectFaviconProject | undefined;
      readonly projectIcon?: DesktopOmnitrixProjectIcon | null | undefined;
      readonly isWaiting?: boolean;
      readonly isCurrent?: boolean;
    }
  | {
      readonly kind: "new-thread";
      readonly id: "drop:new-thread";
      readonly label: string;
      readonly subtitle: string;
      readonly environmentId?: string;
      readonly projectId?: string;
    }
  | {
      readonly kind: "clips";
      readonly id: "drop:clips";
      readonly label: string;
      readonly subtitle: string;
    };

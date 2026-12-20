import type { DesktopOmnitrixClip } from "@t3tools/contracts";
import { create } from "zustand";

/** Latest clipboard history from the desktop app, for the in-app floating watch. Never persisted. */
export const useOmnitrixClipStore = create<{
  readonly clips: ReadonlyArray<DesktopOmnitrixClip>;
}>(() => ({ clips: [] }));

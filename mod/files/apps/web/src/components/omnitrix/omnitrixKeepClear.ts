import { create } from "zustand";

import { observeResize } from "~/lib/observeResize";
import type { WatchKeepClear } from "./omnitrixWatchGeometry";

/** Bars whose buttons the in-app watch must not cover, by the element that reported them. */
const useKeepClearStore = create<{ readonly bars: ReadonlyMap<Element, WatchKeepClear> }>()(() => ({
  bars: new Map(),
}));

export function useWatchKeepClear(): ReadonlyArray<WatchKeepClear> {
  return [...useKeepClearStore((store) => store.bars).values()];
}

/** A ref for a bar of buttons the closed watch should sit above instead of on top of. */
export function keepClearOfWatch(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return undefined;
  const measure = () => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    useKeepClearStore.setState(({ bars }) => ({
      bars: new Map(bars).set(element, { left, right, top, bottom }),
    }));
  };
  const stopObserving = observeResize([element, document.documentElement], measure);
  return () => {
    stopObserving();
    useKeepClearStore.setState(({ bars }) => {
      const next = new Map(bars);
      next.delete(element);
      return { bars: next };
    });
  };
}

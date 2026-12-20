import type { ToolboxTab } from "./OpenDesignToolboxDialog";

export type OpenDesignStudioSurface =
  | { readonly kind: "hub"; readonly tab: ToolboxTab }
  | { readonly kind: "design-systems"; readonly mode: "browse" | "create" };

type StudioSurfaceListener = (surface: OpenDesignStudioSurface) => void;

const listeners = new Set<StudioSurfaceListener>();

export function requestOpenDesignStudioSurface(surface: OpenDesignStudioSurface): void {
  for (const listener of listeners) {
    listener(surface);
  }
}

export function subscribeOpenDesignStudioSurface(listener: StudioSurfaceListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

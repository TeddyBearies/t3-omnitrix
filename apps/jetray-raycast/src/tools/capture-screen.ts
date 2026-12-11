import { captureMacScreen } from "../lib/capture";

type Input = {
  /** Capture mode: region, window, or fullscreen. Defaults to region. */
  mode?: "region" | "window" | "fullscreen";
};

export default async function captureScreenTool(input: Input) {
  const shot = captureMacScreen(input.mode ?? "region");
  if (!shot) {
    return { captured: false, path: null };
  }
  return {
    captured: true,
    path: shot.path,
    name: shot.name,
    sizeBytes: shot.sizeBytes,
  };
}

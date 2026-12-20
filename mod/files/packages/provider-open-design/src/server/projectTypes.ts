import { TrimmedNonEmptyString, type ProviderOptionChoice } from "@t3tools/contracts";

interface OpenDesignProjectType {
  readonly label: string;
  readonly metadata: {
    readonly kind: string;
    readonly intent?: string;
    readonly fidelity?: string;
    readonly videoModel?: string;
  };
  readonly automaticStrategyTaskProfile?: string;
}

const highFidelity = { kind: "prototype", fidelity: "high-fidelity" } as const;
const motion = { kind: "video", videoModel: "hyperframes-html" } as const;

const openDesignProjectTypes: Readonly<Record<string, OpenDesignProjectType>> = {
  prototype: {
    label: "Prototype",
    metadata: { kind: "prototype" },
    automaticStrategyTaskProfile: "prototype",
  },
  "motion-design": {
    label: "Motion design",
    metadata: { ...motion, intent: "motion-design" },
    automaticStrategyTaskProfile: "motion-design",
  },
  deck: {
    label: "Slide deck",
    metadata: { kind: "deck" },
    automaticStrategyTaskProfile: "ppt",
  },
  image: { label: "Image", metadata: { kind: "image" } },
  document: { label: "Document", metadata: { kind: "other", intent: "document" } },
  hyperframes: {
    label: "HyperFrames",
    metadata: { ...motion, intent: "hyperframes" },
    automaticStrategyTaskProfile: "hyperframes",
  },
  "web-clone": {
    label: "Website clone",
    metadata: { ...highFidelity, intent: "web-clone" },
  },
  video: { label: "Video", metadata: { kind: "video" } },
  audio: { label: "Audio", metadata: { kind: "audio" } },
  "live-artifact": {
    label: "Live artifact",
    metadata: { ...highFidelity, intent: "live-artifact" },
  },
  webgl: {
    label: "WebGL",
    metadata: { ...highFidelity, intent: "webgl-experience" },
  },
};

export function findOpenDesignProjectType(
  id: string | undefined,
): OpenDesignProjectType | undefined {
  return id && Object.hasOwn(openDesignProjectTypes, id) ? openDesignProjectTypes[id] : undefined;
}

export const openDesignProjectTypeChoices: ReadonlyArray<ProviderOptionChoice> = [
  {
    id: TrimmedNonEmptyString.make("auto"),
    label: TrimmedNonEmptyString.make("Automatic"),
    isDefault: true,
  },
  ...Object.entries(openDesignProjectTypes).map(([id, { label }]) => ({
    id: TrimmedNonEmptyString.make(id),
    label: TrimmedNonEmptyString.make(label),
  })),
];

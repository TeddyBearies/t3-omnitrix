/* oxlint-disable t3code/no-untranslated-copy -- names of products and address examples, which stay as they are */
export type BrainstormBoardKind = "magicpath" | "local" | "web";

export const DEFAULT_BRAINSTORM_URL = "https://www.magicpath.ai";
export const DEFAULT_MAGICPATH_BOARD_ID = "magicpath-default";

export const BRAINSTORM_DEDICATED_PROFILE_ID = "brainstorm:magicpath";
export const BRAINSTORM_LOCAL_PROFILE_ID = "brainstorm:local";
export const BRAINSTORM_WEB_PROFILE_ID = "brainstorm:web";

export const ALL_BRAINSTORM_DEDICATED_PROFILE_IDS: ReadonlyArray<string> = [
  BRAINSTORM_DEDICATED_PROFILE_ID,
  BRAINSTORM_LOCAL_PROFILE_ID,
  BRAINSTORM_WEB_PROFILE_ID,
];

export interface BrainstormBoardProviderMeta {
  readonly id: BrainstormBoardKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly defaultUrl: string;
  readonly partitionProfileId: string;
  readonly supportsMcp: boolean;
  readonly placeholder: string;
}

export const BRAINSTORM_BOARD_PROVIDERS: Readonly<
  Record<BrainstormBoardKind, BrainstormBoardProviderMeta>
> = {
  magicpath: {
    id: "magicpath",
    label: "MagicPath",
    shortLabel: "MagicPath",
    defaultUrl: DEFAULT_BRAINSTORM_URL,
    partitionProfileId: BRAINSTORM_DEDICATED_PROFILE_ID,
    supportsMcp: true,
    placeholder: "https://www.magicpath.ai/...",
  },
  local: {
    id: "local",
    label: "Local Canvas",
    shortLabel: "Local",
    defaultUrl: "http://localhost:3000",
    partitionProfileId: BRAINSTORM_LOCAL_PROFILE_ID,
    supportsMcp: false,
    placeholder: "http://localhost:5173 (or type a port like 5173)",
  },
  web: {
    id: "web",
    label: "Web Board",
    shortLabel: "Web",
    defaultUrl: "https://excalidraw.com",
    partitionProfileId: BRAINSTORM_WEB_PROFILE_ID,
    supportsMcp: false,
    placeholder: "https://excalidraw.com or https://www.figma.com/board/...",
  },
};

export interface BrainstormBoardPreset {
  readonly id: string;
  readonly kind: BrainstormBoardKind;
  readonly title: string;
  readonly url: string;
}

/**
 * What "add a board" offers. MagicPath is the one board the AI can read and draw on; any other
 * page can still be opened from a board's address bar.
 */
export const BRAINSTORM_BOARD_PRESETS: ReadonlyArray<BrainstormBoardPreset> = [
  {
    id: "magicpath",
    kind: "magicpath",
    title: "MagicPath",
    url: DEFAULT_BRAINSTORM_URL,
  },
];

/** Whether an address is on MagicPath, so the AI can work with what it shows. */
export function isMagicPathUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return hostname === "magicpath.ai" || hostname.endsWith(".magicpath.ai");
}

/** Whether a board holds a design: a MagicPath board that has left the front page. */
export function hasDesign(board: { readonly kind: string; readonly url: string }): boolean {
  return (
    board.kind === "magicpath" && isMagicPathUrl(board.url) && new URL(board.url).pathname !== "/"
  );
}

export interface BrainstormBoardTab {
  readonly id: string;
  readonly kind: BrainstormBoardKind;
  readonly title: string;
  readonly url: string;
}

export interface BrainstormProjectBoardsState {
  readonly boards: ReadonlyArray<BrainstormBoardTab>;
  readonly activeBoardId: string;
  /** Chats only: whether the chat's agent is told about this canvas. */
  readonly attached?: boolean;
  /** Chats only: the chat's title when saved. */
  readonly title?: string;
}

/**
 * Normalizes a user-entered board URL according to board kind.
 * Blocks all non-http(s) schemes (javascript:, file:, data:, etc.).
 * For local boards, bare port numbers ("5173") and "localhost:5173" resolve to http://.
 */
export function normalizeBrainstormUrlForKind(
  raw: string,
  kind: BrainstormBoardKind = "magicpath",
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return BRAINSTORM_BOARD_PROVIDERS[kind].defaultUrl;

  let candidate: string;
  if (/^\d{2,5}(?:\/.*)?$/.test(trimmed)) {
    candidate = `http://localhost:${trimmed}`;
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    candidate = trimmed;
  } else if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    candidate = `http://${trimmed}`;
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    // Non-http(s) scheme without // (e.g. javascript:, data:, mailto:) — let URL parser reject below.
    candidate = trimmed;
  } else {
    candidate = `${kind === "local" ? "http" : "https"}://${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createDefaultProjectBoards(legacyUrl?: string): BrainstormProjectBoardsState {
  const normalized =
    (legacyUrl ? normalizeBrainstormUrlForKind(legacyUrl, "magicpath") : null) ??
    DEFAULT_BRAINSTORM_URL;
  return {
    boards: [
      {
        id: DEFAULT_MAGICPATH_BOARD_ID,
        kind: "magicpath",
        title: "MagicPath",
        url: normalized,
      },
    ],
    activeBoardId: DEFAULT_MAGICPATH_BOARD_ID,
  };
}

export function resolveProjectBoards(
  boardsByProjectKey: Readonly<Record<string, BrainstormProjectBoardsState>>,
  urlByProjectKey: Readonly<Record<string, string>>,
  projectKey: string,
): BrainstormProjectBoardsState {
  const existing = boardsByProjectKey[projectKey];
  if (existing && existing.boards.length > 0) {
    const hasActive = existing.boards.some((board) => board.id === existing.activeBoardId);
    if (hasActive) return existing;
    return {
      boards: existing.boards,
      activeBoardId: existing.boards[0]!.id,
    };
  }
  return createDefaultProjectBoards(urlByProjectKey[projectKey]);
}

export function resolveActiveBoard(
  projectBoards: BrainstormProjectBoardsState,
): BrainstormBoardTab {
  return (
    projectBoards.boards.find((board) => board.id === projectBoards.activeBoardId) ??
    projectBoards.boards[0] ?? {
      id: DEFAULT_MAGICPATH_BOARD_ID,
      kind: "magicpath",
      title: "MagicPath",
      url: DEFAULT_BRAINSTORM_URL,
    }
  );
}

export function deriveBoardTitleFromUrl(url: string, kind: BrainstormBoardKind): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "");
    if (kind === "local") {
      return parsed.port ? `localhost:${parsed.port}` : host || "Local Canvas";
    }
    if (host.includes("magicpath")) return "MagicPath";
    if (host.includes("excalidraw")) return "Excalidraw";
    if (host.includes("figma")) return "FigJam";
    if (host.includes("tldraw")) return "tldraw";
    return host || BRAINSTORM_BOARD_PROVIDERS[kind].label;
  } catch {
    return BRAINSTORM_BOARD_PROVIDERS[kind].label;
  }
}

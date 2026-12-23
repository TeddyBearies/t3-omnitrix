import type { BrainstormColor, BrainstormItem } from "@t3tools/contracts";
import {
  Handle,
  NodeResizer,
  Position,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import { T, useGT } from "gt-react";
import {
  ExternalLinkIcon,
  FileIcon,
  GlobeIcon,
  ImageOffIcon,
  LayoutDashboardIcon,
  StarIcon,
  ZapIcon,
} from "lucide-react";
import { createContext, use, useRef } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";

export type BoardNodeData = { readonly item: BrainstormItem };
export type BoardNode = Node<BoardNodeData>;

export interface BoardActions {
  readonly environmentId: Parameters<typeof useAssetUrlState>[0];
  /** The project folder, which picture files are relative to. */
  readonly cwd: string | null;
  readonly editingId: string | null;
  readonly startEdit: (id: string) => void;
  readonly stopEdit: () => void;
  readonly commitText: (id: string, text: string) => void;
  /** Keeps what was typed and starts a connected note beside it. */
  readonly branch: (id: string, text: string) => void;
  readonly toggleStar: (id: string) => void;
  readonly expand: (id: string) => void;
  readonly openDesign: (item: BrainstormItem) => void;
  readonly openUrl: (url: string) => void;
  readonly resizeEnd: (
    id: string,
    rect: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
  ) => void;
}

export const BoardActionsContext = createContext<BoardActions | null>(null);

function useActions(): BoardActions {
  const actions = use(BoardActionsContext);
  if (actions === null) throw new Error("Board nodes need BoardActionsContext.");
  return actions;
}

export const COLORS: ReadonlyArray<BrainstormColor> = [
  "yellow",
  "pink",
  "blue",
  "green",
  "purple",
  "gray",
];

const CARD: Record<BrainstormColor, string> = {
  yellow: "border-board-yellow/60 bg-board-yellow/25 text-foreground",
  pink: "border-board-pink/60 bg-board-pink/25 text-foreground",
  blue: "border-board-blue/60 bg-board-blue/25 text-foreground",
  green: "border-board-green/60 bg-board-green/25 text-foreground",
  purple: "border-board-purple/60 bg-board-purple/25 text-foreground",
  gray: "border-border bg-card text-foreground",
};

export const SWATCH: Record<BrainstormColor, string> = {
  yellow: "bg-board-yellow",
  pink: "bg-board-pink",
  blue: "bg-board-blue",
  green: "bg-board-green",
  purple: "bg-board-purple",
  gray: "bg-muted-foreground/50",
};

const INK: Record<BrainstormColor, string> = {
  yellow: "text-board-yellow",
  pink: "text-board-pink",
  blue: "text-board-blue",
  green: "text-board-green",
  purple: "text-board-purple",
  gray: "text-foreground",
};

const GROUP_TINT: Record<BrainstormColor, string> = {
  yellow: "border-board-yellow/50 bg-board-yellow/5",
  pink: "border-board-pink/50 bg-board-pink/5",
  blue: "border-board-blue/50 bg-board-blue/5",
  green: "border-board-green/50 bg-board-green/5",
  purple: "border-board-purple/50 bg-board-purple/5",
  gray: "border-border bg-muted/20",
};

/** Dots on every side: drag one onto another thing to connect them. */
function Handles() {
  return (
    <>
      {(
        [
          ["top", Position.Top],
          ["right", Position.Right],
          ["bottom", Position.Bottom],
          ["left", Position.Left],
        ] as const
      ).map(([id, position]) => (
        <Handle
          key={id}
          id={id}
          type="source"
          position={position}
          className="size-2.5! border-warning! bg-background! opacity-0 transition-opacity group-hover:opacity-100 group-data-[selected=true]:opacity-100"
        />
      ))}
    </>
  );
}

function Resizer({
  item,
  selected,
  min = 80,
}: {
  item: BrainstormItem;
  selected: boolean;
  min?: number;
}) {
  const actions = useActions();
  return (
    <NodeResizer
      isVisible={selected}
      minWidth={min}
      minHeight={min / 2}
      color="var(--color-warning)"
      handleClassName="size-2! rounded-sm!"
      lineClassName="border-warning/60!"
      onResizeEnd={(_event, rect) => actions.resizeEnd(item.id, rect)}
    />
  );
}

/** Words you can change in place. Leaving the box keeps them; Escape throws the change away. */
function EditableText({
  item,
  className,
  placeholder,
}: {
  readonly item: BrainstormItem;
  readonly className?: string;
  readonly placeholder: string;
}) {
  const actions = useActions();
  const cancelled = useRef(false);
  const branched = useRef(false);
  if (actions.editingId !== item.id) {
    return (
      <p className={cn("whitespace-pre-wrap break-words", className)}>
        {item.text || <span className="opacity-50">{placeholder}</span>}
      </p>
    );
  }
  return (
    <textarea
      // Typing, selecting and scrolling inside must not drag or zoom the board.
      className={cn(
        "nodrag nowheel nopan size-full resize-none bg-transparent outline-none placeholder:opacity-50",
        className,
      )}
      defaultValue={item.text}
      placeholder={placeholder}
      ref={(node) => {
        if (node === null || document.activeElement === node) return;
        node.focus();
        node.setSelectionRange(node.value.length, node.value.length);
      }}
      onBlur={(event) => {
        // Tab has already kept the words and moved on to the next note.
        if (branched.current) {
          branched.current = false;
          return;
        }
        if (cancelled.current) {
          cancelled.current = false;
          actions.stopEdit();
          return;
        }
        actions.commitText(item.id, event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          cancelled.current = true;
          event.currentTarget.blur();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.currentTarget.blur();
        } else if (event.key === "Tab" && !event.shiftKey && item.type === "note") {
          event.preventDefault();
          if (event.currentTarget.value.trim() === "") return;
          branched.current = true;
          actions.branch(item.id, event.currentTarget.value);
        }
      }}
    />
  );
}

function NoteNode({ data, selected }: NodeProps<BoardNode>) {
  const gt = useGT();
  const { item } = data;
  const actions = useActions();
  const color = item.color ?? "yellow";
  return (
    <div
      data-selected={selected}
      onDoubleClick={() => actions.startEdit(item.id)}
      className={cn(
        "group relative flex size-full flex-col rounded-lg border p-2.5 shadow-sm animate-brainstorm-open",
        CARD[color],
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Resizer item={item} selected={selected} min={96} />
      <Handles />
      <div className="nowheel min-h-0 flex-1 overflow-y-auto">
        <EditableText
          item={item}
          placeholder={gt("Type something")}
          className="text-sm leading-snug"
        />
      </div>
      <div className="flex h-5 shrink-0 items-center justify-between pt-1">
        {item.fromAi ? (
          <span className="rounded-full bg-warning/20 px-1.5 text-3xs font-medium text-foreground">
            AI
          </span>
        ) : (
          <span />
        )}
        <span className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label={gt("Ask the AI to build on this")}
            onClick={() => actions.expand(item.id)}
            className="nodrag rounded p-0.5 opacity-0 transition-opacity hover:bg-black/10 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-white/10"
          >
            <ZapIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={item.starred ? gt("Unstar") : gt("Star")}
            aria-pressed={item.starred === true}
            onClick={() => actions.toggleStar(item.id)}
            className={cn(
              "nodrag rounded p-0.5 hover:bg-black/10 focus-visible:opacity-100 dark:hover:bg-white/10",
              item.starred ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            <StarIcon className={cn("size-3.5", item.starred && "fill-current")} />
          </button>
        </span>
      </div>
    </div>
  );
}

function TextNode({ data, selected }: NodeProps<BoardNode>) {
  const gt = useGT();
  const { item } = data;
  const actions = useActions();
  return (
    <div
      data-selected={selected}
      onDoubleClick={() => actions.startEdit(item.id)}
      className={cn(
        "group relative size-full rounded-md px-1",
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Resizer item={item} selected={selected} min={60} />
      <Handles />
      <EditableText
        item={item}
        placeholder={gt("Heading")}
        className={cn("text-xl leading-tight font-semibold", item.color ? INK[item.color] : "")}
      />
    </div>
  );
}

function GroupNode({ data, selected }: NodeProps<BoardNode>) {
  const gt = useGT();
  const { item } = data;
  const actions = useActions();
  const color = item.color ?? "gray";
  return (
    <div
      data-selected={selected}
      className={cn(
        "group pointer-events-none relative size-full rounded-2xl border-2 border-dashed",
        GROUP_TINT[color],
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Resizer item={item} selected={selected} min={140} />
      <Handles />
      {/* Only the title bar picks the group up, so the space inside stays free for selecting. */}
      <div
        className="group-drag pointer-events-auto flex h-9 cursor-grab items-center px-3"
        onDoubleClick={() => actions.startEdit(item.id)}
      >
        <EditableText
          item={item}
          placeholder={gt("Name this group")}
          className="w-full truncate text-sm font-semibold"
        />
      </div>
    </div>
  );
}

function ImageNode({ data, selected }: NodeProps<BoardNode>) {
  const gt = useGT();
  const { item } = data;
  const actions = useActions();
  const asset = useAssetUrlState(
    actions.cwd !== null && item.path ? actions.environmentId : null,
    actions.cwd !== null && item.path
      ? { _tag: "draft-workspace-file", cwd: actions.cwd, path: item.path }
      : null,
  );
  return (
    <div
      data-selected={selected}
      className={cn(
        "group relative flex size-full items-center justify-center overflow-hidden rounded-lg border border-border bg-card shadow-sm",
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Resizer item={item} selected={selected} min={60} />
      <Handles />
      {asset._tag === "Success" ? (
        <img
          src={asset.url}
          alt={item.text || gt("A picture on the board")}
          draggable={false}
          className="size-full object-contain"
        />
      ) : (
        <ImageOffIcon aria-hidden className="size-6 text-muted-foreground" />
      )}
    </div>
  );
}

const hostOf = (url: string | undefined) => {
  if (url === undefined || !URL.canParse(url)) return "";
  return new URL(url).hostname.replace(/^www\./, "");
};

function LinkNode({ data, selected }: NodeProps<BoardNode>) {
  const gt = useGT();
  const { item } = data;
  const actions = useActions();
  return (
    <button
      type="button"
      data-selected={selected}
      onDoubleClick={() => item.url && actions.openUrl(item.url)}
      className={cn(
        "group relative flex size-full items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 text-left shadow-sm",
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Handles />
      <GlobeIcon aria-hidden className="size-5 shrink-0 text-board-blue" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{item.text || hostOf(item.url)}</span>
        <span className="block truncate text-2xs text-muted-foreground">{hostOf(item.url)}</span>
      </span>
      <span
        role="link"
        tabIndex={0}
        aria-label={gt("Open the link")}
        onClick={(event) => {
          event.stopPropagation();
          if (item.url) actions.openUrl(item.url);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && item.url) actions.openUrl(item.url);
        }}
        className="nodrag rounded p-1 text-muted-foreground opacity-0 hover:bg-accent group-hover:opacity-100"
      >
        <ExternalLinkIcon className="size-3.5" />
      </span>
    </button>
  );
}

function FileNode({ data, selected }: NodeProps<BoardNode>) {
  const { item } = data;
  return (
    <div
      data-selected={selected}
      className={cn(
        "group relative flex size-full items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 shadow-sm",
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Handles />
      <FileIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {item.text || item.path?.split("/").at(-1)}
        </span>
        <span className="block truncate text-2xs text-muted-foreground">{item.path}</span>
      </span>
    </div>
  );
}

function DesignNode({ data, selected }: NodeProps<BoardNode>) {
  const { item } = data;
  const actions = useActions();
  return (
    <button
      type="button"
      data-selected={selected}
      onDoubleClick={() => actions.openDesign(item)}
      className={cn(
        "group relative flex size-full flex-col justify-between rounded-lg border border-warning/40 bg-warning/5 p-3 text-left shadow-sm",
        selected && "ring-2 ring-warning/70",
      )}
    >
      <Handles />
      <LayoutDashboardIcon aria-hidden className="size-6 text-warning" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{item.text}</span>
        <span className="block truncate text-2xs text-muted-foreground">{hostOf(item.url)}</span>
      </span>
      <span
        role="button"
        tabIndex={0}
        onClick={(event) => {
          event.stopPropagation();
          actions.openDesign(item);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") actions.openDesign(item);
        }}
        className="nodrag absolute top-2 right-2 inline-flex items-center gap-1 rounded-md border border-warning/40 bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning-foreground hover:bg-warning/30"
      >
        <T>Open design</T>
      </span>
    </button>
  );
}

function DrawNode({ data, selected }: NodeProps<BoardNode>) {
  const { item } = data;
  const points = item.points ?? [];
  const path: string[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    path.push(`${i === 0 ? "M" : "L"}${points[i]} ${points[i + 1]}`);
  }
  return (
    <div
      data-selected={selected}
      className={cn(
        "group relative size-full",
        selected && "outline-2 outline-dashed outline-warning/60",
      )}
    >
      <Handles />
      <svg
        viewBox={`0 0 ${item.w} ${item.h}`}
        className={cn("size-full overflow-visible", INK[item.color ?? "gray"])}
        aria-hidden
      >
        <path
          d={path.join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export const NODE_TYPES = {
  note: NoteNode,
  text: TextNode,
  group: GroupNode,
  image: ImageNode,
  link: LinkNode,
  file: FileNode,
  design: DesignNode,
  draw: DrawNode,
} satisfies NodeTypes;

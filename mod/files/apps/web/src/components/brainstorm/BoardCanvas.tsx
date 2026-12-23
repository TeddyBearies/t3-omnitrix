import "@xyflow/react/dist/style.css";

import type {
  BrainstormColor,
  BrainstormDoc,
  BrainstormItem,
  BrainstormOp,
} from "@t3tools/contracts";
import {
  DEFAULT_SIZE,
  GROUP_HEADER,
  inverseBoardOps,
  itemsInGroup,
} from "@t3tools/shared/brainstormBoard";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  EdgeLabelRenderer,
  getBezierPath,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useInternalNode,
  useReactFlow,
  useStore,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type NodeChange,
  type OnConnectEnd,
} from "@xyflow/react";
import { useGT } from "gt-react";
import {
  CopyIcon,
  FrameIcon,
  HandIcon,
  ImageIcon,
  LinkIcon,
  MinusIcon,
  MousePointer2Icon,
  PencilIcon,
  PlusIcon,
  ScanIcon,
  SendIcon,
  StarIcon,
  StickyNoteIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  Redo2Icon,
  FolderOpenIcon,
} from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn, randomUUID } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";

import {
  BoardActionsContext,
  COLORS,
  NODE_TYPES,
  SWATCH,
  type BoardActions,
  type BoardNode,
} from "./BoardNodes";
import { SendToMenu, type SendTarget } from "./SendToMenu";

export type BoardTool = "select" | "hand" | "note" | "text" | "group" | "pen";

export interface BoardCanvasHandle {
  readonly addNote: () => void;
  readonly pickImage: () => void;
  readonly groupSelection: () => void;
  readonly fit: () => void;
  readonly selectAll: () => void;
  /** Puts something on the board where you are looking. */
  readonly addItem: (type: BrainstormItem["type"], extra?: Partial<BrainstormItem>) => void;
  readonly addPicture: (file: Blob) => void;
  readonly focus: () => void;
}

export interface BoardCanvasProps {
  readonly environmentId: BoardActions["environmentId"];
  readonly cwd: string | null;
  readonly doc: BrainstormDoc;
  /** Sends changes to be saved. The canvas keeps its own undo history of them. */
  readonly onEdit: (ops: BrainstormOp[]) => void;
  readonly onSelection: (ids: ReadonlyArray<string>) => void;
  readonly onExpand: (item: BrainstormItem) => void;
  readonly onOpenDesign: (item: BrainstormItem) => void;
  /** Turns a picture into an item and resolves with where it was saved. */
  readonly onPicture: (
    file: Blob,
  ) => Promise<{ readonly path: string; readonly width: number; readonly height: number } | null>;
  readonly onFromProject: () => void;
  readonly handleRef: Ref<BoardCanvasHandle>;
  /** Other boards the chosen items can go to. The first is where dragging can drop them. */
  readonly targets?: ReadonlyArray<SendTarget>;
  readonly onSend?: (ids: ReadonlyArray<string>, target: SendTarget, keep: boolean) => void;
}

/** Which drop zone the pointer is over while dragging, if any. */
function zoneAt(event: unknown): "copy" | "move" | null {
  const source = event as Partial<MouseEvent> & Partial<TouchEvent>;
  const point = typeof source.clientX === "number" ? source : source.changedTouches?.[0];
  if (point?.clientX === undefined || point.clientY === undefined) return null;
  const zone = document
    .elementsFromPoint(point.clientX, point.clientY)
    .find((element) => element.hasAttribute("data-send-zone"));
  return (zone?.getAttribute("data-send-zone") as "copy" | "move" | undefined) ?? null;
}

const newId = (kind: string) => `${kind}-${randomUUID()}`;
const NUDGE = 24;
const HISTORY = 100;
const PEN_STEP = 3;
const MAX_PEN_POINTS = 3_000;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const urlFrom = (raw: string) => {
  const text = raw.trim();
  if (text === "" || /\s/.test(text)) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(candidate)) return null;
  const { protocol, hostname } = new URL(candidate);
  if (protocol !== "http:" && protocol !== "https:") return null;
  return hostname.includes(".") || hostname === "localhost" ? candidate : null;
};

/** A connection that follows its two ends around, from whichever sides face each other. */
function FloatingEdge({ id, source, target, label, selected, markerEnd }: EdgeProps) {
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  if (!from || !to) return null;
  const box = (node: typeof from) => {
    const width = node.width ?? node.measured.width ?? 0;
    const height = node.height ?? node.measured.height ?? 0;
    return {
      x: node.internals.positionAbsolute.x,
      y: node.internals.positionAbsolute.y,
      width,
      height,
    };
  };
  const a = box(from);
  const b = box(to);
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  const horizontal = Math.abs(dx) * a.height > Math.abs(dy) * a.width;
  const [sourcePosition, targetPosition] = horizontal
    ? dx > 0
      ? [Position.Right, Position.Left]
      : [Position.Left, Position.Right]
    : dy > 0
      ? [Position.Bottom, Position.Top]
      : [Position.Top, Position.Bottom];
  const edge = (rect: typeof a, position: Position) => ({
    x:
      position === Position.Right
        ? rect.x + rect.width
        : position === Position.Left
          ? rect.x
          : rect.x + rect.width / 2,
    y:
      position === Position.Bottom
        ? rect.y + rect.height
        : position === Position.Top
          ? rect.y
          : rect.y + rect.height / 2,
  });
  const start = edge(a, sourcePosition);
  const end = edge(b, targetPosition);
  const [path, labelX, labelY] = getBezierPath({
    sourceX: start.x,
    sourceY: start.y,
    sourcePosition,
    targetX: end.x,
    targetY: end.y,
    targetPosition,
  });
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        {...(markerEnd === undefined ? {} : { markerEnd })}
        interactionWidth={20}
        style={{
          stroke: selected ? "var(--color-warning)" : "var(--color-muted-foreground)",
          strokeWidth: selected ? 2.5 : 1.75,
        }}
      />
      {typeof label === "string" && label !== "" ? (
        <EdgeLabelRenderer>
          <span
            className="nodrag nopan pointer-events-none absolute rounded bg-background px-1.5 py-0.5 text-2xs text-muted-foreground"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {label}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const EDGE_TYPES = { floating: FloatingEdge };

function ToolButton({
  active,
  label,
  shortcut,
  onClick,
  children,
}: {
  readonly active?: boolean;
  readonly label: string;
  readonly shortcut?: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant={active ? "secondary" : "ghost"}
            aria-label={label}
            aria-pressed={active}
            onClick={onClick}
          />
        }
      >
        <span className={cn(active && "text-warning")}>{children}</span>
      </TooltipTrigger>
      <TooltipPopup side="right">
        {label}
        {shortcut ? <span className="ml-2 opacity-60">{shortcut}</span> : null}
      </TooltipPopup>
    </Tooltip>
  );
}

function CanvasInner(props: BoardCanvasProps) {
  const { doc, onEdit, onSelection, handleRef, targets = [], onSend } = props;
  const dropTarget = onSend === undefined ? undefined : targets[0];
  const [dragging, setDragging] = useState(false);
  const [overZone, setOverZone] = useState<"copy" | "move" | null>(null);
  const gt = useGT();
  const flow = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  const wrapper = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [tool, setTool] = useState<BoardTool>("select");
  const [penColor, setPenColor] = useState<BrainstormColor>("gray");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(new Set());
  const [live, setLive] = useState<
    Readonly<Record<string, { x?: number; y?: number; w?: number; h?: number }>>
  >({});
  // React Flow forgets where a card's dots are unless its measured size is handed back to it,
  // and connectors are not drawn without them.
  const [measured, setMeasured] = useState<
    Readonly<Record<string, { width: number; height: number }>>
  >({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [stroke, setStroke] = useState<ReadonlyArray<readonly [number, number]> | null>(null);
  const [strokeOrigin, setStrokeOrigin] = useState({ left: 0, top: 0 });
  const history = useRef<{ undo: BrainstormOp[]; redo: BrainstormOp[] }[]>([]);
  const future = useRef<{ undo: BrainstormOp[]; redo: BrainstormOp[] }[]>([]);
  const clipboard = useRef<{
    items: BrainstormItem[];
    links: BrainstormDoc["links"];
    pastes: number;
  } | null>(null);
  const dragged = useRef<{
    start: ReadonlyMap<string, { x: number; y: number }>;
    origin: ReadonlyMap<string, { x: number; y: number }>;
  } | null>(null);

  const itemById = new Map(doc.items.map((item) => [item.id, item]));

  /** Saves a change the user made, and remembers how to take it back. */
  const commit = (ops: BrainstormOp[]) => {
    if (ops.length === 0) return;
    history.current = [...history.current, { undo: inverseBoardOps(doc, ops), redo: ops }].slice(
      -HISTORY,
    );
    future.current = [];
    onEdit(ops);
  };

  const undo = () => {
    const step = history.current.at(-1);
    if (step === undefined) return;
    history.current = history.current.slice(0, -1);
    future.current = [...future.current, step];
    onEdit(step.undo);
  };
  const redo = () => {
    const step = future.current.at(-1);
    if (step === undefined) return;
    future.current = future.current.slice(0, -1);
    history.current = [...history.current, step];
    onEdit(step.redo);
  };

  const select = (ids: ReadonlyArray<string>) => {
    setSelected(new Set(ids));
    onSelection(ids);
  };

  const viewportCenter = () => {
    const rect = wrapper.current?.getBoundingClientRect();
    const center = flow.screenToFlowPosition({
      x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2,
      y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2,
    });
    // Step aside so things added one after another don't stack on top of each other.
    const taken = (at: { x: number; y: number }) =>
      doc.items.some(
        (item) =>
          item.type !== "group" &&
          Math.abs(item.x + item.w / 2 - at.x) < 24 &&
          Math.abs(item.y + item.h / 2 - at.y) < 24,
      );
    let spot = center;
    for (let step = 0; step < 24 && taken(spot); step += 1) {
      spot = { x: center.x + (step + 1) * 28, y: center.y + (step + 1) * 28 };
    }
    return spot;
  };

  const make = (
    type: BrainstormItem["type"],
    at: { x: number; y: number },
    extra: Partial<BrainstormItem> = {},
  ): BrainstormItem => {
    const size = DEFAULT_SIZE[type];
    return {
      id: newId(type),
      type,
      x: Math.round(at.x - (extra.w ?? size.w) / 2),
      y: Math.round(at.y - (extra.h ?? size.h) / 2),
      w: size.w,
      h: size.h,
      text: "",
      ...(type === "note" ? { color: "yellow" as const } : {}),
      ...extra,
    };
  };

  const place = (type: "note" | "text" | "group", at: { x: number; y: number }) => {
    const item = make(type, at);
    commit([{ type: "put", item }]);
    select([item.id]);
    setEditingId(item.id);
    setTool("select");
  };

  /** Slides the board just far enough to show something made off screen, keeping the rest. */
  const reveal = (item: BrainstormItem) => {
    const rect = wrapper.current?.getBoundingClientRect();
    if (rect === undefined) return;
    const from = flow.flowToScreenPosition({ x: item.x, y: item.y });
    const to = flow.flowToScreenPosition({ x: item.x + item.w, y: item.y + item.h });
    const margin = 40;
    const shift = (start: number, end: number, min: number, max: number) =>
      start < min + margin ? min + margin - start : end > max - margin ? max - margin - end : 0;
    const dx = shift(from.x, to.x, rect.left, rect.right);
    const dy = shift(from.y, to.y, rect.top, rect.bottom);
    if (dx === 0 && dy === 0) return;
    const view = flow.getViewport();
    void flow.setViewport({ x: view.x + dx, y: view.y + dy, zoom: view.zoom }, { duration: 200 });
  };

  /** A new note joined to another, ready to type in. */
  const link = (from: string, note: BrainstormItem, before: ReadonlyArray<BrainstormOp> = []) => {
    commit([
      ...before,
      { type: "put", item: note },
      { type: "link", link: { id: newId("link"), from, to: note.id } },
    ]);
    select([note.id]);
    setEditingId(note.id);
    reveal(note);
  };

  /**
   * Mind-map style: a connected note to the right, stepping down past what is already there.
   * Follows the Tab-adds-a-child behaviour of mind-elixir (MIT).
   */
  const branch = (id: string, text?: string) => {
    const item = itemById.get(id);
    if (item === undefined) return;
    const size = DEFAULT_SIZE.note;
    const x = item.x + item.w + 60;
    const taken = (y: number) =>
      doc.items.some(
        (other) =>
          other.type !== "group" &&
          other.x < x + size.w &&
          other.x + other.w > x &&
          other.y < y + size.h &&
          other.y + other.h > y,
      );
    let y = item.y;
    for (let step = 0; step < 40 && taken(y); step += 1) y += size.h + NUDGE;
    const note = make(
      "note",
      { x: x + size.w / 2, y: y + size.h / 2 },
      { color: item.color ?? "yellow" },
    );
    const words = text?.trim();
    link(
      id,
      note,
      words === undefined || words === item.text ? [] : [{ type: "patch", id, text: words }],
    );
  };

  /**
   * A connector dropped on a card joins it; dropped on empty board it makes a note there.
   * From React Flow's "add node on edge drop" example (MIT).
   */
  const onConnectEnd: OnConnectEnd = (event, state) => {
    if (state.isValid || state.fromNode === null) return;
    const from = state.fromNode.id;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (point === undefined) return;
    const target = document.elementFromPoint(point.clientX, point.clientY);
    const over = target?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    if (over !== undefined && itemById.get(over)?.type !== "group") {
      if (over !== from) {
        commit([{ type: "link", link: { id: newId("link"), from, to: over } }]);
      }
      return;
    }
    if (!wrapper.current?.contains(target ?? null)) return;
    link(from, make("note", flow.screenToFlowPosition({ x: point.clientX, y: point.clientY })));
  };

  const addLink = (raw: string, at = viewportCenter()) => {
    const url = urlFrom(raw);
    if (url === null) return false;
    const item = make("link", at, { url });
    commit([{ type: "put", item }]);
    select([item.id]);
    return true;
  };

  const addPicture = async (file: Blob, at = viewportCenter(), offset = 0) => {
    const saved = await props.onPicture(file);
    if (saved === null) return;
    const width = Math.min(320, saved.width);
    const height = Math.max(40, Math.round((saved.height / saved.width) * width));
    const item = make(
      "image",
      { x: at.x + offset, y: at.y + offset },
      { path: saved.path, w: width, h: height },
    );
    commit([{ type: "put", item }]);
    select([item.id]);
  };

  const addFiles = (list: ReadonlyArray<File>, at = viewportCenter()) => {
    list.forEach((file, index) => {
      if (file.type.startsWith("image/")) void addPicture(file, at, index * NUDGE);
    });
  };

  const selection = doc.items.filter((item) => selected.has(item.id));

  const groupSelection = () => {
    const members = (selection.length > 0 ? selection : doc.items).filter(
      (item) => item.type !== "group",
    );
    if (members.length === 0) return;
    const pad = 20;
    const left = Math.min(...members.map((item) => item.x)) - pad;
    const top = Math.min(...members.map((item) => item.y)) - pad - GROUP_HEADER;
    const right = Math.max(...members.map((item) => item.x + item.w)) + pad;
    const bottom = Math.max(...members.map((item) => item.y + item.h)) + pad;
    const group = make(
      "group",
      { x: 0, y: 0 },
      { x: left, y: top, w: right - left, h: bottom - top },
    );
    commit([{ type: "put", item: group }]);
    select([group.id]);
    setEditingId(group.id);
  };

  const copy = () => {
    if (selection.length === 0) return false;
    const ids = new Set(selection.map((item) => item.id));
    clipboard.current = {
      items: selection,
      links: doc.links.filter((link) => ids.has(link.from) && ids.has(link.to)),
      pastes: 0,
    };
    return true;
  };

  const paste = () => {
    const board = clipboard.current;
    if (board === null) return false;
    board.pastes += 1;
    const shift = NUDGE * board.pastes;
    const ids = new Map(board.items.map((item) => [item.id, newId(item.type)]));
    const items = board.items.map((item) => ({
      ...item,
      id: ids.get(item.id)!,
      x: item.x + shift,
      y: item.y + shift,
    }));
    commit([
      ...items.map((item): BrainstormOp => ({ type: "put", item })),
      ...board.links.map((link): BrainstormOp => ({
        type: "link",
        link: { ...link, id: newId("link"), from: ids.get(link.from)!, to: ids.get(link.to)! },
      })),
    ]);
    select(items.map((item) => item.id));
    return true;
  };

  const remove = (ids: ReadonlyArray<string>) => {
    if (ids.length > 0) commit([{ type: "remove", ids }]);
    select([]);
  };

  const patchAll = (change: Partial<Pick<BrainstormItem, "color" | "starred">>) =>
    commit(
      selection.map((item): BrainstormOp => ({
        type: "patch",
        id: item.id,
        ...(change.color === undefined ? {} : { color: change.color }),
        ...(change.starred === undefined ? {} : { starred: change.starred }),
      })),
    );

  useImperativeHandle(handleRef, () => ({
    addNote: () => place("note", viewportCenter()),
    pickImage: () => files.current?.click(),
    groupSelection,
    fit: () => void flow.fitView({ padding: 0.2, maxZoom: 1, duration: 250 }),
    selectAll: () => select(doc.items.map((item) => item.id)),
    addItem: (type, extra) => {
      const item = make(type, viewportCenter(), extra);
      commit([{ type: "put", item }]);
      select([item.id]);
    },
    addPicture: (file) => void addPicture(file),
    focus: () => wrapper.current?.focus(),
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the board takes the keyboard when it opens
  useEffect(() => wrapper.current?.focus(), []);

  const actions: BoardActions = {
    environmentId: props.environmentId,
    cwd: props.cwd,
    editingId,
    startEdit: (id) => {
      select([id]);
      setEditingId(id);
    },
    stopEdit: () => setEditingId(null),
    commitText: (id, text) => {
      setEditingId(null);
      const item = itemById.get(id);
      if (item === undefined) return;
      const next = text.trim();
      if (next === "" && (item.type === "note" || item.type === "text")) {
        commit([{ type: "remove", ids: [id] }]);
      } else if (next !== item.text) {
        commit([{ type: "patch", id, text: next }]);
      }
    },
    branch,
    toggleStar: (id) => {
      const item = itemById.get(id);
      if (item) commit([{ type: "patch", id, starred: item.starred !== true }]);
    },
    expand: (id) => {
      const item = itemById.get(id);
      if (item) props.onExpand(item);
    },
    openDesign: props.onOpenDesign,
    openUrl: (url) => void ensureLocalApi().shell.openExternal(url),
    resizeEnd: (id, rect) => {
      setLive((state) => Object.fromEntries(Object.entries(state).filter(([key]) => key !== id)));
      commit([
        {
          type: "patch",
          id,
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        },
      ]);
    },
  };

  const nodes: BoardNode[] = doc.items.map((item) => {
    const moved = live[item.id];
    const isGroup = item.type === "group";
    return {
      id: item.id,
      type: item.type,
      position: { x: moved?.x ?? item.x, y: moved?.y ?? item.y },
      width: moved?.w ?? item.w,
      height: moved?.h ?? item.h,
      ...(measured[item.id] ? { measured: measured[item.id]! } : {}),
      data: { item },
      selected: selected.has(item.id),
      zIndex: isGroup ? 0 : 1,
      draggable: tool === "select",
      selectable: tool === "select",
      ...(isGroup ? { dragHandle: ".group-drag", style: { pointerEvents: "none" as const } } : {}),
    };
  });

  const edges: Edge[] = doc.links.map((link) => ({
    id: link.id,
    source: link.from,
    target: link.to,
    type: "floating",
    selected: selectedEdges.has(link.id),
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 16,
      height: 16,
      color: "var(--color-muted-foreground)",
    },
    ...(link.label ? { label: link.label } : {}),
  }));

  const onNodesChange = (changes: NodeChange<BoardNode>[]) => {
    let picked: Set<string> | null = null;
    for (const change of changes) {
      if (change.type === "select") {
        picked ??= new Set(selected);
        if (change.selected) picked.add(change.id);
        else picked.delete(change.id);
      } else if (change.type === "position" && change.position) {
        const { x, y } = change.position;
        setLive((state) => ({ ...state, [change.id]: { ...state[change.id], x, y } }));
      } else if (change.type === "dimensions" && change.dimensions) {
        const { width, height } = change.dimensions;
        setMeasured((state) => ({ ...state, [change.id]: { width, height } }));
        if (change.resizing) {
          setLive((state) => ({
            ...state,
            [change.id]: { ...state[change.id], w: width, h: height },
          }));
        }
      }
    }
    if (picked !== null) select([...picked]);
  };

  const onEdgesChange = (changes: EdgeChange[]) => {
    for (const change of changes) {
      if (change.type !== "select") continue;
      setSelectedEdges((current) => {
        const next = new Set(current);
        if (change.selected) next.add(change.id);
        else next.delete(change.id);
        return next;
      });
    }
  };

  // Dragging a group carries what is inside it, unless that is being dragged itself.
  const onNodeDragStart = (_event: unknown, _node: unknown, moving: BoardNode[]) => {
    const start = new Map<string, { x: number; y: number }>();
    const origin = new Map<string, { x: number; y: number }>();
    const alone = new Set(moving.map((node) => node.id));
    for (const node of moving) {
      const item = itemById.get(node.id);
      if (item?.type !== "group") continue;
      origin.set(node.id, { x: item.x, y: item.y });
      for (const child of itemsInGroup(doc, item)) {
        if (alone.has(child.id)) continue;
        start.set(child.id, { x: child.x, y: child.y });
      }
    }
    dragged.current = { start, origin };
  };

  const onNodeDrag = (event: unknown, _node: unknown, moving: BoardNode[]) => {
    if (dropTarget !== undefined) {
      setDragging(true);
      setOverZone(zoneAt(event));
    }
    const state = dragged.current;
    if (state === null || state.start.size === 0) return;
    const group = moving.find((node) => state.origin.has(node.id));
    if (group === undefined) return;
    const from = state.origin.get(group.id)!;
    const dx = group.position.x - from.x;
    const dy = group.position.y - from.y;
    setLive((current) => ({
      ...current,
      ...Object.fromEntries(
        [...state.start].map(([id, at]) => [id, { x: at.x + dx, y: at.y + dy }]),
      ),
    }));
  };

  const onNodeDragStop = (event: unknown, _node: unknown, moving: BoardNode[]) => {
    const state = dragged.current;
    dragged.current = null;
    setDragging(false);
    setOverZone(null);
    const zone = dropTarget === undefined ? null : zoneAt(event);
    if (dropTarget !== undefined && zone !== null) {
      // Dropped on another board: everything goes back where it was here.
      setLive({});
      onSend?.(
        moving.map((node) => node.id),
        dropTarget,
        zone === "copy",
      );
      return;
    }
    const ops: BrainstormOp[] = [];
    const settle = (id: string, x: number, y: number) => {
      const item = itemById.get(id);
      if (item && (Math.round(x) !== item.x || Math.round(y) !== item.y)) {
        ops.push({ type: "patch", id, x: Math.round(x), y: Math.round(y) });
      }
    };
    for (const node of moving) settle(node.id, node.position.x, node.position.y);
    if (state !== null) {
      for (const id of state.start.keys()) {
        const at = live[id];
        if (at?.x !== undefined && at.y !== undefined) settle(id, at.x, at.y);
      }
    }
    setLive({});
    commit(ops);
  };

  const onConnect = (connection: Connection) => {
    if (connection.source === connection.target) return;
    commit([
      { type: "link", link: { id: newId("link"), from: connection.source, to: connection.target } },
    ]);
  };

  const onPaneClick = (event: React.MouseEvent) => {
    if (tool === "note" || tool === "text" || tool === "group") {
      place(tool, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      return;
    }
    select([]);
    setSelectedEdges(new Set());
  };

  // Pasting a picture, a web link or some words puts it on the board.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the system paste while the board is open
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return;
      const data = event.clipboardData;
      if (data === null) return;
      const images = [...data.files].filter((file) => file.type.startsWith("image/"));
      if (images.length > 0) {
        event.preventDefault();
        addFiles(images);
        return;
      }
      const text = data.getData("text/plain").trim();
      if (text === "") {
        if (paste()) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (!addLink(text)) {
        const item = make("note", viewportCenter(), { text: text.slice(0, 1_000) });
        commit([{ type: "put", item }]);
        select([item.id]);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });

  // On the page rather than the board, so the keys keep working after typing in a note.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- board shortcuts while the pop-up is open
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const from = event.target;
      if (
        isTyping(from) ||
        (from instanceof HTMLElement &&
          from.closest('[data-side-chat-pane], [role="menu"], [role="listbox"]'))
      ) {
        return;
      }
      const meta = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (meta && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (meta && key === "y") {
        event.preventDefault();
        redo();
      } else if (meta && key === "a") {
        event.preventDefault();
        select(doc.items.map((item) => item.id));
      } else if (meta && key === "c") {
        if (copy()) event.preventDefault();
      } else if (meta && key === "d") {
        event.preventDefault();
        if (copy()) paste();
      } else if ((key === "tab" || key === "enter") && !meta && !event.altKey && !event.shiftKey) {
        // Left alone on buttons, so the keyboard can still walk the toolbar.
        if (from instanceof HTMLElement && from.closest("button, a")) return;
        const only = selection.length === 1 ? selection[0]! : null;
        if (only === null || !["note", "text", "group"].includes(only.type)) return;
        if (key === "tab" && only.type !== "note") return;
        event.preventDefault();
        if (key === "tab") branch(only.id);
        else setEditingId(only.id);
      } else if (!meta && !event.altKey) {
        const tools: Record<string, BoardTool> = {
          v: "select",
          h: "hand",
          n: "note",
          t: "text",
          g: "group",
          p: "pen",
        };
        const next = tools[key];
        if (next !== undefined) {
          event.preventDefault();
          setTool(next);
        } else if (event.key === "Escape") {
          if (tool !== "select") setTool("select");
          else if (selected.size > 0 || selectedEdges.size > 0) {
            select([]);
            setSelectedEdges(new Set());
          } else return;
          // The pop-up closes on Escape only when the board had nothing to put away.
          event.stopImmediatePropagation();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const strokeStart = (event: React.PointerEvent) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.getBoundingClientRect();
    setStrokeOrigin({ left: box.left, top: box.top });
    setStroke([[event.clientX, event.clientY]]);
  };
  const strokeMove = (event: React.PointerEvent) => {
    setStroke((current) => {
      if (current === null || current.length >= MAX_PEN_POINTS) return current;
      const last = current.at(-1)!;
      if (Math.hypot(event.clientX - last[0], event.clientY - last[1]) < PEN_STEP) return current;
      return [...current, [event.clientX, event.clientY]];
    });
  };
  const strokeEnd = () => {
    const points = stroke;
    setStroke(null);
    if (points === null || points.length < 2) return;
    const flowPoints = points.map(([x, y]) => flow.screenToFlowPosition({ x, y }));
    const left = Math.min(...flowPoints.map((p) => p.x));
    const top = Math.min(...flowPoints.map((p) => p.y));
    const right = Math.max(...flowPoints.map((p) => p.x));
    const bottom = Math.max(...flowPoints.map((p) => p.y));
    const item: BrainstormItem = {
      id: newId("draw"),
      type: "draw",
      x: Math.round(left),
      y: Math.round(top),
      w: Math.max(8, Math.round(right - left)),
      h: Math.max(8, Math.round(bottom - top)),
      text: "",
      color: penColor,
      points: flowPoints.flatMap((p) => [Math.round(p.x - left), Math.round(p.y - top)]),
    };
    commit([{ type: "put", item }]);
  };

  const hasColor = selection.some((item) => ["note", "group", "text", "draw"].includes(item.type));
  const allStarred = selection.length > 0 && selection.every((item) => item.starred === true);
  const hasSelection = selection.length > 0 || selectedEdges.size > 0;

  return (
    <BoardActionsContext value={actions}>
      <div
        ref={wrapper}
        data-brainstorm-board
        tabIndex={-1}
        className="relative size-full outline-none"
        onDoubleClick={(event) => {
          const target = event.target as HTMLElement;
          if (tool === "select" && target.classList.contains("react-flow__pane")) {
            place("note", flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
          }
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          const dropped = [...event.dataTransfer.files];
          const text =
            event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
          const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
          if (dropped.length > 0) {
            event.preventDefault();
            addFiles(dropped, at);
          } else if (text && addLink(text, at)) event.preventDefault();
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onSelectionDragStart={(event, moving) => onNodeDragStart(event, null, moving)}
          onSelectionDrag={(event, moving) => onNodeDrag(event, null, moving)}
          onSelectionDragStop={(event, moving) => onNodeDragStop(event, null, moving)}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          snapToGrid
          snapGrid={[8, 8]}
          onDelete={({ nodes: gone, edges: cut }) =>
            commit([{ type: "remove", ids: [...gone.map((n) => n.id), ...cut.map((e) => e.id)] }])
          }
          onPaneClick={onPaneClick}
          connectionMode={ConnectionMode.Loose}
          selectionMode={SelectionMode.Partial}
          selectionOnDrag={tool === "select"}
          panOnDrag={tool === "hand" ? true : [1, 2]}
          panOnScroll
          zoomOnDoubleClick={false}
          minZoom={0.1}
          maxZoom={2.5}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
          deleteKeyCode={["Backspace", "Delete"]}
          multiSelectionKeyCode={["Shift", "Meta", "Control"]}
          elevateNodesOnSelect={false}
          proOptions={{ hideAttribution: false }}
          className={cn(
            "bg-background!",
            tool === "hand" && "cursor-grab",
            (tool === "note" || tool === "text" || tool === "group") && "cursor-crosshair",
          )}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1.5}
            color="var(--color-border)"
          />

          <Panel
            position="top-left"
            className="flex flex-col gap-0.5 rounded-xl border border-border bg-card/95 p-1 shadow-sm"
          >
            <ToolButton
              active={tool === "select"}
              label={gt("Select")}
              shortcut="V"
              onClick={() => setTool("select")}
            >
              <MousePointer2Icon />
            </ToolButton>
            <ToolButton
              active={tool === "hand"}
              label={gt("Move around")}
              shortcut="H"
              onClick={() => setTool("hand")}
            >
              <HandIcon />
            </ToolButton>
            <div className="mx-1 my-0.5 h-px bg-border" />
            <ToolButton
              active={tool === "note"}
              label={gt("Note")}
              shortcut="N"
              onClick={() => setTool("note")}
            >
              <StickyNoteIcon />
            </ToolButton>
            <ToolButton
              active={tool === "text"}
              label={gt("Heading")}
              shortcut="T"
              onClick={() => setTool("text")}
            >
              <TypeIcon />
            </ToolButton>
            <ToolButton
              active={tool === "group"}
              label={gt("Group")}
              shortcut="G"
              onClick={() => setTool("group")}
            >
              <FrameIcon />
            </ToolButton>
            <ToolButton
              active={tool === "pen"}
              label={gt("Draw")}
              shortcut="P"
              onClick={() => setTool("pen")}
            >
              <PencilIcon />
            </ToolButton>
            <div className="mx-1 my-0.5 h-px bg-border" />
            <Menu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <MenuTrigger
                      render={
                        <Button size="icon-sm" variant="ghost" aria-label={gt("Add something")} />
                      }
                    />
                  }
                >
                  <PlusIcon />
                </TooltipTrigger>
                <TooltipPopup side="right">{gt("Add a picture, link or file")}</TooltipPopup>
              </Tooltip>
              <MenuPopup side="right" align="start">
                <MenuItem onClick={() => files.current?.click()}>
                  <ImageIcon />
                  {gt("Picture")}
                </MenuItem>
                <MenuItem onClick={() => setLinkDraft("")}>
                  <LinkIcon />
                  {gt("Web link")}
                </MenuItem>
                <MenuItem onClick={props.onFromProject}>
                  <FolderOpenIcon />
                  {gt("From this project")}
                </MenuItem>
              </MenuPopup>
            </Menu>
            <div className="mx-1 my-0.5 h-px bg-border" />
            <ToolButton label={gt("Undo")} shortcut="⌘Z" onClick={undo}>
              <Undo2Icon />
            </ToolButton>
            <ToolButton label={gt("Redo")} shortcut="⇧⌘Z" onClick={redo}>
              <Redo2Icon />
            </ToolButton>
          </Panel>

          {tool === "pen" ? (
            <Panel
              position="top-left"
              className="ml-12! flex gap-1 rounded-xl border border-border bg-card/95 p-1.5 shadow-sm"
            >
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={color}
                  aria-pressed={penColor === color}
                  onClick={() => setPenColor(color)}
                  className={cn(
                    "size-5 rounded-full border border-border",
                    SWATCH[color],
                    penColor === color && "ring-2 ring-warning",
                  )}
                />
              ))}
            </Panel>
          ) : null}

          {linkDraft !== null ? (
            <Panel position="top-left" className="ml-12!">
              <form
                className="flex items-center gap-1 rounded-xl border border-border bg-card p-1.5 shadow-md"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (addLink(linkDraft)) setLinkDraft(null);
                }}
              >
                <input
                  autoFocus
                  value={linkDraft}
                  onChange={(event) => setLinkDraft(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Escape") setLinkDraft(null);
                  }}
                  placeholder={gt("Paste a web link")}
                  className="w-56 rounded-md border border-input bg-background px-2 py-1 text-xs outline-none focus-visible:border-ring"
                />
                <Button size="xs" type="submit" disabled={urlFrom(linkDraft) === null}>
                  {gt("Add")}
                </Button>
                <Button size="xs" type="button" variant="ghost" onClick={() => setLinkDraft(null)}>
                  {gt("Cancel")}
                </Button>
              </form>
            </Panel>
          ) : null}

          {dragging && dropTarget !== undefined ? (
            <Panel position="top-center" className="mt-12! flex gap-2">
              {(["copy", "move"] as const).map((zone) => (
                <div
                  key={zone}
                  data-send-zone={zone}
                  className={cn(
                    "max-w-72 truncate rounded-xl border-2 border-dashed bg-card px-5 py-3 text-xs font-medium shadow-md",
                    overZone === zone
                      ? "border-solid border-warning text-foreground ring-4 ring-warning/40"
                      : "border-border text-muted-foreground",
                  )}
                >
                  {zone === "copy"
                    ? gt("Drop to copy to {name}", { name: dropTarget.title })
                    : gt("Drop to move to {name}", { name: dropTarget.title })}
                </div>
              ))}
            </Panel>
          ) : hasSelection ? (
            <Panel
              position="top-center"
              className="flex items-center gap-1 rounded-xl border border-border bg-card/95 p-1 shadow-md"
            >
              {hasColor
                ? COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={gt("Colour: {name}", { name: color })}
                      onClick={() =>
                        commit(
                          selection
                            .filter((item) => ["note", "group", "text", "draw"].includes(item.type))
                            .map((item): BrainstormOp => ({ type: "patch", id: item.id, color })),
                        )
                      }
                      className={cn("size-5 rounded-full border border-border", SWATCH[color])}
                    />
                  ))
                : null}
              {selection.some((item) => item.type === "note") ? (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={allStarred ? gt("Unstar") : gt("Star")}
                  onClick={() => patchAll({ starred: !allStarred })}
                >
                  <StarIcon className={cn(allStarred && "fill-current text-warning")} />
                </Button>
              ) : null}
              {selection.length > 0 ? (
                <>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Put in a group")}
                    onClick={groupSelection}
                  >
                    <FrameIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Duplicate")}
                    onClick={() => {
                      if (copy()) paste();
                    }}
                  >
                    <CopyIcon />
                  </Button>
                </>
              ) : null}
              {selection.length > 0 && targets.length > 0 && onSend !== undefined ? (
                <SendToMenu
                  targets={targets}
                  copyLabel={gt("Copy there")}
                  moveLabel={gt("Move there")}
                  onSend={(target, keep) => onSend([...selected], target, keep)}
                  trigger={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("Send to another board")}
                    />
                  }
                >
                  <SendIcon />
                </SendToMenu>
              ) : null}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Delete")}
                onClick={() => remove([...selected, ...selectedEdges])}
              >
                <Trash2Icon />
              </Button>
            </Panel>
          ) : null}

          <Panel
            position="bottom-left"
            className="mb-7! flex items-center gap-0.5 rounded-xl border border-border bg-card/95 p-1 shadow-sm"
          >
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Zoom out")}
              onClick={() => void flow.zoomOut({ duration: 150 })}
            >
              <MinusIcon />
            </Button>
            <span className="w-10 text-center text-2xs text-muted-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Zoom in")}
              onClick={() => void flow.zoomIn({ duration: 150 })}
            >
              <PlusIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Fit everything")}
              onClick={() => void flow.fitView({ padding: 0.2, maxZoom: 1, duration: 250 })}
            >
              <ScanIcon />
            </Button>
          </Panel>
        </ReactFlow>

        {doc.items.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="max-w-sm px-4 text-center text-muted-foreground">
              <StickyNoteIcon aria-hidden className="mx-auto mb-2 size-6 opacity-60" />
              <p className="text-sm font-medium text-foreground">
                {gt("What are you making, and why?")}
              </p>
              <p className="mt-1 text-xs">
                {gt(
                  "Jot it here. Your AI reads this board when you ask it something, and Build it works from it.",
                )}
              </p>
              <p className="mt-2 text-2xs">
                {gt(
                  "Double-click for a note. Tab grows a branch. Drag a dot to connect. Paste or drop pictures and links.",
                )}
              </p>
              <span className="pointer-events-auto mt-3 flex justify-center gap-2">
                <Button size="xs" variant="outline" onClick={() => place("note", viewportCenter())}>
                  <StickyNoteIcon />
                  {gt("Add a note")}
                </Button>
                <Button size="xs" variant="ghost" onClick={props.onFromProject}>
                  <FolderOpenIcon />
                  {gt("From this project")}
                </Button>
              </span>
            </div>
          </div>
        ) : null}

        {tool === "pen" ? (
          <div
            className="absolute inset-0 z-[5] cursor-crosshair touch-none"
            onPointerDown={strokeStart}
            onPointerMove={(event) => {
              if (event.buttons === 1) strokeMove(event);
            }}
            onPointerUp={strokeEnd}
          >
            {stroke !== null ? (
              <svg className={cn("pointer-events-none size-full")} aria-hidden>
                <path
                  d={stroke
                    .map(
                      ([x, y], i) =>
                        `${i === 0 ? "M" : "L"}${x - strokeOrigin.left} ${y - strokeOrigin.top}`,
                    )
                    .join(" ")}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={3 * zoom}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={penColor === "gray" ? "text-foreground" : "text-warning"}
                />
              </svg>
            ) : null}
          </div>
        ) : null}

        <input
          ref={files}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            addFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
    </BoardActionsContext>
  );
}

/** The free canvas: place, move, resize, connect and draw anything, with undo and paste. */
export function BoardCanvas(props: BoardCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

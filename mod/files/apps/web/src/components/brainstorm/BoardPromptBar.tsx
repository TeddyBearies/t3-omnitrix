import type {
  BrainstormItem,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, HammerIcon, PackageIcon, ZapIcon } from "lucide-react";
import { useImperativeHandle, useRef, useState, type Ref } from "react";

import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";

import {
  BOARD_MOVES,
  DESIGN_MOVES,
  SELECTION_MOVES,
  type BoardMove,
  withNote,
} from "./boardPrompts";
import { useBrainstormChat } from "./useBrainstormChat";

export interface BoardPromptHandle {
  /** Puts words in the box for the person to change and send. */
  readonly fill: (text: string) => void;
}

/**
 * The way to talk to the AI from the board: type anything, or use a shortcut. What is selected
 * on the board goes along, so "these" means those.
 */
export function BoardPromptBar({
  environmentId,
  projectId,
  busy,
  needsModel,
  canBuild,
  hideInput,
  selected,
  handleRef,
  surface,
  designable,
  hasNotes,
  onSend,
  onMove,
  onBuild,
  onHandoff,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** The AI is working, or a message is on its way. */
  readonly busy: boolean;
  /** The chat does not exist yet, so the first message needs a model. */
  readonly needsModel: boolean;
  /** There is something designed, written or discussed to build from. */
  readonly canBuild: boolean;
  /** The chat beside the board already has a message box. */
  readonly hideInput: boolean;
  readonly selected: ReadonlyArray<BrainstormItem>;
  readonly handleRef: Ref<BoardPromptHandle>;
  /** Which surface is on screen: MagicPath ("board") or the notes board. */
  readonly surface: "board" | "notes";
  /** The page on screen is MagicPath, which the AI can read and draw on. */
  readonly designable: boolean;
  /** There is something on the notes board to work with. */
  readonly hasNotes: boolean;
  readonly onSend: (text: string, model: ModelSelection | null) => Promise<boolean>;
  readonly onMove: (move: BoardMove, model: ModelSelection | null) => Promise<boolean>;
  /** Hands the design off and builds it, with whatever was typed as a note. */
  readonly onBuild: (note: string, model: ModelSelection | null) => Promise<boolean>;
  /** The same hand-off without building, for another chat or model. */
  readonly onHandoff: (note: string, model: ModelSelection | null) => Promise<boolean>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(handleRef, () => ({
    fill: (next) => {
      setText(next);
      input.current?.focus();
    },
  }));
  const chat = useBrainstormChat(environmentId, projectId);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const selection = picked ?? chat.defaultModel();
  const instanceEntries = providerInstanceEntriesFor(providers, settings, projectId);
  const activeInstanceId =
    selection?.instanceId ?? instanceEntries[0]?.instanceId ?? ("" as ProviderInstanceId);
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeInstanceId,
    selection?.model ?? "",
  );
  const model = needsModel ? selection : null;
  // Words left in a hidden box must not go along unseen.
  const note = hideInput ? "" : text;
  const canSend = text.trim() !== "" && !busy && (!needsModel || selection !== null);

  const send = async () => {
    if (!canSend) return;
    const sent = await onSend(text, model);
    if (sent) setText("");
  };

  const runMove = async (move: BoardMove) => {
    const sent = await onMove(withNote(move, note), model);
    if (sent && !hideInput) setText("");
  };

  const build = async () => {
    const sent = await onBuild(note, model);
    if (sent && !hideInput) setText("");
  };

  const handOff = async () => {
    const sent = await onHandoff(note, model);
    if (sent && !hideInput) setText("");
  };

  // Drawing shortcuts would ask for something the AI cannot do on any other page.
  const moves =
    surface === "board"
      ? designable
        ? DESIGN_MOVES
        : []
      : selected.length > 0
        ? SELECTION_MOVES
        : BOARD_MOVES;
  const nothingToWorkOn = (move: BoardMove) =>
    !hasNotes && (move.id === "sort" || move.id === "holes");
  const unavailable = busy || (needsModel && selection === null);

  return (
    <div className="relative z-10 flex shrink-0 justify-center border-t border-border bg-background px-3 py-2">
      <div
        ref={keepClearOfWatch}
        className="w-full max-w-2xl rounded-2xl border border-border bg-card p-2 shadow-sm"
      >
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {surface === "notes" && selected.length > 0 ? (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning-foreground">
              {gt("{count} selected", { count: selected.length })}
            </span>
          ) : null}
          {moves.map((move) => (
            <Button
              key={move.id}
              size="xs"
              variant="outline"
              disabled={unavailable || nothingToWorkOn(move)}
              onClick={() => void runMove(move)}
            >
              {m(move.label)}
            </Button>
          ))}
          {surface === "board" && !designable ? (
            <span className="text-2xs text-muted-foreground">
              <T>The AI cannot see this page. Snapshot it to put a picture on Notes.</T>
            </span>
          ) : null}
          <Tooltip>
            <TooltipTrigger render={<span className="flex" />}>
              <Button
                size="xs"
                variant="outline"
                disabled={!canBuild || unavailable}
                onClick={() => void handOff()}
              >
                <PackageIcon />
                <T>Hand off</T>
              </Button>
            </TooltipTrigger>
            <TooltipPopup>
              {canBuild ? (
                <T>Packs the design and notes into a folder, without building yet.</T>
              ) : (
                <T>Nothing to build yet. Design something or add a note.</T>
              )}
            </TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger render={<span className="flex" />}>
              <Button size="xs" disabled={!canBuild || unavailable} onClick={() => void build()}>
                <HammerIcon />
                <T>Build it</T>
              </Button>
            </TooltipTrigger>
            <TooltipPopup>
              {canBuild ? (
                <T>Hands it off and builds it. You are asked before any file changes.</T>
              ) : (
                <T>Nothing to build yet. Design something or add a note.</T>
              )}
            </TooltipPopup>
          </Tooltip>
          {busy ? (
            <span
              role="status"
              className="ml-auto flex items-center gap-1.5 text-2xs text-muted-foreground"
            >
              <Spinner className="size-3" />
              {surface === "board" ? (
                <T>Working. Designs appear on the board.</T>
              ) : (
                <T>Working. New notes land on the board.</T>
              )}
            </span>
          ) : null}
        </div>
        <div className={cn("items-end gap-2", hideInput ? "hidden" : "flex")}>
          <ZapIcon
            aria-hidden
            className={cn("mb-2 size-4 shrink-0 text-warning", busy && "animate-brainstorm-spark")}
          />
          <textarea
            ref={input}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={
              surface === "board"
                ? gt("Ask the AI to draw, explore or plan…")
                : selected.length > 0
                  ? gt("Ask about the selected items…")
                  : gt("Ask the AI to add ideas, sort the board or plan…")
            }
            className="max-h-28 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-sm outline-none placeholder:text-muted-foreground"
          />
          {needsModel ? (
            selection ? (
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={activeInstanceId}
                model={selection.model}
                lockedProvider={null}
                instanceEntries={instanceEntries}
                modelOptionsByInstance={modelOptions}
                isComposerOwned={false}
                onInstanceModelChange={(instanceId, nextModel) =>
                  setPicked({ instanceId, model: nextModel })
                }
              />
            ) : (
              <Button
                variant="outline"
                size="xs"
                onClick={() => void navigate({ to: "/settings/providers" })}
              >
                <T>Connect an AI model</T>
              </Button>
            )
          ) : null}
          <Button
            size="icon-sm"
            aria-label={gt("Send")}
            disabled={!canSend}
            onClick={() => void send()}
          >
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}

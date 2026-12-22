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
import { useState, type Ref } from "react";

import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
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
  inputRef,
  surface,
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
  readonly inputRef: Ref<HTMLTextAreaElement>;
  /** Which surface is on screen: MagicPath ("board") or the notes board. */
  readonly surface: "board" | "notes";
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

  const moves =
    surface === "board" ? DESIGN_MOVES : selected.length > 0 ? SELECTION_MOVES : BOARD_MOVES;

  return (
    <div className="relative z-10 flex shrink-0 justify-center border-t border-border bg-background px-3 py-2">
      <div className="w-full max-w-2xl rounded-2xl border border-border bg-card p-2 shadow-sm">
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
              disabled={busy || (needsModel && selection === null)}
              onClick={() => void runMove(move)}
            >
              {m(move.label)}
            </Button>
          ))}
          <Tooltip disabled={canBuild}>
            <TooltipTrigger render={<span className="flex items-center gap-1.5" />}>
              <Button
                size="xs"
                variant="outline"
                disabled={!canBuild || busy || (needsModel && selection === null)}
                onClick={() => void handOff()}
              >
                <PackageIcon />
                <T>Hand off</T>
              </Button>
              <Button
                size="xs"
                disabled={!canBuild || busy || (needsModel && selection === null)}
                onClick={() => void build()}
              >
                <HammerIcon />
                <T>Build it</T>
              </Button>
            </TooltipTrigger>
            <TooltipPopup>
              <T>Nothing to build yet. Design something or add a note.</T>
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
            ref={inputRef}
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

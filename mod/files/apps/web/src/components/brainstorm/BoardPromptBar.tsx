import type {
  BrainstormItem,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, ZapIcon } from "lucide-react";
import { useState, type Ref } from "react";

import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";

import { BOARD_MOVES, SELECTION_MOVES, type BoardMove } from "./boardPrompts";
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
  selected,
  planned,
  inputRef,
  onSend,
  onMove,
  onBuild,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** The AI is working, or a message is on its way. */
  readonly busy: boolean;
  /** The chat does not exist yet, so the first message needs a model. */
  readonly needsModel: boolean;
  readonly selected: ReadonlyArray<BrainstormItem>;
  /** A plan was written and nothing has been built. */
  readonly planned: boolean;
  readonly inputRef: Ref<HTMLTextAreaElement>;
  readonly onSend: (text: string, model: ModelSelection | null) => Promise<boolean>;
  readonly onMove: (move: BoardMove, model: ModelSelection | null) => void;
  readonly onBuild: () => void;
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
  const canSend = text.trim() !== "" && !busy && (!needsModel || selection !== null);

  const send = async () => {
    if (!canSend) return;
    const sent = await onSend(text, model);
    if (sent) setText("");
  };

  const moves = selected.length > 0 ? SELECTION_MOVES : BOARD_MOVES;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-border bg-card/95 p-2 shadow-lg backdrop-blur">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {selected.length > 0 ? (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning-foreground">
              {gt("{count} selected", { count: selected.length })}
            </span>
          ) : null}
          {planned ? (
            <Button size="xs" onClick={onBuild}>
              <T>Build it</T>
            </Button>
          ) : null}
          {moves.map((move) => (
            <Button
              key={move.id}
              size="xs"
              variant={move.plan && !planned ? "secondary" : "outline"}
              disabled={busy || (needsModel && selection === null)}
              onClick={() => onMove(move, model)}
            >
              {m(move.label)}
            </Button>
          ))}
          {busy ? (
            <span role="status" className="ml-auto flex items-center gap-1.5 text-2xs text-muted-foreground">
              <Spinner className="size-3" />
              <T>Working. New notes land on the board.</T>
            </span>
          ) : null}
        </div>
        <div className="flex items-end gap-2">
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
              selected.length > 0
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
              <Button variant="outline" size="xs" onClick={() => void navigate({ to: "/settings/providers" })}>
                <T>Connect an AI model</T>
              </Button>
            )
          ) : null}
          <Button size="icon-sm" aria-label={gt("Send")} disabled={!canSend} onClick={() => void send()}>
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}

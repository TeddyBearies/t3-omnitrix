import type {
  BrainstormComment,
  BrainstormConnection,
  BrainstormConnectionChange,
  BrainstormDesign,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { BotIcon, CheckIcon, LayoutGridIcon, RotateCcwIcon, UploadIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { connectionFor, openCommentCount } from "./brainstormMap";

const FIELD =
  "w-full min-w-0 rounded-md border border-border bg-background px-2 py-1 text-xs outline-none placeholder:text-muted-foreground focus:border-ring";

/** One line of writing that is sent with Enter, or with its button. */
function Say({
  label,
  action,
  onSay,
}: {
  readonly label: string;
  readonly action: string;
  readonly onSay: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const said = text.trim();
        if (said === "") return;
        setText("");
        // What could not be saved comes back to the box.
        void onSay(said).then((saved) => {
          if (!saved) setText(said);
        });
      }}
    >
      <input
        className={FIELD}
        aria-label={label}
        placeholder={label}
        value={text}
        maxLength={2_000}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
      />
      <Button type="submit" size="xs" variant="outline" disabled={text.trim() === ""}>
        {action}
      </Button>
    </form>
  );
}

/** How a board connects, in the user's words. Saved when they leave the box or press Enter. */
function How({
  saved,
  onSave,
}: {
  readonly saved: string;
  readonly onSave: (how: string) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const keep = () => {
    if (draft !== null && draft.trim() !== saved) onSave(draft.trim());
    setDraft(null);
  };
  return (
    <input
      className={FIELD}
      aria-label={gt("How it connects")}
      placeholder={gt("How it connects, e.g. adds sign-in before Home")}
      value={draft ?? saved}
      maxLength={300}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={keep}
      onKeyDown={(event) => {
        if (event.key !== "Escape") event.stopPropagation();
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

function Thread({
  comment,
  onReply,
  onDone,
  onAsk,
}: {
  readonly comment: BrainstormComment;
  readonly onReply: (text: string) => Promise<boolean>;
  readonly onDone: (done: boolean) => void;
  readonly onAsk: () => void;
}) {
  const gt = useGT();
  return (
    <li className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-2">
      {comment.messages.map((message) => (
        <p key={`${message.at}:${message.by}:${message.text}`} className="text-xs">
          <span className="mr-1.5 text-2xs font-semibold text-muted-foreground">
            {message.by === "ai" ? gt("AI") : gt("You")}
          </span>
          <span className="whitespace-pre-wrap break-words">{message.text}</span>
        </p>
      ))}
      {comment.done ? (
        <Button size="xs" variant="ghost" onClick={() => onDone(false)}>
          <RotateCcwIcon />
          <T>Reopen</T>
        </Button>
      ) : (
        <>
          <Say label={gt("Reply…")} action={gt("Reply")} onSay={onReply} />
          <div className="flex gap-1.5">
            <Button size="xs" variant="outline" onClick={onAsk}>
              <BotIcon />
              <T>Ask my AI</T>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => onDone(true)}>
              <CheckIcon />
              <T>Done</T>
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

function Board({
  title,
  here,
  connection,
  onOpen,
  onChange,
  onAsk,
}: {
  readonly title: string;
  readonly here: boolean;
  readonly connection: BrainstormConnection;
  readonly onOpen: () => void;
  readonly onChange: (change: BrainstormConnectionChange) => Promise<boolean>;
  readonly onAsk: (comment: BrainstormComment) => void;
}) {
  const gt = useGT();
  const [showDone, setShowDone] = useState(false);
  const done = connection.comments.filter((comment) => comment.done).length;
  const shown = connection.comments.filter((comment) => showDone || !comment.done);
  return (
    <li
      aria-label={title}
      className={cn(
        // A solid line is connected, a dashed one is not.
        "ml-3 space-y-1.5 border-l-2 py-2 pl-3",
        connection.connected ? "border-success" : "border-dashed border-border",
      )}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={cn(
            "min-w-0 flex-1 truncate rounded text-left text-sm font-medium hover:underline",
            here && "text-warning",
          )}
          aria-current={here ? "true" : undefined}
          onClick={onOpen}
        >
          {title}
        </button>
        <Button
          size="xs"
          variant={connection.connected ? "secondary" : "outline"}
          aria-pressed={connection.connected}
          onClick={() =>
            void onChange({
              type: "describe",
              connected: !connection.connected,
              how: connection.how,
            })
          }
        >
          {connection.connected ? <T>Connected</T> : <T>Not connected</T>}
        </Button>
      </div>
      <How
        saved={connection.how}
        onSave={(how) => void onChange({ type: "describe", connected: connection.connected, how })}
      />
      {shown.length > 0 ? (
        <ul className="space-y-1.5">
          {shown.map((comment) => (
            <Thread
              key={comment.id}
              comment={comment}
              onReply={(text) => onChange({ type: "say", commentId: comment.id, text })}
              onDone={(next) => void onChange({ type: "done", commentId: comment.id, done: next })}
              onAsk={() => onAsk(comment)}
            />
          ))}
        </ul>
      ) : null}
      <Say
        label={gt("Comment on this connection…")}
        action={gt("Comment")}
        onSay={(text) => onChange({ type: "say", commentId: null, text })}
      />
      {done > 0 ? (
        <Button size="xs" variant="ghost" onClick={() => setShowDone((current) => !current)}>
          {showDone ? <T>Hide finished</T> : gt("Show finished ({count})", { count: done })}
        </Button>
      ) : null}
    </li>
  );
}

/** Whether MagicPath shows the map yet, and the button that brings it up to date. */
function OnMagicPath({
  connected,
  pending,
  paid,
  updating,
  onUpdate,
}: {
  readonly connected: boolean;
  /** `null` when MagicPath already shows the map. */
  readonly pending: { readonly calls: number } | null;
  readonly paid: boolean;
  readonly updating: boolean;
  readonly onUpdate: () => void;
}) {
  const gt = useGT();
  if (!connected) {
    return <T>Saved on this computer. Connect the project to show it on MagicPath.</T>;
  }
  if (pending === null) return <T>MagicPath shows this map.</T>;
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1">
        {paid
          ? gt("MagicPath is behind.")
          : gt("MagicPath is behind. Updating uses about {calls} of your calls.", {
              calls: pending.calls,
            })}
      </span>
      <Button size="xs" variant="outline" disabled={updating} onClick={onUpdate}>
        {updating ? <Spinner className="size-3" /> : <UploadIcon />}
        <T>Update MagicPath</T>
      </Button>
    </div>
  );
}

/**
 * How the project board and each chat's board fit together: connected or not, how, and what is
 * still being discussed. It is read from what Omnitrix saved, so it costs no MagicPath call.
 */
export function BrainstormMapPanel({
  environmentId,
  projectId,
  projectTitle,
  design,
  boards,
  current,
  magicpath,
  onOpen,
  onAsk,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly design: BrainstormDesign;
  /** Every chat with a board or a brief. */
  readonly boards: ReadonlyArray<{ readonly threadId: ThreadId; readonly title: string }>;
  /** The board on screen; `null` is the project's. */
  readonly current: ThreadId | null;
  readonly magicpath: Parameters<typeof OnMagicPath>[0];
  readonly onOpen: (threadId: ThreadId | null) => void;
  readonly onAsk: (threadId: ThreadId, title: string, comment: BrainstormComment) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const save = useAtomCommand(serverEnvironment.brainstormSaveConnection, { reportFailure: true });
  const open = openCommentCount(design);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          <T>Map</T>
        </h2>
        {open > 0 ? (
          <span className="text-2xs text-muted-foreground">
            {gt("{count} open", { count: open })}
          </span>
        ) : null}
        <Button size="icon-xs" variant="ghost" aria-label={gt("Close the map")} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both p-3 pb-16">
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left hover:bg-muted/50"
          aria-current={current === null ? "true" : undefined}
          onClick={() => onOpen(null)}
        >
          <LayoutGridIcon aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">
              <T>Project board</T>
            </span>
            <span className="block truncate text-2xs text-muted-foreground">{projectTitle}</span>
          </span>
        </button>
        {boards.length === 0 ? (
          <p className="px-1 py-3 text-xs text-muted-foreground">
            <T>A chat shows up here once it has a board or a brief of its own.</T>
          </p>
        ) : (
          <ul>
            {boards.map((board) => (
              <Board
                key={board.threadId}
                title={board.title}
                here={board.threadId === current}
                connection={connectionFor(design, board.threadId)}
                onOpen={() => onOpen(board.threadId)}
                onChange={(change) =>
                  save({
                    environmentId,
                    input: { projectId, threadId: board.threadId, change },
                  }).then((result) => result._tag === "Success")
                }
                onAsk={(comment) => onAsk(board.threadId, board.title, comment)}
              />
            ))}
          </ul>
        )}
      </div>

      <div
        ref={keepClearOfWatch}
        className="shrink-0 border-t border-border px-3 py-2 text-2xs text-muted-foreground"
      >
        <OnMagicPath {...magicpath} />
      </div>
    </div>
  );
}

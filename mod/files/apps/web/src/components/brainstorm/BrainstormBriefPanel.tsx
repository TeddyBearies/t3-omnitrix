import type {
  BrainstormBrief,
  BrainstormBriefPatch,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { briefText } from "@t3tools/shared/brainstormBoard";
import { T, useGT } from "gt-react";
import { BotIcon, FolderPlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { Textarea } from "~/components/ui/textarea";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

type TextKey = Exclude<keyof BrainstormBrief, "files">;

/**
 * One part of the brief. It saves a moment after typing stops and when focus leaves, and takes
 * on what was saved elsewhere (by the AI, say) only while the user is not in it.
 */
function BriefField({
  label,
  placeholder,
  saved,
  onSave,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly saved: string;
  readonly onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(saved);
  const [editing, setEditing] = useState(false);
  if (saved !== seen) {
    setSeen(saved);
    if (!editing) setDraft(saved);
  }
  /** What was typed and not yet sent, so closing the panel does not lose it. */
  const unsent = useRef<{ readonly text: string; readonly send: (text: string) => void } | null>(
    null,
  );
  const timer = useRef<number | undefined>(undefined);
  const flush = () => {
    window.clearTimeout(timer.current);
    const pending = unsent.current;
    unsent.current = null;
    pending?.send(pending.text);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends what was typed if the field goes away first
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      unsent.current?.send(unsent.current.text);
      unsent.current = null;
    },
    [],
  );

  return (
    <label className="block space-y-1">
      <span className="text-2xs font-medium text-muted-foreground">{label}</span>
      <Textarea
        size="sm"
        value={draft}
        placeholder={placeholder}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          setEditing(false);
          if (unsent.current === null) setDraft(saved);
          flush();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          unsent.current = { text, send: onSave };
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(flush, 800);
        }}
      />
    </label>
  );
}

/** What is being made, in the user's words. It goes with every message and every hand-off. */
export function BrainstormBriefPanel({
  environmentId,
  projectId,
  threadId,
  title,
  brief,
  projectBrief,
  busy,
  onDraft,
  onAddFiles,
  onOpenProjectBrief,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** `null` is the project's brief. */
  readonly threadId: ThreadId | null;
  readonly title: string;
  readonly brief: BrainstormBrief;
  /** The project's brief, shown beside a chat's. */
  readonly projectBrief: BrainstormBrief | null;
  readonly busy: boolean;
  readonly onDraft: () => void;
  readonly onAddFiles: () => void;
  readonly onOpenProjectBrief: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const save = useAtomCommand(serverEnvironment.brainstormSaveBrief, { reportFailure: true });
  const patch = (change: BrainstormBriefPatch) =>
    void save({ environmentId, input: { projectId, threadId, title, patch: change } });
  const fields: ReadonlyArray<{ key: TextKey; label: string; placeholder: string }> = [
    {
      key: "what",
      label: gt("What we're making"),
      placeholder: gt("One or two lines is plenty."),
    },
    { key: "who", label: gt("Who it's for"), placeholder: gt("Who will use it, and where.") },
    { key: "must", label: gt("Must have"), placeholder: gt("One per line.") },
    { key: "avoid", label: gt("Avoid"), placeholder: gt("What it should not be.") },
    {
      key: "questions",
      label: gt("Open questions"),
      placeholder: gt("What you have not decided yet."),
    },
    { key: "notes", label: gt("Notes"), placeholder: gt("Anything else worth keeping.") },
  ];
  const fromProject = projectBrief === null ? "" : briefText(projectBrief);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {threadId === null ? gt("Project brief") : gt("Brief · {name}", { name: title })}
        </h2>
        <Button size="icon-xs" variant="ghost" aria-label={gt("Close the brief")} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto scrollbar-gutter-both p-3 pb-16">
        <Button size="xs" variant="outline" disabled={busy} onClick={onDraft}>
          <BotIcon />
          <T>Draft it from the chat</T>
        </Button>
        {fields.map((field) => (
          <BriefField
            key={field.key}
            label={field.label}
            placeholder={field.placeholder}
            saved={brief[field.key]}
            onSave={(text) => patch({ [field.key]: text })}
          />
        ))}

        <div className="space-y-1">
          <span className="text-2xs font-medium text-muted-foreground">
            <T>Files</T>
          </span>
          {brief.files.length > 0 ? (
            <ul className="space-y-1">
              {brief.files.map((file) => (
                <li
                  key={file}
                  className="flex items-center gap-1 rounded-md border border-border bg-muted/30 py-0.5 pr-0.5 pl-2"
                >
                  <Tooltip>
                    <TooltipTrigger render={<span className="min-w-0 flex-1 truncate text-2xs" />}>
                      {file.slice(file.lastIndexOf("/") + 1)}
                    </TooltipTrigger>
                    <TooltipPopup>{file}</TooltipPopup>
                  </Tooltip>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Remove {name}", { name: file })}
                    onClick={() => patch({ files: brief.files.filter((entry) => entry !== file) })}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <Button size="xs" variant="ghost" onClick={onAddFiles}>
            <FolderPlusIcon />
            <T>Add from the project or clips</T>
          </Button>
        </div>

        {threadId !== null ? (
          <details className="rounded-lg border border-border bg-muted/30 p-2 text-xs">
            <summary className="cursor-pointer text-2xs font-medium text-muted-foreground">
              <T>From the project</T>
            </summary>
            <p className="mt-1.5 whitespace-pre-wrap text-muted-foreground">
              {fromProject || <T>The project has no brief yet.</T>}
            </p>
            <Button className="mt-1.5" size="xs" variant="ghost" onClick={onOpenProjectBrief}>
              <T>Edit the project brief</T>
            </Button>
          </details>
        ) : null}
      </div>

      <div
        ref={keepClearOfWatch}
        className="shrink-0 border-t border-border px-3 py-2 text-2xs text-muted-foreground"
      >
        <T>Saves as you type and costs nothing. It goes with your messages and every hand-off.</T>
      </div>
    </div>
  );
}

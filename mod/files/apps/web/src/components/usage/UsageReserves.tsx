import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type ServerProviderUsageWindow,
  type ServerSettingsPatch,
  type UsageReserve,
} from "@t3tools/contracts";
import {
  type LimitAccount,
  remainingPercent,
  usageReserveDraft,
  usageReserveKey,
} from "@t3tools/shared/usageLimits";
import {
  CheckIcon,
  LockIcon,
  PlusIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  TrashIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { cn, randomUUID } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  usageReserveEntries,
  usageReserveEnvironmentsAtom,
  type UsageReserveReadOnlyReason,
} from "./usageReserveState";
import {
  clampReserve,
  reserveAfterKey,
  reserveFromPointer,
  reserveSentence,
} from "./usageReserveEditing";

const PRESET_LIMITS = [10, 20, 30, 50] as const;
const DRAG_SLOP_PX = 4;
const OPEN_EDITOR_EVENT = "t3:usage-reserve-open-editor";

export interface ReserveTarget {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly accountLabel: string;
  /** Percent of this account's window left, for telling the user what a limit would do. */
  readonly left: number;
  readonly rule: Omit<UsageReserve, "minimumRemaining" | "revision">;
}

export function reserveTargets(
  account: LimitAccount,
  bar: ServerProviderUsageWindow,
): readonly ReserveTarget[] {
  return (account.nativeTargets ?? []).flatMap(({ environmentId, provider }) => {
    const rule = usageReserveDraft(provider, bar);
    if (!rule) return [];
    return [
      {
        id: usageReserveKey(provider.instanceId, bar),
        environmentId,
        accountLabel: provider.displayName ?? account.displayName ?? provider.driver,
        left: remainingPercent(bar),
        rule,
      },
    ];
  });
}

const targetKey = (target: ReserveTarget) => JSON.stringify([target.environmentId, target.id]);

/** Finds a rule saved under a drifted Codex primary/secondary slot key so it self-heals on edit. */
function findDriftedCodexRule(
  rules: Readonly<Record<string, UsageReserve>>,
  target: ReserveTarget,
): { readonly key: string; readonly rule: UsageReserve } | undefined {
  const { windowId, windowKind, instanceId } = target.rule;
  if (windowId !== "primary" && windowId !== "secondary") return undefined;
  const altId = windowId === "primary" ? "secondary" : "primary";
  const altKey = usageReserveKey(instanceId, { id: altId, kind: windowKind });
  const altRule = rules[altKey];
  if (altRule && altRule.accountIdentity === target.rule.accountIdentity) {
    return { key: altKey, rule: altRule };
  }
  return undefined;
}

/**
 * The limit on one usage row, edited explicitly in place. Casual clicks on a bar never create a
 * phantom limit: the user clicks "+ Limit" / "Stop ≤ X%" or drags an existing amber handle.
 */
export function useReserveEditor(targets: readonly ReserveTarget[]) {
  const editorToken = useId();
  const environments = useAtomValue(usageReserveEnvironmentsAtom);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const multipleEnvironments = new Set(targets.map(({ environmentId }) => environmentId)).size > 1;
  const rows = targets.map((target) => {
    const environment = environments.find(
      ({ environmentId }) => environmentId === target.environmentId,
    );
    const exact = environment?.rules[target.id];
    const drifted =
      !exact && environment ? findDriftedCodexRule(environment.rules, target) : undefined;
    return {
      target,
      environment,
      current: exact ?? drifted?.rule,
      driftedKey: drifted?.key,
      key: targetKey(target),
      name:
        multipleEnvironments && environment
          ? `${target.accountLabel} · ${environment.label}`
          : target.accountLabel,
    };
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baseline, setBaseline] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  // After a partial failure, a retry covers only the environments that failed.
  const [retryKeys, setRetryKeys] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<EnvironmentId>>(() => new Set());
  const pending = useRef(false);
  const editRevisions = useRef(new Map<string, string>());
  const [handle, setHandle] = useState<HTMLElement | null>(null);
  const dragSession = useRef<{
    readonly track: HTMLElement;
    readonly startX: number;
    moved: boolean;
    readonly requireSlop: boolean;
  } | null>(null);
  const swallowClick = useRef(false);

  const editableRows = rows.filter(({ environment }) => environment?.editable);
  const chosen = editableRows.filter(({ key }) => retryKeys === null || retryKeys.has(key));
  const savedValues = [
    ...new Set(editableRows.flatMap(({ current }) => (current ? [current.minimumRemaining] : []))),
  ];
  const readOnlyValues = rows.flatMap(({ environment, current }) =>
    !environment?.editable && current ? [current.minimumRemaining] : [],
  );
  const saved = savedValues[0] ?? readOnlyValues[0] ?? 0;
  // Accounts with different limits, or some without one, are brought to one value by a save.
  const mixed =
    editableRows.length > 0 &&
    (savedValues.length > 1 ||
      (savedValues.length === 1 && editableRows.some((row) => !row.current)));
  const value = draft ?? saved;
  const dirty = draft !== null && (draft !== saved || mixed);
  const changed =
    draft !== null &&
    chosen.some(({ key, current }) => (current?.revision ?? null) !== (baseline.get(key) ?? null));
  const covered = chosen.length > 0 ? chosen : rows;
  const accounts = covered.map(({ name, target }) => ({ name, left: target.left }));
  const sentence = reserveSentence(value, accounts, !editing && draft === null);
  const readOnlyReason: UsageReserveReadOnlyReason | null =
    editableRows.length > 0
      ? null
      : (rows.find(({ environment }) => environment?.readOnlyReason)?.environment?.readOnlyReason ??
        "disconnected");

  // Keep only one clean inline editor open at a time when untouched.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    const onOtherOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ token?: string; targetId?: string }>).detail;
      if (detail?.targetId && targets.some((t) => t.id === detail.targetId)) {
        if (editableRows.length > 0 && !saving) {
          setEditing(true);
          if (draft === null) {
            setBaseline(
              new Map(editableRows.map(({ key, current }) => [key, current?.revision ?? null])),
            );
            setDraft(saved > 0 ? saved : 20);
          }
          setTimeout(() => handle?.focus({ preventScroll: true }), 40);
        }
        return;
      }
      if (detail?.token && detail.token !== editorToken && !dirtyRef.current) {
        setEditing(false);
        setDraft(null);
      }
    };
    window.addEventListener(OPEN_EDITOR_EVENT, onOtherOpen);
    return () => window.removeEventListener(OPEN_EDITOR_EVENT, onOtherOpen);
  }, [editorToken, targets, editableRows, saving, draft, saved, handle]);

  const cancel = () => {
    setEditing(false);
    setDraft(null);
    setFailed(new Set());
    setRetryKeys(null);
    setBaseline(new Map());
  };

  const openEditor = (initial?: number) => {
    if (editableRows.length === 0 || saving) return;
    window.dispatchEvent(new CustomEvent(OPEN_EDITOR_EVENT, { detail: { token: editorToken } }));
    setEditing(true);
    setFailed(new Set());
    setRetryKeys(null);
    if (draft === null) {
      setBaseline(
        new Map(editableRows.map(({ key, current }) => [key, current?.revision ?? null])),
      );
      setDraft(clampReserve(initial ?? (saved > 0 ? saved : 20)));
    }
  };

  const setValue = (next: number) => {
    if (editableRows.length === 0 || saving) return;
    if (!editing) {
      window.dispatchEvent(new CustomEvent(OPEN_EDITOR_EVENT, { detail: { token: editorToken } }));
      setEditing(true);
    }
    if (draft === null) {
      setBaseline(
        new Map(editableRows.map(({ key, current }) => [key, current?.revision ?? null])),
      );
    }
    setDraft(clampReserve(next));
  };

  async function commit(nextValue: number, explicitBaseline?: ReadonlyMap<string, string | null>) {
    if (pending.current) return;
    const remove = nextValue === 0;
    const base =
      explicitBaseline ??
      (baseline.size > 0
        ? baseline
        : new Map(editableRows.map(({ key, current }) => [key, current?.revision ?? null])));
    const saving_ = remove ? chosen.filter(({ current }) => current !== undefined) : chosen;
    if (saving_.length === 0) {
      cancel();
      return;
    }
    pending.current = true;
    setSaving(true);
    const changes = new Map<EnvironmentId, NonNullable<ServerSettingsPatch["usageReserveEdits"]>>();
    for (const { target, key, driftedKey, current } of saving_) {
      const previous = changes.get(target.environmentId) ?? {};
      const expectedRevision = driftedKey ? null : (base.get(key) ?? null);
      const editKey = JSON.stringify([key, expectedRevision, nextValue]);
      const revision = editRevisions.current.get(editKey) ?? randomUUID();
      editRevisions.current.set(editKey, revision);
      const nextPatch: NonNullable<ServerSettingsPatch["usageReserveEdits"]> = {
        ...previous,
        ...(driftedKey && current
          ? { [driftedKey]: { expectedRevision: current.revision, value: null } }
          : {}),
        ...(!driftedKey || !remove
          ? {
              [target.id]: {
                expectedRevision,
                value: remove ? null : { ...target.rule, minimumRemaining: nextValue, revision },
              },
            }
          : {}),
      };
      changes.set(target.environmentId, nextPatch);
    }
    const results = await Promise.allSettled(
      [...changes].map(async ([environmentId, usageReserveEdits]) => {
        const result = await updateSettings({
          environmentId,
          input: { patch: { usageReserveEdits } },
        });
        return result._tag === "Success";
      }),
    );
    const failures = new Set(
      [...changes.keys()].filter((_, index) => {
        const result = results[index];
        return result?.status !== "fulfilled" || !result.value;
      }),
    );
    pending.current = false;
    setSaving(false);
    if (failures.size === 0) {
      cancel();
      return;
    }
    setEditing(true);
    setDraft(nextValue);
    setFailed(failures);
    setRetryKeys(
      new Set(
        saving_.filter(({ target }) => failures.has(target.environmentId)).map(({ key }) => key),
      ),
    );
  }

  async function save() {
    if (pending.current || draft === null || changed || !dirty) return;
    await commit(draft);
  }

  async function removeLimit() {
    if (pending.current || editableRows.length === 0 || saving) return;
    const freshBaseline = new Map(
      editableRows.map(({ key, current }) => [key, current?.revision ?? null]),
    );
    setBaseline(freshBaseline);
    await commit(0, freshBaseline);
  }

  // Pointer input: while editing, drag anywhere on the bar; while resting, only the amber handle
  // drags (with a 4px slop so a tap opens the editor cleanly without jittering the value).
  const pointerDown = (
    event: PointerEvent<HTMLElement>,
    track: HTMLElement,
    options?: { readonly requireSlop?: boolean },
  ) => {
    if (editableRows.length === 0 || saving || event.button !== 0) return false;
    const requireSlop = Boolean(options?.requireSlop && !editing);
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragSession.current = {
      track,
      startX: event.clientX,
      moved: !requireSlop,
      requireSlop,
    };
    swallowClick.current = true;
    if (!requireSlop) {
      setDragging(true);
      setValue(reserveFromPointer(event.clientX, track.getBoundingClientRect()));
    }
    handle?.focus({ preventScroll: true });
    return true;
  };
  const pointerMove = (event: PointerEvent<HTMLElement>) => {
    const session = dragSession.current;
    if (!session) return;
    if (!session.moved) {
      if (Math.abs(event.clientX - session.startX) < DRAG_SLOP_PX) return;
      session.moved = true;
      setDragging(true);
    }
    setValue(reserveFromPointer(event.clientX, session.track.getBoundingClientRect()));
  };
  const pointerEnd = (event: PointerEvent<HTMLElement>) => {
    const session = dragSession.current;
    if (!session) return;
    dragSession.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    // A tap (no drag slop crossed) on an existing amber handle opens the inline editor cleanly.
    if (session.requireSlop && !session.moved) {
      openEditor(saved > 0 ? saved : 20);
    }
    setTimeout(() => {
      swallowClick.current = false;
    }, 0);
  };
  const swallowDragClick = (event: { stopPropagation: () => void; preventDefault: () => void }) => {
    if (!swallowClick.current) return;
    event.stopPropagation();
    event.preventDefault();
  };

  return {
    rows,
    targets,
    hasTargets: targets.length > 0,
    editable: editableRows.length > 0,
    readOnlyReason,
    editing,
    saved,
    mixed,
    draft,
    value,
    dirty,
    changed,
    saving,
    failed,
    failedNames: rows
      .filter(({ target }) => failed.has(target.environmentId))
      .map(({ name }) => name),
    dragging,
    sentence,
    setHandle,
    openEditor,
    setValue,
    cancel,
    save,
    removeLimit,
    pointerDown,
    pointerMove,
    pointerEnd,
    swallowDragClick,
  };
}

export type ReserveEditor = ReturnType<typeof useReserveEditor>;

/** Explicit trigger button on each usage row header: "+ Limit" when off, "Stop ≤ X%" when set. */
export function ReserveLimitTrigger({ editor }: { readonly editor: ReserveEditor }) {
  const gt = useGT();
  if (!editor.hasTargets) return null;
  const active = editor.saved > 0;
  const holding = active && editor.sentence.kind === "holding";
  const label = editor.editing
    ? gt("Editing ({value}%)", { value: editor.value })
    : holding
      ? gt("Paused ≤ {value}%", { value: editor.saved })
      : active
        ? gt("Stop ≤ {value}%", { value: editor.saved })
        : gt("Limit");
  return (
    <button
      type="button"
      data-reserve-trigger
      disabled={!editor.editable || editor.saving}
      onClick={() => {
        if (editor.editing && !editor.dirty) editor.cancel();
        else editor.openEditor();
      }}
      title={
        !editor.editable && editor.readOnlyReason
          ? readOnlyText(editor.readOnlyReason, gt)
          : active
            ? gt("Adjust or remove usage limit")
            : gt("Set a minimum remaining quota floor")
      }
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-2xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active || editor.editing
          ? "border-warning/45 bg-warning/12 text-warning hover:bg-warning/20"
          : "border-border/70 bg-muted/40 text-muted-foreground hover:border-warning/45 hover:bg-warning/10 hover:text-warning",
        (!editor.editable || editor.saving) && "cursor-not-allowed opacity-50",
      )}
    >
      {!active && !editor.editing ? <PlusIcon className="size-3" aria-hidden /> : null}
      {holding ? <ShieldAlertIcon className="size-3" aria-hidden /> : null}
      <span className="tabular-nums">{label}</span>
    </button>
  );
}

/** The held-back part of a bar: the lowest `value`% of the quota, which new work will not use. */
export function ReserveHeld({
  editor,
  left,
}: {
  readonly editor: ReserveEditor;
  readonly left: number;
}) {
  const held = Math.min(editor.value, left);
  if (held <= 0) return null;
  return (
    <div
      aria-hidden
      data-reserve-held
      className={cn(
        "absolute inset-y-0 left-0",
        !editor.dragging &&
          "transition-[width] duration-150 ease-out motion-reduce:transition-none",
      )}
      style={{
        width: `${held}%`,
        backgroundColor: "color-mix(in srgb, var(--color-warning) 22%, transparent)",
        backgroundImage: `repeating-linear-gradient(135deg, var(--color-warning) 0 1.5px, transparent 1.5px 5px)`,
      }}
    />
  );
}

/**
 * The amber limit handle on a usage bar. Hidden completely when no limit is set and not editing
 * (no phantom gray knob on clean bars).
 */
export function ReserveHandle({
  editor,
  primary,
  label,
}: {
  readonly editor: ReserveEditor;
  readonly primary: boolean;
  readonly label: string;
}) {
  const gt = useGT();
  const { value, editable, dragging, editing, setHandle } = editor;
  if (value <= 0 && !editing) return null;
  const text = value > 0 ? gt("Stop new work at {value}% left", { value }) : gt("No limit");
  const common = cn(
    "absolute top-1/2 h-[calc(100%+6px)] w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background/80 bg-warning shadow-sm outline-none",
    "touch-none",
    editable ? "pointer-events-auto cursor-ew-resize" : "pointer-events-none opacity-50",
    !dragging &&
      "transition-[left,background-color] duration-150 ease-out motion-reduce:transition-none",
  );
  const style = { left: `clamp(5px, ${value}%, calc(100% - 5px))` };
  if (!primary) return <span aria-hidden className={common} style={style} />;
  return (
    <span
      ref={setHandle}
      role="slider"
      tabIndex={editable ? 0 : -1}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={text}
      aria-disabled={!editable}
      className={cn(
        common,
        "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
      style={style}
      onPointerDown={(event) => {
        const track = event.currentTarget.parentElement;
        if (track) editor.pointerDown(event, track, { requireSlop: true });
      }}
      onPointerMove={(event) => editor.pointerMove(event)}
      onPointerUp={(event) => editor.pointerEnd(event)}
      onPointerCancel={(event) => editor.pointerEnd(event)}
      onKeyDown={(event) => {
        if (!editable) return;
        if (event.key === "Escape") {
          event.preventDefault();
          editor.cancel();
          return;
        }
        if (event.key === "Enter" && editor.dirty && !editor.changed) {
          event.preventDefault();
          void editor.save();
          return;
        }
        const next = reserveAfterKey(event.key, event.shiftKey, value);
        if (next === null) return;
        event.preventDefault();
        editor.setValue(next);
      }}
    >
      {editing || dragging ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 rounded-md border border-warning/40 bg-background/95 px-1.5 py-0.5 text-3xs font-semibold whitespace-nowrap text-warning tabular-nums shadow-sm"
        >
          {value}%
        </span>
      ) : null}
    </span>
  );
}

/** Opens and closes its content with the app's grid-rows slide; hidden content cannot be focused. */
function Collapse({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
  return (
    <div
      inert={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

function readOnlyText(reason: UsageReserveReadOnlyReason, gt: (message: string) => string): string {
  switch (reason) {
    case "disconnected":
      return gt("This environment is disconnected.");
    case "unsupported":
      return gt("This server does not support usage limits yet.");
    case "permission":
      return gt("You do not have permission to change limits here.");
    case "loading":
      return gt("Limit settings are still loading.");
  }
}

/** Inline presets + consequence readout + Save/Remove/Cancel that slide in when editing a bar. */
export function ReserveEditorPanel({ editor }: { readonly editor: ReserveEditor }) {
  const gt = useGT();
  const { sentence, rows } = editor;
  if (!editor.hasTargets) return null;
  const nameList = (names: readonly string[]) => names.join(", ");
  const text = (() => {
    switch (sentence.kind) {
      case "none":
        return gt("No limit. New work can use everything.");
      case "pauses":
        return sentence.usable === null
          ? gt("Pauses new work at {value}% left on each account.", { value: sentence.value })
          : gt("Pauses new work at {value}% left · {usable}% still usable.", {
              value: sentence.value,
              usable: sentence.usable,
            });
      case "pausesNow":
        return sentence.names.length > 0
          ? gt("Saving pauses new work now on {names} ({left}% left).", {
              names: nameList(sentence.names),
              left: sentence.left,
            })
          : gt("Saving pauses new work now ({left}% left).", { left: sentence.left });
      case "holding": {
        // The rule is inclusive (exactly at the floor pauses too), so say which case this is
        // instead of hedging with "at or below" when the number is plainly under the floor.
        const values = { left: sentence.left, value: sentence.value };
        const reached = sentence.left === sentence.value;
        if (sentence.names.length > 0) {
          const names = nameList(sentence.names);
          return reached
            ? gt("Paused on {names}: {left}% left has reached your {value}% floor.", {
                names,
                ...values,
              })
            : gt("Paused on {names}: {left}% left is below your {value}% floor.", {
                names,
                ...values,
              });
        }
        return reached
          ? gt("Paused: {left}% left has reached your {value}% floor.", values)
          : gt("Paused: {left}% left is below your {value}% floor.", values);
      }
    }
  })();
  const warn = sentence.kind === "pausesNow" || sentence.kind === "holding";
  const showPassiveHold = !editor.editing && editor.saved > 0 && sentence.kind === "holding";
  const showEditor = editor.editing || editor.changed || editor.failed.size > 0;
  const remove = editor.draft === 0;
  const retry = editor.failed.size > 0;
  return (
    <div className="flex flex-col">
      {showPassiveHold ? (
        <p role="status" data-reserve-sentence className="pt-2 text-xs text-warning">
          {text}
        </p>
      ) : null}
      <Collapse open={showEditor}>
        <div className="flex flex-col gap-2.5 pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-1"
              role="group"
              aria-label={gt("Preset limits")}
            >
              {PRESET_LIMITS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={!editor.editable || editor.saving}
                  onClick={() => editor.setValue(preset)}
                  className={cn(
                    "h-6 rounded-full border px-2.5 text-2xs font-semibold tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    editor.value === preset
                      ? "border-warning/65 bg-warning/20 text-warning"
                      : "border-border/70 bg-muted/40 text-muted-foreground hover:border-warning/45 hover:text-warning",
                  )}
                >
                  {preset}%
                </button>
              ))}
            </div>
            <p
              role="status"
              data-reserve-sentence
              className={cn("text-xs", warn ? "text-warning" : "text-muted-foreground")}
            >
              {text}
            </p>
          </div>
          {rows.length > 1 ? (
            <p className="text-xs text-muted-foreground">
              {gt("Applies to {count} accounts: {names}", {
                count: rows.length,
                names: nameList(rows.map(({ name }) => name)),
              })}
            </p>
          ) : null}
          {!editor.editable && editor.readOnlyReason ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <LockIcon className="size-3 shrink-0" aria-hidden />
              {readOnlyText(editor.readOnlyReason, gt)}
            </p>
          ) : null}
          {editor.changed ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-warning" role="status">
              <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
              <span>
                <T>The limit changed while you were editing.</T>
              </span>
              <Button size="xs" variant="outline" onClick={editor.cancel}>
                <T>Use current limit</T>
              </Button>
            </div>
          ) : null}
          {retry ? (
            <p className="flex items-center gap-1.5 text-xs text-destructive" role="alert">
              <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
              {gt("Could not save the limit for {names}.", { names: nameList(editor.failedNames) })}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            {editor.saved > 0 && !remove ? (
              <Button
                size="xs"
                variant="outline"
                className="me-auto border-destructive/30 text-destructive hover:bg-destructive/10"
                disabled={editor.saving || !editor.editable}
                onClick={() => void editor.removeLimit()}
              >
                <TrashIcon aria-hidden />
                <T>Remove</T>
              </Button>
            ) : null}
            <Button size="xs" variant="outline" disabled={editor.saving} onClick={editor.cancel}>
              <XIcon aria-hidden />
              <T>Cancel</T>
            </Button>
            <Button
              size="xs"
              disabled={editor.saving || editor.changed || !editor.dirty}
              onClick={() => void editor.save()}
            >
              {retry ? (
                <RotateCcwIcon aria-hidden />
              ) : remove ? (
                <TrashIcon aria-hidden />
              ) : (
                <CheckIcon aria-hidden />
              )}
              {editor.saving
                ? gt("Saving…")
                : retry
                  ? gt("Retry")
                  : remove
                    ? gt("Remove limit")
                    : gt("Save")}
            </Button>
          </div>
        </div>
      </Collapse>
    </div>
  );
}

/** Scrolls to the usage bar whose limit has this id, opens its inline editor, and focuses it. */
export function scrollToUsageReserve(id: string, options?: { readonly open?: boolean }): boolean {
  const row = [...document.querySelectorAll<HTMLElement>("[data-usage-reserve-ids]")].find(
    (element) => {
      try {
        const ids: unknown = JSON.parse(element.dataset.usageReserveIds ?? "[]");
        return Array.isArray(ids) && ids.includes(id);
      } catch {
        return false;
      }
    },
  );
  if (!row) return false;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  row.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  if (options?.open !== false) {
    window.dispatchEvent(new CustomEvent(OPEN_EDITOR_EVENT, { detail: { targetId: id } }));
  } else {
    row.querySelector<HTMLElement>('[role="slider"]')?.focus({ preventScroll: true });
  }
  return true;
}

interface RemovedRuleUndo {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly rule: UsageReserve;
  readonly label: string;
}

/** Compact Usage Guardrails chip strip rendered below the KPI cards (hidden when empty). */
export function ActiveUsageReserves({ now }: { readonly now: number }) {
  const gt = useGT();
  const environments = useAtomValue(usageReserveEnvironmentsAtom);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [failedId, setFailedId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [undoItem, setUndoItem] = useState<RemovedRuleUndo | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  const active = usageReserveEntries(environments, now);
  if (active.length === 0 && !undoItem) return null;

  const showEnvironment = environments.length > 1;
  const editableActive = active.filter(({ environment }) => environment.editable);

  const removeOne = async (
    environmentId: EnvironmentId,
    id: string,
    rule: UsageReserve,
    label: string,
  ) => {
    const key = JSON.stringify([environmentId, id]);
    setFailedId(null);
    setBusyKey(key);
    const result = await updateSettings({
      environmentId,
      input: {
        patch: { usageReserveEdits: { [id]: { expectedRevision: rule.revision, value: null } } },
      },
    });
    setBusyKey(null);
    if (result._tag !== "Success") {
      setFailedId(key);
      return;
    }
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    setUndoItem({ environmentId, id, rule, label });
    undoTimerRef.current = window.setTimeout(() => setUndoItem(null), 6500);
  };

  const undoRemove = async () => {
    if (!undoItem) return;
    const item = undoItem;
    setUndoItem(null);
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    await updateSettings({
      environmentId: item.environmentId,
      input: {
        patch: {
          usageReserveEdits: {
            [item.id]: {
              expectedRevision: null,
              value: { ...item.rule, revision: randomUUID() },
            },
          },
        },
      },
    });
  };

  const clearAll = async () => {
    if (clearingAll || editableActive.length === 0) return;
    setClearingAll(true);
    setFailedId(null);
    const byEnv = new Map<EnvironmentId, NonNullable<ServerSettingsPatch["usageReserveEdits"]>>();
    for (const { environment, id, rule } of editableActive) {
      const prev = byEnv.get(environment.environmentId) ?? {};
      byEnv.set(environment.environmentId, {
        ...prev,
        [id]: { expectedRevision: rule.revision, value: null },
      });
    }
    await Promise.allSettled(
      [...byEnv].map(([environmentId, usageReserveEdits]) =>
        updateSettings({ environmentId, input: { patch: { usageReserveEdits } } }),
      ),
    );
    setClearingAll(false);
    setUndoItem(null);
  };

  return (
    <section
      className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card/50 px-3.5 py-2.5"
      id="active-usage-limits"
    >
      {active.length > 0 ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                <T>Usage guardrails</T>
              </h3>
              <span className="rounded-full bg-warning/15 px-1.5 py-0.5 text-3xs font-semibold text-warning tabular-nums">
                {active.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {undoItem ? (
                <button
                  type="button"
                  onClick={() => void undoRemove()}
                  className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-2xs font-semibold text-emerald-400 transition-colors hover:bg-emerald-500/25"
                >
                  {gt("Undo ({label})", { label: undoItem.label })}
                </button>
              ) : null}
              {editableActive.length >= 2 ? (
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => void clearAll()}
                  className="rounded-md px-1.5 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                >
                  {clearingAll ? gt("Clearing…") : gt("Clear all")}
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {active.map(({ environment, id, rule, provider, status }) => {
              const key = JSON.stringify([environment.environmentId, id]);
              const providerName = provider?.displayName ?? rule.instanceId;
              const chipTitle = showEnvironment
                ? `${providerName} · ${rule.label} (${environment.label})`
                : `${providerName} · ${rule.label}`;
              const isDanger = status === "orphaned" || status === "accountChanged";
              const isBlocked = status === "blocked";
              const isWaiting = status === "waiting";
              const badge =
                status === "orphaned"
                  ? gt("Orphaned")
                  : status === "accountChanged"
                    ? gt("Account changed")
                    : isBlocked
                      ? gt("Paused ≤ {percent}%", { percent: rule.minimumRemaining })
                      : isWaiting
                        ? gt("Syncing · ≤ {percent}%", { percent: rule.minimumRemaining })
                        : gt("≤ {percent}%", { percent: rule.minimumRemaining });
              return (
                <div
                  key={key}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border pr-1 pl-2.5 text-xs transition-colors",
                    isDanger
                      ? "border-destructive/40 bg-destructive/8"
                      : isBlocked
                        ? "border-warning/50 bg-warning/12"
                        : "border-border/70 bg-muted/35 hover:border-warning/40",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (!scrollToUsageReserve(id, { open: true }) && environment.editable) {
                        void removeOne(environment.environmentId, id, rule, chipTitle);
                      }
                    }}
                    title={
                      isDanger
                        ? gt("This quota window is no longer active — click × to remove")
                        : gt("Jump to bar and edit limit")
                    }
                    className="inline-flex min-w-0 items-center gap-1.5 text-left outline-none"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        isDanger
                          ? "bg-destructive"
                          : isBlocked || isWaiting
                            ? "bg-warning"
                            : "bg-emerald-400",
                      )}
                    />
                    <span className="max-w-52 truncate font-medium text-foreground">
                      {chipTitle}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-3xs font-semibold tabular-nums",
                        isDanger
                          ? "bg-destructive/15 text-destructive"
                          : "bg-warning/15 text-warning",
                      )}
                    >
                      {badge}
                    </span>
                  </button>
                  {environment.editable ? (
                    <button
                      type="button"
                      disabled={busyKey === key}
                      aria-label={gt("Remove {label} limit", { label: chipTitle })}
                      title={gt("Remove limit")}
                      onClick={(event) => {
                        event.stopPropagation();
                        void removeOne(environment.environmentId, id, rule, chipTitle);
                      }}
                      className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground disabled:opacity-40"
                    >
                      <XIcon className="size-3" aria-hidden />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          {failedId ? (
            <p className="text-xs text-destructive" role="alert">
              <T>Could not remove the limit. Try again.</T>
            </p>
          ) : null}
        </>
      ) : undoItem ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{gt("Removed {label} limit.", { label: undoItem.label })}</span>
          <button
            type="button"
            onClick={() => void undoRemove()}
            className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-2xs font-semibold text-emerald-400 transition-colors hover:bg-emerald-500/25"
          >
            <T>Undo</T>
          </button>
        </div>
      ) : null}
    </section>
  );
}

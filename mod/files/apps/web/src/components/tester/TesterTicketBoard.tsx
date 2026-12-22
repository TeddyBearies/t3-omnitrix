import type {
  BugTicket,
  TesterExportFormat,
  TesterExportResult,
  TesterFixDestination,
  TesterRun,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArchiveIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  RotateCcwIcon,
  SendIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export interface TesterTicketBoardProps {
  readonly run: TesterRun | null;
  readonly busy: boolean;
  readonly onInspectStep: (seq: number) => void;
  readonly onDismissTickets: (ticketIds: ReadonlyArray<string>) => void;
  readonly onReopenTickets: (ticketIds: ReadonlyArray<string>) => void;
  readonly onSaveNote: (ticketId: string, note: string) => void;
  readonly onHandoff: (input: {
    readonly ticketIds: ReadonlyArray<string>;
    readonly mode: "handoff" | "handoff-and-retest";
    readonly destination: TesterFixDestination;
    readonly note: string;
  }) => Promise<void>;
  readonly onCancelCountdown: () => void;
  readonly onSwitchCountdownToReview: () => void;
  readonly onExportRegression: (
    format: TesterExportFormat,
    ticketIds: ReadonlyArray<string>,
    writeToWorkspace: boolean,
  ) => Promise<TesterExportResult | null>;
  readonly onExportArtifacts: () => Promise<void>;
  readonly onOpenWorkspaceFile?: ((relativePath: string) => void) | undefined;
}

const SEVERITY_BADGE = {
  blocker: "border-rose-500/40 bg-rose-500/15 text-rose-400",
  high: "border-orange-500/40 bg-orange-500/15 text-orange-400",
  medium: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  low: "border-sky-500/40 bg-sky-500/15 text-sky-400",
} as const;

export function TesterTicketBoard(props: TesterTicketBoardProps) {
  const gt = useGT();
  const { run, busy } = props;
  const tickets = run?.tickets ?? [];

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showSetupFlake, setShowSetupFlake] = useState(false);
  const [showFixed, setShowFixed] = useState(true);
  const [showDismissed, setShowDismissed] = useState(false);

  // Figma-style Handoff Preview modal state
  const [handoffModal, setHandoffModal] = useState<{
    readonly mode: "handoff" | "handoff-and-retest";
    readonly ticketIds: ReadonlyArray<string>;
  } | null>(null);
  const [handoffDest, setHandoffDest] = useState<TesterFixDestination>(
    run?.setup.fixDestination ?? "active-thread",
  );
  const [handoffNote, setHandoffNote] = useState("");
  const openHandoffModal = (
    mode: "handoff" | "handoff-and-retest",
    ticketIds: ReadonlyArray<string>,
  ) => {
    setHandoffDest(run?.setup.fixDestination ?? "active-thread");
    setHandoffModal({ mode, ticketIds });
  };

  // Regression Export modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<TesterExportFormat>("playwright");
  const [exportPreview, setExportPreview] = useState<TesterExportResult | null>(null);

  // Countdown tick for 5-second interruptible Auto Mode banner
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!run?.autoCountdown) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [run?.autoCountdown]);

  // Group tickets cleanly per plan §3.C
  const groups = useMemo(() => {
    const confirmed: BugTicket[] = [];
    const visualUx: BugTicket[] = [];
    const setupFlake: BugTicket[] = [];
    const fixed: BugTicket[] = [];
    const dismissed: BugTicket[] = [];

    for (const t of tickets) {
      if (t.status === "dismissed") dismissed.push(t);
      else if (t.status === "fixed") fixed.push(t);
      else if (t.category === "setup_flake") setupFlake.push(t);
      else if (t.category === "visual_ux") visualUx.push(t);
      else confirmed.push(t);
    }
    return { confirmed, visualUx, setupFlake, fixed, dismissed };
  }, [tickets]);

  // Auto-select ONLY newly arrived confirmed defects without wiping manual unselections
  const seenConfirmedRef = useRef<Set<string>>(new Set());
  const prevRunIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevRunIdRef.current !== (run?.id ?? null)) {
      prevRunIdRef.current = run?.id ?? null;
      seenConfirmedRef.current = new Set(groups.confirmed.map((t) => t.id));
      setSelectedIds(new Set(groups.confirmed.map((t) => t.id)));
      return;
    }
    const newlyConfirmed = groups.confirmed.filter((t) => !seenConfirmedRef.current.has(t.id));
    if (newlyConfirmed.length > 0) {
      for (const t of newlyConfirmed) seenConfirmedRef.current.add(t.id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const t of newlyConfirmed) next.add(t.id);
        return next;
      });
    }
  }, [run?.id, groups.confirmed]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const queuedCount = tickets.filter((t) => t.queuedForNextLoop).length;
  const countdownRemaining = run?.autoCountdown
    ? Math.max(0, Math.ceil((run.autoCountdown.endsAt - now) / 1000))
    : 0;

  if (!run) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-muted-foreground">
        {gt("Findings from each run are deduplicated into reviewable bug tickets here.")}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 5-second interruptible Auto Mode countdown toast */}
      {run.autoCountdown ? (
        <div className="border-b border-amber-500/40 bg-amber-500/12 px-2.5 py-2 text-xs">
          <div className="font-semibold text-amber-300">
            {gt("Shipping")} {run.autoCountdown.ticketIds.length} {gt("confirmed bug(s) in")}{" "}
            {countdownRemaining}s…
          </div>
          {run.autoCountdown.queuedTicketIds.length > 0 ? (
            <div className="mt-0.5 text-[10.5px] text-amber-200/80">
              {run.autoCountdown.queuedTicketIds.length} {gt("lower-priority queued for next loop")}
            </div>
          ) : null}
          <div className="mt-1.5 flex gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={props.onSwitchCountdownToReview}
              className="h-6 text-[10.5px]"
            >
              {gt("Review Instead")}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={props.onCancelCountdown}
              className="h-6 text-[10.5px] text-rose-400"
            >
              {gt("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Explicit Auto Batch Cap overflow banner */}
      {queuedCount > 0 && !run.autoCountdown ? (
        <div className="border-b border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          {gt("Batch cap:")} {run.setup.batchCapPerLoop}/{gt("loop")} ·{" "}
          <strong className="text-foreground">
            {queuedCount} {gt("queued for next loop")}
          </strong>
        </div>
      ) : null}

      {/* Scrollable grouped ticket list */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5">
        {tickets.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border p-5 text-center">
            <CheckCircle2Icon className="size-5 text-emerald-500" />
            <div className="text-xs font-semibold text-foreground">
              {run.outcome === "no_findings"
                ? gt("No issues found in this run")
                : run.outcome === "passed"
                  ? gt("All checks passed cleanly")
                  : gt("No findings yet")}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {gt("Draft defects appear live as soon as assertions or diagnostics trigger.")}
            </p>
          </div>
        ) : null}

        {/* Group 1: Confirmed Defects */}
        {groups.confirmed.length > 0 ? (
          <TicketGroupSection
            title={`${gt("Confirmed defects")} (${groups.confirmed.length})`}
            tone="rose"
          >
            {groups.confirmed.map((ticket) => (
              <TicketCard
                key={ticket.id}
                ticket={ticket}
                checked={selectedIds.has(ticket.id)}
                expanded={expandedId === ticket.id}
                onToggleCheck={() => toggleSelect(ticket.id)}
                onToggleExpand={() =>
                  setExpandedId(expandedId === ticket.id ? null : ticket.id)
                }
                onInspectStep={props.onInspectStep}
                onQuickFix={() => openHandoffModal("handoff", [ticket.id])}
                onDismiss={() => props.onDismissTickets([ticket.id])}
                onSaveNote={(note) => props.onSaveNote(ticket.id, note)}
                onOpenWorkspaceFile={props.onOpenWorkspaceFile}
              />
            ))}
          </TicketGroupSection>
        ) : null}

        {/* Group 2: Visual / UX Suggestions */}
        {groups.visualUx.length > 0 ? (
          <TicketGroupSection
            title={`${gt("Visual / UX suggestions")} (${groups.visualUx.length})`}
            tone="amber"
          >
            {groups.visualUx.map((ticket) => (
              <TicketCard
                key={ticket.id}
                ticket={ticket}
                checked={selectedIds.has(ticket.id)}
                expanded={expandedId === ticket.id}
                onToggleCheck={() => toggleSelect(ticket.id)}
                onToggleExpand={() =>
                  setExpandedId(expandedId === ticket.id ? null : ticket.id)
                }
                onInspectStep={props.onInspectStep}
                onQuickFix={() => openHandoffModal("handoff", [ticket.id])}
                onDismiss={() => props.onDismissTickets([ticket.id])}
                onSaveNote={(note) => props.onSaveNote(ticket.id, note)}
                onOpenWorkspaceFile={props.onOpenWorkspaceFile}
              />
            ))}
          </TicketGroupSection>
        ) : null}

        {/* Group 3: Setup / Flake (collapsed by default, never auto-dispatched) */}
        {groups.setupFlake.length > 0 ? (
          <div>
            <button
              type="button"
              onClick={() => setShowSetupFlake((v) => !v)}
              className="flex w-full items-center gap-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
            >
              {showSetupFlake ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              {gt("Setup / Flake")} ({groups.setupFlake.length}) ·{" "}
              <span className="font-normal">{gt("Never auto-dispatched")}</span>
            </button>
            {showSetupFlake ? (
              <div className="mt-1.5 space-y-1.5">
                {groups.setupFlake.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    checked={selectedIds.has(ticket.id)}
                    expanded={expandedId === ticket.id}
                    onToggleCheck={() => toggleSelect(ticket.id)}
                    onToggleExpand={() =>
                      setExpandedId(expandedId === ticket.id ? null : ticket.id)
                    }
                    onInspectStep={props.onInspectStep}
                    onQuickFix={() => openHandoffModal("handoff", [ticket.id])}
                    onDismiss={() => props.onDismissTickets([ticket.id])}
                    onSaveNote={(note) => props.onSaveNote(ticket.id, note)}
                    onOpenWorkspaceFile={props.onOpenWorkspaceFile}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Group 4: Verified Fixed */}
        {groups.fixed.length > 0 ? (
          <div>
            <button
              type="button"
              onClick={() => setShowFixed((v) => !v)}
              className="flex w-full items-center gap-1 text-[11px] font-semibold text-emerald-400"
            >
              {showFixed ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              {gt("Fixed in this session")} ({groups.fixed.length})
            </button>
            {showFixed ? (
              <div className="mt-1.5 space-y-1">
                {groups.fixed.map((ticket) => (
                  <div
                    key={ticket.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CheckCircle2Icon className="size-3.5 shrink-0 text-emerald-500" />
                      <span className="truncate text-emerald-300 line-through">
                        {ticket.title}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-emerald-400">
                      {gt("Verified")}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Group 5: Dismissed (with 1-click Reopen undo) */}
        {groups.dismissed.length > 0 ? (
          <div>
            <button
              type="button"
              onClick={() => setShowDismissed((v) => !v)}
              className="flex w-full items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              {showDismissed ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              {gt("Dismissed")} ({groups.dismissed.length})
            </button>
            {showDismissed ? (
              <div className="mt-1.5 space-y-1">
                {groups.dismissed.map((ticket) => (
                  <div
                    key={ticket.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-[11px] text-muted-foreground"
                  >
                    <span className="truncate">{ticket.title}</span>
                    <button
                      type="button"
                      onClick={() => props.onReopenTickets([ticket.id])}
                      className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-foreground hover:text-emerald-400"
                    >
                      <RotateCcwIcon className="size-3" />
                      {gt("Undo")}
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Sticky Selection & Handoff Footer */}
      <div className="shrink-0 space-y-1.5 border-t border-border/80 bg-card/95 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="default"
            disabled={busy || selectedIds.size === 0}
            onClick={() => openHandoffModal("handoff", [...selectedIds])}
            className="flex-1 gap-1 text-[11px]"
          >
            <SendIcon className="size-3" />
            {gt("Fix Selected")} ({selectedIds.size})
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busy || groups.confirmed.length === 0}
            onClick={() =>
              openHandoffModal(
                "handoff-and-retest",
                selectedIds.size > 0
                  ? [...selectedIds]
                  : groups.confirmed.map((t) => t.id),
              )
            }
            className="gap-1 text-[11px]"
          >
            <SparklesIcon className="size-3 text-emerald-400" />
            {gt("Fix & Re-test")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={busy || (groups.fixed.length === 0 && groups.confirmed.length === 0)}
            onClick={async () => {
              setExportModalOpen(true);
              const ids =
                groups.fixed.length > 0
                  ? groups.fixed.map((t) => t.id)
                  : [...selectedIds];
              const preview = await props.onExportRegression(exportFormat, ids, false);
              setExportPreview(preview);
            }}
            className="h-6 gap-1 px-1.5 text-[10.5px] text-muted-foreground hover:text-foreground"
          >
            <DownloadIcon className="size-3" />
            {groups.fixed.length > 0
              ? `${gt("Save")} ${groups.fixed.length} ${gt("Fixed as Tests")}`
              : gt("Export Regression Test")}
          </Button>

          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void props.onExportArtifacts()}
            className="h-6 gap-1 px-1.5 text-[10.5px] text-muted-foreground hover:text-foreground"
          >
            <ArchiveIcon className="size-3" />
            {gt("Export Artifacts")}
          </Button>
        </div>
      </div>

      {/* Figma-style Review-Mode Handoff Preview Modal */}
      {handoffModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={gt("Review bug handoff")}
        >
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {handoffModal.mode === "handoff-and-retest"
                  ? gt("Send to coding agent & re-test")
                  : gt("Send bug tickets to coding agent")}
              </h3>
              <button
                type="button"
                aria-label={gt("Close")}
                onClick={() => setHandoffModal(null)}
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2.5 text-xs">
              <div>
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                  {gt("Selected tickets")} ({handoffModal.ticketIds.length})
                </div>
                <ul className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-border/70 bg-background p-2">
                  {handoffModal.ticketIds.map((id) => {
                    const t = tickets.find((item) => item.id === id);
                    if (!t) return null;
                    return (
                      <li key={id} className="flex items-center gap-1.5 text-[11px]">
                        <span className="font-mono uppercase text-rose-400">[{t.severity}]</span>
                        <span className="truncate text-foreground">{t.title}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div>
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                  {gt("Destination")}
                </div>
                <div className="flex gap-1.5">
                  {(
                    [
                      ["active-thread", gt("Active thread")],
                      ["fix-subthread", gt("Dedicated fix sub-thread")],
                    ] as const
                  ).map(([dest, label]) => (
                    <button
                      key={dest}
                      type="button"
                      onClick={() => setHandoffDest(dest)}
                      className={cn(
                        "flex-1 rounded-md border px-2 py-1.5 text-[11px] font-medium",
                        handoffDest === dest
                          ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-400"
                          : "border-border bg-background text-muted-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                  {gt("Optional guidance note for coding agent")}
                </label>
                <textarea
                  rows={2}
                  value={handoffNote}
                  onChange={(e) => setHandoffNote(e.target.value)}
                  placeholder={gt("e.g. Use existing CouponSchema and keep mobile layout under 390px")}
                  className="w-full rounded-md border border-border bg-background p-2 text-xs text-foreground outline-none"
                />
              </div>

              <div className="rounded-md bg-muted/40 px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
                {gt(
                  "Includes redacted Failure Digest, repro steps, semantic locators, failed requests, and source-mapped stacks. Pre-fix checkpoint is captured automatically for Undo fix.",
                )}
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <Button size="xs" variant="ghost" onClick={() => setHandoffModal(null)}>
                {gt("Cancel")}
              </Button>
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={async () => {
                  const modal = handoffModal;
                  setHandoffModal(null);
                  await props.onHandoff({
                    ticketIds: modal.ticketIds,
                    mode: modal.mode,
                    destination: handoffDest,
                    note: handoffNote,
                  });
                  setHandoffNote("");
                }}
                className="bg-emerald-600 text-white hover:bg-emerald-500"
              >
                <SendIcon className="mr-1 size-3" />
                {gt("Confirm & Send")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Regression Export Modal */}
      {exportModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={gt("Export regression tests")}
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-card p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {gt("Save Checks as Regression Tests")}
              </h3>
              <button
                type="button"
                aria-label={gt("Close")}
                onClick={() => setExportModalOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-4" />
              </button>
            </div>

            <div className="mt-3 flex gap-1.5">
              {(
                [
                  ["playwright", "Playwright (.spec.ts)"],
                  ["vision-yaml", "Vision YAML (.yaml)"],
                  ["maestro", "Maestro Mobile (.yaml)"],
                ] as const
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={async () => {
                    setExportFormat(fmt);
                    const ids =
                      groups.fixed.length > 0
                        ? groups.fixed.map((t) => t.id)
                        : [...selectedIds];
                    const preview = await props.onExportRegression(fmt, ids, false);
                    setExportPreview(preview);
                  }}
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px]",
                    exportFormat === fmt
                      ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-400"
                      : "border-border bg-background text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {exportPreview ? (
              <div className="mt-2.5 space-y-1.5">
                <div className="font-mono text-[10.5px] text-muted-foreground">
                  {exportPreview.relativePath}
                </div>
                <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-zinc-950 p-2.5 font-mono text-[10.5px] text-zinc-200">
                  {exportPreview.content}
                </pre>
              </div>
            ) : null}

            <div className="mt-4 flex justify-end gap-2">
              <Button size="xs" variant="ghost" onClick={() => setExportModalOpen(false)}>
                {gt("Close")}
              </Button>
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={async () => {
                  const ids =
                    groups.fixed.length > 0
                      ? groups.fixed.map((t) => t.id)
                      : [...selectedIds];
                  const saved = await props.onExportRegression(exportFormat, ids, true);
                  if (saved) setExportPreview(saved);
                  setExportModalOpen(false);
                }}
              >
                {gt("Write to Workspace")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TicketGroupSection(props: {
  readonly title: string;
  readonly tone: "rose" | "amber";
  readonly children: React.ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <h4
        className={cn(
          "text-[10.5px] font-semibold uppercase tracking-wide",
          props.tone === "rose" ? "text-rose-400" : "text-amber-400",
        )}
      >
        {props.title}
      </h4>
      <div className="space-y-1.5">{props.children}</div>
    </section>
  );
}

function TicketCard(props: {
  readonly ticket: BugTicket;
  readonly checked: boolean;
  readonly expanded: boolean;
  readonly onToggleCheck: () => void;
  readonly onToggleExpand: () => void;
  readonly onInspectStep: (seq: number) => void;
  readonly onQuickFix: () => void;
  readonly onDismiss: () => void;
  readonly onSaveNote: (note: string) => void;
  readonly onOpenWorkspaceFile?: ((relativePath: string) => void) | undefined;
}) {
  const gt = useGT();
  const { ticket, checked, expanded } = props;
  const [noteDraft, setNoteDraft] = useState(ticket.userNote ?? "");

  return (
    <article
      className={cn(
        "rounded-lg border p-2.5 text-xs transition-colors",
        checked
          ? "border-border bg-card"
          : "border-border/60 bg-card/50 opacity-85",
      )}
    >
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          aria-label={ticket.title}
          checked={checked}
          onChange={props.onToggleCheck}
          className="mt-0.5 shrink-0"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                "rounded border px-1.5 py-0.2 font-mono text-[9.5px] font-semibold uppercase",
                SEVERITY_BADGE[ticket.severity],
              )}
            >
              {ticket.severity}
            </span>
            <span className="rounded bg-muted px-1.5 py-0.2 text-[9.5px] capitalize text-muted-foreground">
              {ticket.confidence}
            </span>
            {ticket.status === "regressed" ? (
              <span className="rounded bg-rose-500/20 px-1.5 py-0.2 text-[9.5px] font-semibold text-rose-300">
                {gt("Regressed")}
              </span>
            ) : null}
            {ticket.verificationOutcome === "unverified" ? (
              <span
                className="rounded bg-amber-500/15 px-1.5 py-0.2 text-[9.5px] text-amber-300"
                title={ticket.unverifiedReason ?? undefined}
              >
                {gt("Unverified")}
              </span>
            ) : null}
            {ticket.queuedForNextLoop ? (
              <span className="rounded bg-muted px-1.5 py-0.2 text-[9.5px] text-muted-foreground">
                {gt("Queued next loop")}
              </span>
            ) : null}
            {ticket.sentInLoop ? (
              <span className="rounded bg-sky-500/15 px-1.5 py-0.2 text-[9.5px] text-sky-300">
                {gt("Sent L")}
                {ticket.sentInLoop}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={props.onToggleExpand}
            className="mt-1 block w-full text-left font-semibold leading-snug text-foreground hover:text-emerald-400"
          >
            {ticket.title}
          </button>

          <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-muted-foreground">
            <span className="truncate font-mono">{ticket.routeOrScreen}</span>
            {ticket.failedRequests[0] ? (
              <span className="shrink-0 font-mono text-rose-400">
                {ticket.failedRequests[0].method} {ticket.failedRequests[0].status}
              </span>
            ) : null}
          </div>

          {/* Inline quick actions */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {ticket.evidenceAt ? (
              <button
                type="button"
                onClick={() => props.onInspectStep(ticket.evidenceAt!.stepSeq)}
                className="inline-flex items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground"
              >
                <EyeIcon className="size-3" />
                {gt("Inspect")} #{ticket.evidenceAt.stepSeq}
              </button>
            ) : null}
            <button
              type="button"
              onClick={props.onQuickFix}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-400 hover:bg-emerald-500/20"
            >
              <SendIcon className="size-3" />
              {gt("Fix")}
            </button>
            <button
              type="button"
              onClick={props.onDismiss}
              className="rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground"
            >
              {gt("Dismiss")}
            </button>
          </div>

          {/* Linear-style expanded detail body */}
          {expanded ? (
            <div className="mt-2.5 space-y-2 border-t border-border/60 pt-2 text-[11px]">
              <div>
                <span className="font-semibold text-muted-foreground">{gt("Expected:")} </span>
                <span className="text-foreground">{ticket.expected}</span>
              </div>
              <div>
                <span className="font-semibold text-muted-foreground">{gt("Actual:")} </span>
                <span className="text-rose-300">{ticket.actual}</span>
              </div>
              {ticket.unverifiedReason ? (
                <div className="flex items-center gap-1 rounded bg-amber-500/10 p-1.5 text-amber-300">
                  <AlertCircleIcon className="size-3.5 shrink-0" />
                  <span>{ticket.unverifiedReason}</span>
                </div>
              ) : null}
              {ticket.reproSteps.length > 0 ? (
                <div>
                  <div className="font-semibold text-muted-foreground">{gt("Repro steps:")}</div>
                  <ol className="mt-0.5 list-decimal space-y-0.5 pl-4 text-foreground/90">
                    {ticket.reproSteps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                </div>
              ) : null}
              {ticket.locatorContext?.playwrightLocator ? (
                <div className="rounded bg-muted/60 px-2 py-1 font-mono text-[10px] text-sky-400">
                  {ticket.locatorContext.playwrightLocator}
                  {ticket.locatorContext.componentHint
                    ? ` · <${ticket.locatorContext.componentHint}>`
                    : ""}
                </div>
              ) : null}
              {ticket.stackFrames.length > 0 ? (
                <div className="space-y-0.5 rounded bg-zinc-950 p-2 font-mono text-[10px]">
                  {ticket.stackFrames.slice(0, 5).map((f, i) => (
                    <div key={i} className={f.ignored ? "opacity-45" : "text-zinc-200"}>
                      {f.workspaceRelative && props.onOpenWorkspaceFile ? (
                        <button
                          type="button"
                          onClick={() => props.onOpenWorkspaceFile!(f.workspaceRelative!)}
                          className="underline decoration-emerald-500/60 hover:text-emerald-400"
                        >
                          {f.workspaceRelative}
                          {f.line !== null ? `:${f.line}` : ""}
                        </button>
                      ) : (
                        <span>
                          {f.file}
                          {f.line !== null ? `:${f.line}` : ""}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder={gt("Add note for agent…")}
                  className="h-6 flex-1 rounded border border-border bg-background px-2 text-[11px] outline-none"
                />
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => props.onSaveNote(noteDraft)}
                  className="h-6 px-2 text-[10.5px]"
                >
                  {gt("Save")}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

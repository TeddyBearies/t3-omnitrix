import { useGT } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import {
  OmnitrixLogoCore,
  OmnitrixSlotGlyph,
  type OmnitrixSlotGlyphId,
} from "../../omnitrix/OmnitrixGlyphs";
import {
  addCustomBranch,
  addCustomSlashAction,
  applyOmnitrixWheelPreset,
  exportOmnitrixWheelLoadoutJson,
  getOmnitrixWheelActions,
  importOmnitrixWheelLoadoutJson,
  MAX_WHEEL_SLOTS,
  MIN_WHEEL_SLOTS,
  OMNITRIX_BUILT_IN_ACTIONS,
  OMNITRIX_WHEEL_PRESETS,
  removeCustomBranch,
  removeCustomSlashAction,
  reorderWheelActiveIds,
  resetOmnitrixWheelLoadout,
  setContextWheelLoadout,
  toggleWheelActionId,
  useOmnitrixWheelLoadout,
  type OmnitrixWheelActionDef,
  type OmnitrixWheelActionId,
  type OmnitrixWheelContextMode,
} from "../../omnitrix/omnitrixWheelLoadout";
import { Button } from "../../ui/button";
import { SettingsSection } from "../settingsLayout";

const MINI_WHEEL_SIZE = 212;
const MINI_CENTER = MINI_WHEEL_SIZE / 2;
const MINI_ORBIT_R = 76;

const BRANCH_GLYPH_OPTIONS: ReadonlyArray<{
  readonly id: OmnitrixSlotGlyphId;
  readonly label: string;
}> = [
  { id: "tools", label: "Grid" },
  { id: "slash-power", label: "Slash" },
  { id: "threads", label: "Orbit" },
  { id: "modelPicker", label: "Core" },
  { id: "pull-requests", label: "Merge" },
];

export function OmnitrixWheelPlaylistSection() {
  const gt = useGT();
  const loadout = useOmnitrixWheelLoadout();

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [contextTab, setContextTab] = useState<"default" | OmnitrixWheelContextMode>("default");
  const [customSlashLabel, setCustomSlashLabel] = useState("");
  const [customSlashCommand, setCustomSlashCommand] = useState("");
  const [customSlashArgs, setCustomSlashArgs] = useState(false);

  const [branchEditorOpen, setBranchEditorOpen] = useState(false);
  const [branchLabel, setBranchLabel] = useState("");
  const [branchGlyph, setBranchGlyph] = useState<OmnitrixSlotGlyphId>("tools");
  const [branchChildren, setBranchChildren] = useState<ReadonlyArray<OmnitrixWheelActionId>>([
    "quick-chat",
    "artifacts",
    "usage-quotas",
  ]);

  const [jsonPanelOpen, setJsonPanelOpen] = useState(false);
  const [jsonDraft, setJsonDraft] = useState("");
  const [jsonStatus, setJsonStatus] = useState<string | null>(null);

  const activeIdsForTab: ReadonlyArray<OmnitrixWheelActionId> =
    contextTab === "default"
      ? loadout.activeIds
      : (loadout.contextOverrides?.[contextTab] ?? loadout.activeIds);

  const tabActions: ReadonlyArray<OmnitrixWheelActionDef> = getOmnitrixWheelActions({
    ...loadout,
    activeIds: activeIdsForTab,
  });

  const inactiveBuiltIns = OMNITRIX_BUILT_IN_ACTIONS.filter((a) => !activeIdsForTab.includes(a.id));
  const inactiveCustomSlashes: ReadonlyArray<OmnitrixWheelActionDef> = loadout.customSlashActions
    .filter((a) => !activeIdsForTab.includes(a.id))
    .map((a) => ({
      id: a.id,
      label: a.label,
      kind: "leaf",
      category: "Slash",
      description: a.description,
      glyphId: "slash-power",
      slashCommand: a.command,
      acceptsArgs: a.acceptsArgs,
    }));
  const inactiveCustomBranches: ReadonlyArray<OmnitrixWheelActionDef> = loadout.customBranches
    .filter((b) => !activeIdsForTab.includes(b.id))
    .map((b) => ({
      id: b.id,
      label: b.label,
      kind: "branch",
      category: "Workspace",
      description: b.description,
      glyphId: b.glyphId,
    }));

  const availableActions = [
    ...inactiveBuiltIns,
    ...inactiveCustomSlashes,
    ...inactiveCustomBranches,
  ];
  const atMax = activeIdsForTab.length >= MAX_WHEEL_SLOTS;
  const atMin = activeIdsForTab.length <= MIN_WHEEL_SLOTS;
  const inspectedAction = tabActions[selectedIndex] ?? tabActions[0];

  const commitActiveIdsForTab = (nextIds: ReadonlyArray<OmnitrixWheelActionId>) => {
    if (contextTab === "default") {
      reorderWheelActiveIds(nextIds);
    } else {
      setContextWheelLoadout(contextTab, nextIds);
    }
  };

  const toggleActionForTab = (id: OmnitrixWheelActionId) => {
    if (contextTab === "default") {
      toggleWheelActionId(id);
      return;
    }
    if (activeIdsForTab.includes(id)) {
      if (activeIdsForTab.length <= MIN_WHEEL_SLOTS) return;
      setContextWheelLoadout(
        contextTab,
        activeIdsForTab.filter((item) => item !== id),
      );
    } else {
      if (activeIdsForTab.length >= MAX_WHEEL_SLOTS) return;
      setContextWheelLoadout(contextTab, [...activeIdsForTab, id]);
    }
  };

  const handleDropOnPod = (targetIdx: number) => {
    if (dragIndex === null || dragIndex === targetIdx) {
      setDragIndex(null);
      return;
    }
    const next = [...activeIdsForTab];
    const [moved] = next.splice(dragIndex, 1);
    if (!moved) return;
    next.splice(targetIdx, 0, moved);
    commitActiveIdsForTab(next);
    setSelectedIndex(targetIdx);
    setDragIndex(null);
  };

  const canSubmitSlash =
    customSlashLabel.trim().length > 0 && customSlashCommand.replace(/^\/+/u, "").trim().length > 0;

  return (
    <SettingsSection id="omnitrix-wheel" title={gt("Playable Action Wheel Studio")}>
      <div className="rounded-2xl border border-border bg-card p-4">
        {/* Top Presets & Per-Context Loadout Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {OMNITRIX_WHEEL_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyOmnitrixWheelPreset(preset.id)}
                className="rounded-lg border border-border/70 bg-background/60 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition hover:border-emerald-500/45 hover:bg-emerald-500/10 hover:text-foreground"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setJsonPanelOpen((v) => !v);
                setJsonDraft(exportOmnitrixWheelLoadoutJson());
                setJsonStatus(null);
              }}
            >
              <DownloadIcon className="me-1 size-3" />
              Import / Export
            </Button>
            <Button size="xs" variant="ghost" onClick={() => resetOmnitrixWheelLoadout()}>
              <RotateCcwIcon className="me-1 size-3" />
              Reset
            </Button>
          </div>
        </div>

        {/* Context Ring Tabs */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "default", label: "Root Ring" },
                { id: "idle", label: "Idle Context" },
                { id: "running", label: "Running Context" },
                { id: "waiting", label: "Waiting Context" },
              ] as const
            ).map((tab) => {
              const hasCustom = tab.id !== "default" && Boolean(loadout.contextOverrides?.[tab.id]);
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setContextTab(tab.id);
                    setSelectedIndex(0);
                  }}
                  className={
                    contextTab === tab.id
                      ? "rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-500"
                      : "rounded-full border border-border/70 bg-background/50 px-2.5 py-0.5 text-[11px] text-muted-foreground transition hover:text-foreground"
                  }
                >
                  {tab.label}
                  {hasCustom ? " •" : ""}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            {contextTab !== "default" && loadout.contextOverrides?.[contextTab] ? (
              <button
                type="button"
                onClick={() => setContextWheelLoadout(contextTab, null)}
                className="text-[10.5px] font-medium text-muted-foreground underline hover:text-foreground"
              >
                Use Root Ring
              </button>
            ) : null}
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
              {tabActions.length} / {MAX_WHEEL_SLOTS} slots
            </span>
          </div>
        </div>

        {/* Playable Live Miniature Wheel + Drag-Reorder Hint + Inspector */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[232px_1fr]">
          <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-500/20 bg-[#060a08] p-3">
            <div
              style={{ width: MINI_WHEEL_SIZE, height: MINI_WHEEL_SIZE }}
              className="relative flex items-center justify-center rounded-full border border-white/12 bg-[radial-gradient(circle_at_50%_50%,rgba(12,24,18,0.9),rgba(5,8,6,0.98))]"
            >
              <div className="flex size-16 flex-col items-center justify-center rounded-full border border-emerald-500/40 bg-[#070d0a] text-center">
                <OmnitrixLogoCore logoState="selected" alertState="idle" size={30} />
                <span className="max-w-[54px] truncate text-[8.5px] font-semibold text-emerald-300">
                  {inspectedAction?.label ?? "Core"}
                </span>
              </div>

              {tabActions.map((action, idx) => {
                const deg = (idx / Math.max(1, tabActions.length)) * 360 - 90;
                const rad = (deg * Math.PI) / 180;
                const x = MINI_CENTER + MINI_ORBIT_R * Math.cos(rad);
                const y = MINI_CENTER + MINI_ORBIT_R * Math.sin(rad);
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={action.id}
                    type="button"
                    draggable
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropOnPod(idx)}
                    onDragEnd={() => setDragIndex(null)}
                    onClick={() => setSelectedIndex(idx)}
                    style={{ left: x, top: y, transform: "translate(-50%, -50%)" }}
                    aria-label={`${action.label} slot ${idx + 1}`}
                    className={
                      isSelected
                        ? "absolute flex size-9 cursor-grab items-center justify-center rounded-full border-2 border-emerald-400 bg-[#0d2017] shadow-[0_0_16px_rgba(16,185,129,0.5)] active:cursor-grabbing"
                        : "absolute flex size-8 cursor-grab items-center justify-center rounded-full border border-white/18 bg-[#0e1512] hover:border-emerald-400/55 active:cursor-grabbing"
                    }
                  >
                    <OmnitrixSlotGlyph id={action.glyphId} size={15} selected={isSelected} />
                    <span className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full bg-black/90 font-mono text-[8px] font-bold text-emerald-300">
                      {idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2.5 text-center text-[10.5px] text-white/55">
              Drag any pod onto another pod on the ring to reorder live.
            </p>
            {inspectedAction ? (
              <div className="mt-2 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-center">
                <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-white">
                  <span>{inspectedAction.label}</span>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[8.5px] font-bold text-emerald-300 uppercase">
                    {inspectedAction.kind === "branch" ? "Submenu" : "Action"}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] leading-snug text-white/55">
                  {inspectedAction.description}
                </div>
              </div>
            ) : null}
          </div>

          {/* Right Column: Active Slots + Available Tray + Slash & Branch Builders */}
          <div className="space-y-2.5">
            <div className="rounded-lg border border-border/60 bg-background/40 p-2">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                  Active Ring Slots (Drag or Remove)
                </span>
                <span className="text-[10px] text-muted-foreground">
                  Min {MIN_WHEEL_SLOTS} · Max {MAX_WHEEL_SLOTS}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {tabActions.map((action, index) => {
                  const isCustomSlash = action.id.startsWith("custom-slash:");
                  const isCustomBranch = action.id.startsWith("custom-branch:");
                  return (
                    <div
                      key={action.id}
                      draggable
                      onDragStart={() => setDragIndex(index)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleDropOnPod(index)}
                      onClick={() => setSelectedIndex(index)}
                      className={
                        selectedIndex === index
                          ? "flex cursor-grab items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/[0.08] px-2 py-1.5"
                          : "flex cursor-grab items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2 py-1.5 hover:border-border"
                      }
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-emerald-500/30 bg-[#070b09]">
                        <OmnitrixSlotGlyph id={action.glyphId} size={13} selected />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-foreground">
                        {action.label}
                        {action.kind === "branch" ? (
                          <span className="ml-1 rounded bg-sky-500/15 px-1 py-0.5 text-[8.5px] font-bold text-sky-400 uppercase">
                            ring
                          </span>
                        ) : null}
                      </span>
                      <span className="rounded bg-muted/70 px-1 font-mono text-[10px] text-muted-foreground">
                        {index + 1}
                      </span>
                      <button
                        type="button"
                        disabled={atMin}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleActionForTab(action.id);
                        }}
                        aria-label={`Remove ${action.label}`}
                        className="rounded border border-border/70 p-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-40"
                      >
                        <XIcon className="size-3" />
                      </button>
                      {isCustomSlash ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeCustomSlashAction(action.id as `custom-slash:${string}`);
                          }}
                          aria-label={`Delete ${action.label}`}
                          className="rounded border border-border/70 p-0.5 text-muted-foreground hover:border-rose-500/40 hover:text-rose-500"
                        >
                          <Trash2Icon className="size-3" />
                        </button>
                      ) : isCustomBranch ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeCustomBranch(action.id as `custom-branch:${string}`);
                          }}
                          aria-label={`Delete ${action.label}`}
                          className="rounded border border-border/70 p-0.5 text-muted-foreground hover:border-rose-500/40 hover:text-rose-500"
                        >
                          <Trash2Icon className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            {availableActions.length > 0 ? (
              <div className="rounded-lg border border-border/60 bg-background/40 p-2">
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <span className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                    Available Rings & Leaves
                  </span>
                  {atMax ? (
                    <span className="text-[10px] text-muted-foreground">Ring full</span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  {availableActions.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      disabled={atMax}
                      onClick={() => toggleActionForTab(action.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground transition hover:border-emerald-500/40 hover:text-foreground disabled:opacity-45"
                    >
                      <OmnitrixSlotGlyph id={action.glyphId} size={11} enabled={!atMax} />
                      {action.label}
                      <PlusIcon className="size-3" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Pin Custom Slash Command */}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSubmitSlash) return;
                addCustomSlashAction({
                  label: customSlashLabel,
                  command: customSlashCommand,
                  acceptsArgs: customSlashArgs,
                });
                setCustomSlashLabel("");
                setCustomSlashCommand("");
                setCustomSlashArgs(false);
              }}
              className="rounded-lg border border-border/60 bg-background/40 p-2"
            >
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                  Pin Custom Slash Power
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={customSlashArgs}
                    onChange={(e) => setCustomSlashArgs(e.target.checked)}
                    className="rounded border-border"
                  />
                  Inline core input (takes args)
                </label>
              </div>
              <div className="flex flex-wrap items-end gap-1.5">
                <input
                  value={customSlashLabel}
                  onChange={(e) => setCustomSlashLabel(e.target.value)}
                  placeholder="Label (e.g. Ship PR)"
                  aria-label="Custom slash label"
                  className="min-w-[110px] flex-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground focus:border-emerald-500/50 focus:outline-none"
                />
                <input
                  value={customSlashCommand}
                  onChange={(e) => setCustomSlashCommand(e.target.value)}
                  placeholder="/ship"
                  aria-label="Custom slash command"
                  className="min-w-[90px] flex-1 rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground focus:border-emerald-500/50 focus:outline-none"
                />
                <Button type="submit" size="sm" disabled={!canSubmitSlash}>
                  Add
                </Button>
              </div>
            </form>

            {/* Custom Branch Builder Toggle */}
            <div className="rounded-lg border border-border/60 bg-background/40 p-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                  Custom Sub-Wheel Builder ({loadout.customBranches.length})
                </span>
                <Button size="xs" variant="ghost" onClick={() => setBranchEditorOpen((v) => !v)}>
                  {branchEditorOpen ? "Close" : "+ New Sub-Wheel"}
                </Button>
              </div>
              {branchEditorOpen ? (
                <div className="mt-2 space-y-2 border-t border-border/50 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={branchLabel}
                      onChange={(e) => setBranchLabel(e.target.value)}
                      placeholder="Sub-wheel name (e.g. Ship Ops)"
                      className="min-w-[140px] flex-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground focus:border-emerald-500/50 focus:outline-none"
                    />
                    <div className="flex items-center gap-1">
                      {BRANCH_GLYPH_OPTIONS.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setBranchGlyph(g.id)}
                          className={
                            branchGlyph === g.id
                              ? "rounded-md border border-emerald-500/50 bg-emerald-500/15 p-1"
                              : "rounded-md border border-border bg-card p-1 opacity-70 hover:opacity-100"
                          }
                          aria-label={`Use ${g.label} icon`}
                        >
                          <OmnitrixSlotGlyph id={g.id} size={13} selected={branchGlyph === g.id} />
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {OMNITRIX_BUILT_IN_ACTIONS.filter((a) => a.kind === "leaf").map((leaf) => {
                      const picked = branchChildren.includes(leaf.id);
                      return (
                        <button
                          key={leaf.id}
                          type="button"
                          onClick={() =>
                            setBranchChildren((prev) =>
                              prev.includes(leaf.id)
                                ? prev.filter((id) => id !== leaf.id)
                                : [...prev, leaf.id],
                            )
                          }
                          className={
                            picked
                              ? "rounded-full border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-500"
                              : "rounded-full border border-border bg-card px-2 py-0.5 text-[10.5px] text-muted-foreground"
                          }
                        >
                          {leaf.label}
                        </button>
                      );
                    })}
                  </div>
                  <Button
                    size="sm"
                    disabled={!branchLabel.trim() || branchChildren.length === 0}
                    onClick={() => {
                      addCustomBranch({
                        label: branchLabel,
                        glyphId: branchGlyph,
                        childIds: branchChildren,
                      });
                      setBranchLabel("");
                      setBranchEditorOpen(false);
                    }}
                  >
                    Create Sub-Wheel
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Import / Export JSON Drawer */}
        {jsonPanelOpen ? (
          <div className="mt-3 space-y-2 border-t border-border/60 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-foreground">
                Shareable Wheel Loadout JSON
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(exportOmnitrixWheelLoadoutJson());
                    setJsonStatus("Copied loadout JSON to clipboard.");
                  }}
                >
                  <CopyIcon className="me-1 size-3" />
                  Copy JSON
                </Button>
                <Button
                  size="xs"
                  onClick={() => {
                    const res = importOmnitrixWheelLoadoutJson(jsonDraft);
                    setJsonStatus(
                      res.ok ? "Imported wheel loadout!" : `Import error: ${res.error}`,
                    );
                  }}
                >
                  <UploadIcon className="me-1 size-3" />
                  Import JSON
                </Button>
              </div>
            </div>
            <textarea
              value={jsonDraft}
              onChange={(e) => setJsonDraft(e.target.value)}
              rows={5}
              className="w-full rounded-lg border border-border bg-background p-2 font-mono text-[10.5px] text-foreground focus:border-emerald-500/50 focus:outline-none"
            />
            {jsonStatus ? (
              <div className="flex items-center gap-1 text-[11px] text-emerald-500">
                <CheckIcon className="size-3.5" />
                {jsonStatus}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}

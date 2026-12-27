import type { DesktopOmnitrixOverlayStatus } from "@t3tools/contracts";
import {
  AlertTriangleIcon,
  BrainCircuitIcon,
  CheckIcon,
  ClipboardIcon,
  CoffeeIcon,
  Disc3Icon,
  FolderTreeIcon,
  GaugeIcon,
  ImageIcon,
  KeyboardIcon,
  LayersIcon,
  LockIcon,
  MessageSquareIcon,
  MonitorIcon,
  PaletteIcon,
  PanelLeftIcon,
  PanelTopIcon,
  SparklesIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import chromastoneLogo from "./chromastone.svg";
import {
  createDefaultOmnitrixFeatureState,
  formatAccelerator,
  isBindingChanged,
  isFeatureAvailable,
  isFeatureChanged,
  isFeatureEnabled,
  isOptionVisible,
  missingDependency,
  OMNITRIX_SURFACE_LABELS,
  type OmnitrixFeature,
  type OmnitrixFeatureContext,
  type OmnitrixFeatureIcon,
  type OmnitrixFeatureOption,
  type OmnitrixFeaturePatch,
  type OmnitrixFeatureState,
  type OmnitrixHotkeyStatusKey,
  type OmnitrixSurface,
} from "./omnitrixFeatures";

const ICONS: Readonly<Record<Exclude<OmnitrixFeatureIcon, "chromastone">, LucideIcon>> = {
  watch: Disc3Icon,
  notch: PanelTopIcon,
  chat: MessageSquareIcon,
  clipboard: ClipboardIcon,
  keyboard: KeyboardIcon,
  sidebar: PanelLeftIcon,
  folder: FolderTreeIcon,
  preview: MonitorIcon,
  media: ImageIcon,
  sparkles: SparklesIcon,
  models: LayersIcon,
  gauge: GaugeIcon,
  palette: PaletteIcon,
  brain: BrainCircuitIcon,
  zap: ZapIcon,
  coffee: CoffeeIcon,
};

export function OmnitrixFeatureIconTile({
  icon,
  enabled,
  size = "md",
}: {
  readonly icon: OmnitrixFeatureIcon;
  readonly enabled: boolean;
  readonly size?: "sm" | "md";
}) {
  if (icon === "chromastone") {
    return (
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-lg border border-chromastone/30 bg-chromastone/10",
          size === "sm" ? "size-7" : "size-9",
        )}
      >
        {/* The view fragment crops to the artwork. The pale glow lifts its dark armour off dark themes. */}
        <img
          src={`${chromastoneLogo}#svgView(viewBox(297,126,808,808))`}
          alt=""
          className={cn("dark:drop-shadow-chromastone", size === "sm" ? "size-5.5" : "size-7.5")}
        />
      </span>
    );
  }
  const Icon = ICONS[icon];
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg border transition-colors",
        size === "sm" ? "size-7" : "size-9",
        icon === "zap"
          ? "border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400"
          : icon === "brain"
            ? enabled
              ? "border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-400"
              : "border-border bg-muted/40 text-muted-foreground"
            : enabled
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              : "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      <Icon className={size === "sm" ? "size-3.5" : "size-4"} />
    </span>
  );
}

export function ChangedDot({ changed }: { readonly changed: boolean }) {
  if (!changed) return null;
  return (
    <span
      title="Changed from default"
      aria-label="Changed from default"
      className="inline-block size-1.5 shrink-0 rounded-full bg-emerald-500"
    />
  );
}

export interface OmnitrixFeatureCardProps {
  readonly feature: OmnitrixFeature;
  readonly state: OmnitrixFeatureState;
  readonly context: OmnitrixFeatureContext;
  readonly overlayStatus: DesktopOmnitrixOverlayStatus | null;
  readonly saving?: boolean;
  readonly onApply: (patch: OmnitrixFeaturePatch) => void;
  /** Only these options (search results). Empty or undefined shows all. */
  readonly optionIds?: ReadonlyArray<string>;
  /** Shown in the header next to the switch (for example a "Go to page" link in search results). */
  readonly headerExtra?: ReactNode;
  /** Replaces the master switch (Jetray uses a Link button). */
  readonly control?: ReactNode;
  /** Extra content under the options (previews, connection details). */
  readonly children?: ReactNode;
}

const DEFAULTS = createDefaultOmnitrixFeatureState();

export function OmnitrixFeatureCard({
  feature,
  state,
  context,
  overlayStatus,
  saving = false,
  onApply,
  optionIds,
  headerExtra,
  control,
  children,
}: OmnitrixFeatureCardProps) {
  const available = isFeatureAvailable(feature, context);
  const enabled = isFeatureEnabled(feature, state);
  const dependency = missingDependency(feature, state);
  const changed = isFeatureChanged(feature, state, DEFAULTS);
  const options = feature.options.filter(
    (option) =>
      isOptionVisible(option, context) &&
      (!optionIds || optionIds.length === 0 || optionIds.includes(option.id)),
  );
  const forceOptions = Boolean(optionIds && optionIds.length > 0);
  const showBody = available && (enabled || forceOptions || feature.enabled === null);

  return (
    <div
      id={`omnitrix-feature-${feature.id}`}
      data-feature-id={feature.id}
      className={cn(
        "rounded-xl border bg-card transition-colors",
        feature.id === "jetray"
          ? "border-rose-500/30 bg-gradient-to-br from-rose-500/8 to-card"
          : feature.id === "chromastone"
            ? "border-chromastone/30 bg-gradient-to-br from-chromastone/8 to-card"
            : "border-border/80",
      )}
    >
      <div className="flex items-start gap-3 p-3.5">
        <OmnitrixFeatureIconTile icon={feature.icon} enabled={enabled && available} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-sm font-semibold text-foreground">{feature.name}</h3>
            <ChangedDot changed={changed} />
            {headerExtra}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {feature.description}
          </p>
        </div>
        {available
          ? (control ??
            (feature.enabled ? (
              <Switch
                tone="emerald"
                checked={enabled}
                disabled={saving}
                onCheckedChange={(checked) => onApply(feature.enabled!.write(Boolean(checked)))}
                aria-label={feature.name}
              />
            ) : null))
          : null}
      </div>

      {!available ? <Notice icon={MonitorIcon}>Needs the T3 Omnitrix desktop app.</Notice> : null}

      {available && enabled && dependency ? (
        <Notice
          icon={AlertTriangleIcon}
          tone="warning"
          action={
            dependency.enabled ? (
              <Button
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() => onApply(dependency.enabled!.write(true))}
              >
                Turn on {dependency.name.toLowerCase()}
              </Button>
            ) : null
          }
        >
          Needs the {dependency.name.toLowerCase()}, which is off. Until then this does nothing.
        </Notice>
      ) : null}

      {available && feature.privacy ? <Notice icon={LockIcon}>{feature.privacy}</Notice> : null}

      {showBody && feature.surfaces ? (
        <SurfaceSwitches feature={feature} state={state} saving={saving} onApply={onApply} />
      ) : null}

      {available && options.length > 0 && (showBody || feature.page === "features") ? (
        <div className="divide-y divide-border/60 border-t border-border/60">
          {options.map((option, index) => (
            <Fragment key={option.id}>
              {option.section && option.section !== options[index - 1]?.section ? (
                <div className="bg-muted/30 px-3.5 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                  {option.section}
                </div>
              ) : null}
              <OptionRow
                option={option}
                state={state}
                context={context}
                overlayStatus={overlayStatus}
                saving={saving}
                inactiveFeature={feature.enabled && !enabled ? feature.name : undefined}
                onApply={onApply}
              />
            </Fragment>
          ))}
        </div>
      ) : null}

      {available && children ? (
        <div className="border-t border-border/60 p-3.5">{children}</div>
      ) : null}
    </div>
  );
}

function Notice({
  icon: Icon,
  tone = "muted",
  action,
  children,
}: {
  readonly icon: LucideIcon;
  readonly tone?: "muted" | "warning";
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-3.5 mb-3 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-snug",
        tone === "warning"
          ? "border border-amber-500/30 bg-amber-500/8 text-amber-600 dark:text-amber-400"
          : "bg-muted/50 text-muted-foreground",
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

const SURFACE_HOST: Readonly<Record<OmnitrixSurface, (state: OmnitrixFeatureState) => boolean>> = {
  notch: (state) => state.config.modules.notchHud.enabled,
  watch: (state) => state.config.modules.flyingWatch.enabled,
};

function SurfaceSwitches({
  feature,
  state,
  saving,
  onApply,
}: {
  readonly feature: OmnitrixFeature;
  readonly state: OmnitrixFeatureState;
  readonly saving: boolean;
  readonly onApply: (patch: OmnitrixFeaturePatch) => void;
}) {
  const entries = Object.entries(feature.surfaces ?? {}) as Array<
    [OmnitrixSurface, NonNullable<NonNullable<OmnitrixFeature["surfaces"]>[OmnitrixSurface]>]
  >;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-3.5 py-2.5">
      <span className="text-[11px] font-medium text-muted-foreground">Show on</span>
      {entries.map(([surface, binding]) => {
        const on = binding.read(state);
        const hostOn = SURFACE_HOST[surface](state);
        const label = OMNITRIX_SURFACE_LABELS[surface];
        return (
          <label
            key={surface}
            title={hostOn ? undefined : `The ${label.toLowerCase()} is off`}
            className={cn(
              "flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs",
              on && hostOn ? "border-emerald-500/35 bg-emerald-500/8" : "border-border/80",
              !hostOn && "opacity-60",
            )}
          >
            <span>{label}</span>
            {!hostOn ? <span className="text-[10px] text-muted-foreground">(off)</span> : null}
            <Switch
              tone="emerald"
              size="sm"
              checked={on}
              disabled={saving || !hostOn}
              onCheckedChange={(checked) => onApply(binding.write(Boolean(checked)))}
              aria-label={`${feature.name} on the ${label.toLowerCase()}`}
            />
          </label>
        );
      })}
    </div>
  );
}

function hotkeyStatus(
  key: OmnitrixHotkeyStatusKey,
  status: DesktopOmnitrixOverlayStatus | null,
): string | null | undefined {
  if (!status) return undefined;
  if (key === "quickChat") return status.hotkeyRegistered;
  if (key === "dial") return status.dialHotkeyRegistered;
  return status.notchDrawerHotkey;
}

function OptionRow({
  option,
  state,
  context,
  overlayStatus,
  saving,
  inactiveFeature,
  onApply,
}: {
  readonly option: OmnitrixFeatureOption;
  readonly state: OmnitrixFeatureState;
  readonly context: OmnitrixFeatureContext;
  readonly overlayStatus: DesktopOmnitrixOverlayStatus | null;
  readonly saving: boolean;
  readonly inactiveFeature: string | undefined;
  readonly onApply: (patch: OmnitrixFeaturePatch) => void;
}) {
  const disabledReason = inactiveFeature
    ? `Turn on ${inactiveFeature.toLowerCase()} to change this setting.`
    : (option.disabledReason?.(state, context) ?? null);
  const disabled = saving || disabledReason !== null;
  const changed = isBindingChanged(option.binding as never, state, DEFAULTS);
  const stacked = option.kind === "choice" || option.kind === "hotkey";

  let control: ReactNode = null;
  let footer: ReactNode = null;
  switch (option.kind) {
    case "switch":
      control = (
        <Switch
          tone="emerald"
          size="sm"
          checked={option.binding.read(state)}
          disabled={disabled}
          onCheckedChange={(checked) => onApply(option.binding.write(Boolean(checked)))}
          aria-label={option.label}
        />
      );
      break;
    case "slider": {
      const value = option.binding.read(state);
      control = (
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={option.min}
            max={option.max}
            step={option.step}
            value={value}
            disabled={disabled}
            aria-label={option.label}
            onChange={(event) => onApply(option.binding.write(Number(event.target.value)))}
            className="w-32 accent-emerald-500"
          />
          <span className="w-10 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
            {option.unit === "percent" ? `${Math.round(value * 100)}%` : `${value.toFixed(2)}×`}
          </span>
        </div>
      );
      break;
    }
    case "choice":
    case "hotkey": {
      const value = option.binding.read(state);
      const known = option.choices.some((choice) => choice.value === value);
      const choices = known
        ? option.choices
        : [...option.choices, { value, label: formatAccelerator(value), hint: "Custom" }];
      control = (
        <div role="radiogroup" aria-label={option.label} className="flex flex-wrap gap-1.5">
          {choices.map((choice) => {
            const active = choice.value === value;
            return (
              <button
                key={choice.value || "off"}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                title={choice.hint}
                onClick={() => onApply(option.binding.write(choice.value))}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs transition disabled:cursor-not-allowed disabled:opacity-60",
                  option.kind === "hotkey" && choice.value ? "font-mono" : "",
                  active
                    ? "border-emerald-500/50 bg-emerald-500/12 font-semibold text-emerald-600 dark:text-emerald-400"
                    : "border-border/80 text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                {choice.label}
                {choice.hint && option.kind === "choice" ? (
                  <span className="ms-1 text-[10px] font-normal text-muted-foreground">
                    {choice.hint}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      );
      if (option.kind === "hotkey" && !disabledReason && value) {
        const registered = hotkeyStatus(option.statusKey, overlayStatus);
        if (registered === value) {
          footer = (
            <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              <CheckIcon className="size-3" /> Working
            </span>
          );
        } else if (registered !== undefined) {
          footer = (
            <span className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
              <AlertTriangleIcon className="size-3" /> {formatAccelerator(value)} is taken by
              another app (Raycast or Alfred?). Pick another.
            </span>
          );
        }
      }
      break;
    }
  }

  return (
    <div
      data-option-id={option.id}
      className={cn(
        "px-3.5 py-2.5",
        stacked ? "space-y-2" : "flex items-center justify-between gap-4",
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          {option.label}
          <ChangedDot changed={changed} />
        </div>
        {option.description ? (
          <div className="text-[11px] leading-snug text-muted-foreground">{option.description}</div>
        ) : null}
        {disabledReason ? (
          <div className="text-[11px] text-amber-600 dark:text-amber-400">{disabledReason}</div>
        ) : null}
      </div>
      {control}
      {footer}
    </div>
  );
}

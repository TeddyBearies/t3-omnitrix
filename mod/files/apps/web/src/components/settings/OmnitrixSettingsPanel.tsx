import { Link, useLocation } from "@tanstack/react-router";
import {
  CompassIcon,
  Disc3Icon,
  MessageSquareIcon,
  PanelTopIcon,
  RotateCcwIcon,
  ChevronDownIcon,
} from "lucide-react";
import { Children, useMemo, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useProjects } from "../../state/entities";
import { OMNITRIX_ANIMATION_CSS } from "../omnitrix/OmnitrixGlyphs";
import { Button } from "../ui/button";
import { useOmnitrixUpdateState } from "../../state/omnitrixUpdate";
import { CustomUpdateSection } from "./CustomUpdateSection";
import { OmnitrixChromastoneSection } from "./omnitrix/OmnitrixChromastoneSection";
import { OmnitrixDesktopSection } from "./omnitrix/OmnitrixDesktopSection";
import { OmnitrixFeatureCard, OmnitrixFeatureIconTile } from "./omnitrix/OmnitrixFeatureCard";
import {
  changedPages as computeChangedPages,
  featuresForPage,
  formatAccelerator,
  getOmnitrixFeature,
  isFeatureAvailable,
  isFeatureChanged,
  isFeatureEnabled,
  matchingPreset,
  notchUnavailableReason,
  OMNITRIX_FEATURE_GROUP_LABELS,
  OMNITRIX_FEATURES,
  OMNITRIX_PRESETS,
  presetPatch,
  resetFeaturesPatch,
  searchOmnitrixFeatures,
  type OmnitrixFeature,
  type OmnitrixSettingsPage,
} from "./omnitrix/omnitrixFeatures";
import { OmnitrixBrainstormSection } from "./omnitrix/OmnitrixBrainstormSection";
import { OmnitrixJetrayLinkButton, OmnitrixJetraySection } from "./omnitrix/OmnitrixJetraySection";
import { OmnitrixOpenDesignSection } from "./omnitrix/OmnitrixOpenDesignSection";
import { OmnitrixTesterSection } from "./omnitrix/OmnitrixTesterSection";
import { OmnitrixStayAwakeSection } from "./omnitrix/OmnitrixStayAwakeSection";
import { omnitrixPageLabel, OmnitrixSettingsRail } from "./omnitrix/OmnitrixSettingsRail";
import { OmnitrixNotchPreview, OmnitrixWatchPreview } from "./omnitrix/OmnitrixSurfacePreview";
import {
  openOmnitrixWalkthrough,
  useOmnitrixWalkthroughRecord,
} from "./omnitrix/omnitrixWalkthroughStore";
import { OmnitrixWheelPlaylistSection } from "./omnitrix/OmnitrixWheelPlaylistSection";
import {
  useOmnitrixSettings,
  type OmnitrixSettingsController,
} from "./omnitrix/useOmnitrixSettings";
import { SettingsPageContainer } from "./settingsLayout";

/**
 * Settings → Omnitrix. Two panes: a rail of pages on the left, the selected page on the right.
 * Every switch and option comes from the feature registry (`omnitrix/omnitrixFeatures.ts`).
 */
export function OmnitrixSettingsPanel() {
  const controller = useOmnitrixSettings();
  const hash = useLocation({ select: (location) => location.hash });
  const linkedPage =
    hash === "omnitrix-updates"
      ? "updates"
      : hash === "omnitrix-feature-desktopControl"
        ? "features"
        : hash.includes("omnitrix-open-design") ||
            hash.includes("omnitrix-brainstorm") ||
            hash.includes("omnitrix-connections") ||
            hash.includes("omnitrix-feature-jetray")
          ? "connections"
          : "overview";
  const [selection, setSelection] = useState<{ hash: string; page: OmnitrixSettingsPage }>({
    hash,
    page: linkedPage,
  });
  const activePage = selection.hash === hash ? selection.page : linkedPage;
  const setActivePage = (page: OmnitrixSettingsPage) => setSelection({ hash, page });
  const [searchQuery, setSearchQuery] = useState("");
  const changed = useMemo(() => computeChangedPages(controller.state), [controller.state]);

  return (
    <SettingsPageContainer width="wide">
      <style>{OMNITRIX_ANIMATION_CSS}</style>
      <div className="flex flex-col gap-5 md:flex-row md:items-start md:gap-6">
        <OmnitrixSettingsRail
          activePage={activePage}
          onPageChange={setActivePage}
          changedPages={changed}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <div className="min-w-0 flex-1 space-y-4" role="tabpanel">
          {searchQuery.trim() ? (
            <SearchResults
              controller={controller}
              query={searchQuery}
              onOpenPage={(page) => {
                setSearchQuery("");
                setActivePage(page);
              }}
            />
          ) : (
            <OmnitrixPage page={activePage} controller={controller} onOpenPage={setActivePage} />
          )}
        </div>
      </div>
    </SettingsPageContainer>
  );
}

function OmnitrixPage({
  page,
  controller,
  onOpenPage,
}: {
  readonly page: OmnitrixSettingsPage;
  readonly controller: OmnitrixSettingsController;
  readonly onOpenPage: (page: OmnitrixSettingsPage) => void;
}) {
  switch (page) {
    case "overview":
      return <OverviewPage controller={controller} onOpenPage={onOpenPage} />;
    case "watch":
      return <WatchPage controller={controller} />;
    case "notch":
      return <NotchPage controller={controller} />;
    case "features":
      return <FeaturesPage controller={controller} />;
    case "hotkeys":
      return <HotkeysPage controller={controller} />;
    case "connections":
      return <ConnectionsPage controller={controller} />;
    case "updates":
      return <UpdatesPage controller={controller} />;
  }
}

// ── Shared bits ──────────────────────────────────────────────────────────────────────────────────

function PageHeader({
  title,
  description,
  features,
  controller,
}: {
  readonly title: string;
  readonly description?: string;
  /** Features this page owns; adds "Reset page" when any of them is changed. */
  readonly features?: ReadonlyArray<OmnitrixFeature>;
  readonly controller?: OmnitrixSettingsController;
}) {
  const canReset =
    features &&
    controller &&
    features.some((feature) => isFeatureChanged(feature, controller.state));
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {description ? (
          <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {canReset ? (
        <Button
          size="xs"
          variant="ghost"
          disabled={controller.saving}
          onClick={() => void controller.apply(resetFeaturesPatch(features))}
        >
          <RotateCcwIcon className="size-3" />
          Reset page
        </Button>
      ) : null}
    </header>
  );
}

function FeatureCard({
  controller,
  feature,
  optionIds,
  headerExtra,
  control,
  children,
}: {
  readonly controller: OmnitrixSettingsController;
  readonly feature: OmnitrixFeature;
  readonly optionIds?: ReadonlyArray<string>;
  readonly headerExtra?: ReactNode;
  readonly control?: ReactNode;
  readonly children?: ReactNode;
}) {
  const configurePromptEnhancer =
    feature.id === "promptEnhancer" && isFeatureEnabled(feature, controller.state) ? (
      <Button
        variant="outline"
        size="xs"
        render={<Link to="/settings/chat" hash="prompt-enhancer" />}
      >
        Configure prompt enhancer
      </Button>
    ) : null;
  return (
    <OmnitrixFeatureCard
      feature={feature}
      state={controller.state}
      context={controller.context}
      overlayStatus={controller.overlayStatus}
      saving={controller.saving}
      onApply={(patch) => void controller.apply(patch)}
      {...(optionIds ? { optionIds } : {})}
      headerExtra={headerExtra}
      control={control}
    >
      {Children.toArray(children).length > 0 ? children : configurePromptEnhancer}
    </OmnitrixFeatureCard>
  );
}

function desktopAction(): NonNullable<Window["desktopBridge"]>["omnitrix"] | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.omnitrix;
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────

function StatusTile({
  label,
  value,
  tone,
  onClick,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone: "on" | "off" | "warn";
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-start gap-0.5 rounded-xl border border-border/80 bg-card px-3 py-2.5 text-left transition hover:border-emerald-500/40"
    >
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span
        className={cn(
          "text-sm font-semibold",
          tone === "on" && "text-emerald-600 dark:text-emerald-400",
          tone === "warn" && "text-amber-600 dark:text-amber-400",
          tone === "off" && "text-foreground",
        )}
      >
        {value}
      </span>
    </button>
  );
}

function OverviewPage({
  controller,
  onOpenPage,
}: {
  readonly controller: OmnitrixSettingsController;
  readonly onOpenPage: (page: OmnitrixSettingsPage) => void;
}) {
  const { state, context, saving } = controller;
  const walkthrough = useOmnitrixWalkthroughRecord();
  const bridge = desktopAction();
  const watchOn = state.config.modules.flyingWatch.enabled;
  const notchOn = state.config.modules.notchHud.enabled;
  const notchProblem = notchOn ? notchUnavailableReason(state, context) : null;
  const quickChatOn = state.config.modules.quickChat.enabled && notchOn && !notchProblem;
  const switchable = OMNITRIX_FEATURES.filter(
    (feature) => feature.enabled && isFeatureAvailable(feature, context),
  );
  const onCount = switchable.filter((feature) => isFeatureEnabled(feature, state)).length;
  const preset = matchingPreset(state, context);

  return (
    <div className="space-y-5">
      <PageHeader
        title="T3 Omnitrix"
        description="A watch and a notch that show what your agents are doing, plus extras for chat, previews and models. Turn on only what you want."
      />

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <StatusTile
          label="Watch"
          value={watchOn ? "On" : "Off"}
          tone={watchOn ? "on" : "off"}
          onClick={() => onOpenPage("watch")}
        />
        <StatusTile
          label="Notch"
          value={
            !context.desktop
              ? "Desktop app only"
              : notchOn
                ? notchProblem
                  ? "Hidden (no notch)"
                  : "On"
                : context.notchDetected === false
                  ? "Off (no notch)"
                  : "Off"
          }
          tone={notchOn ? (notchProblem ? "warn" : "on") : "off"}
          onClick={() => onOpenPage("notch")}
        />
        <StatusTile
          label="Shortcuts"
          value={state.dial.globalHotkeysEnabled ? "On" : "Off"}
          tone={state.dial.globalHotkeysEnabled ? "on" : "off"}
          onClick={() => onOpenPage("hotkeys")}
        />
        <StatusTile
          label="Features on"
          value={`${onCount} of ${switchable.length}`}
          tone="off"
          onClick={() => onOpenPage("features")}
        />
      </div>

      {bridge ? (
        <div className="flex flex-wrap gap-2">
          {watchOn && bridge.summonDial ? (
            <Button size="sm" variant="outline" onClick={() => void bridge.summonDial?.(true)}>
              <Disc3Icon className="size-3.5" />
              Show the watch
            </Button>
          ) : null}
          {notchOn && !notchProblem ? (
            <Button size="sm" variant="outline" onClick={() => void bridge.previewNotchPeek()}>
              <PanelTopIcon className="size-3.5" />
              Preview a notch peek
            </Button>
          ) : null}
          {quickChatOn ? (
            <Button size="sm" variant="outline" onClick={() => void bridge.toggleQuickChat(true)}>
              <MessageSquareIcon className="size-3.5" />
              Open Quick Chat
            </Button>
          ) : null}
        </div>
      ) : null}

      <section className="space-y-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Start from a preset</h3>
          <p className="text-xs text-muted-foreground">
            Sets the surfaces and features in one click. Clipboard history and shortcuts are left as
            they are.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {OMNITRIX_PRESETS.map((entry) => {
            const selected = preset === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={selected}
                disabled={saving}
                onClick={() => void controller.apply(presetPatch(entry.id, context))}
                className={cn(
                  "rounded-xl border p-3 text-left transition disabled:opacity-60",
                  selected
                    ? "border-emerald-500/50 bg-emerald-500/8"
                    : "border-border/80 bg-card hover:border-emerald-500/30",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{entry.name}</span>
                  {selected ? (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Current
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                  {entry.description}
                </p>
              </button>
            );
          })}
        </div>
        {preset === null ? (
          <p className="text-[11px] text-muted-foreground">You're on a custom setup.</p>
        ) : null}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card p-3.5">
        <div className="flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground">
            <CompassIcon className="size-4" />
          </span>
          <div>
            <div className="text-sm font-semibold text-foreground">Welcome tour</div>
            <div className="text-xs text-muted-foreground">
              {walkthrough.seenAt
                ? "Five short screens on the watch, the notch and updates, where you pick what to turn on."
                : "You haven't taken the tour yet. It takes under a minute."}
            </div>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => openOmnitrixWalkthrough()}>
          {walkthrough.seenAt ? "Take the tour again" : "Start the tour"}
        </Button>
      </section>
    </div>
  );
}

// ── Surfaces ─────────────────────────────────────────────────────────────────────────────────────

function WatchPage({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const features = featuresForPage("watch");
  const bridge = desktopAction();
  const watchOn = controller.state.config.modules.flyingWatch.enabled;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Watch"
        description="The Omnitrix watch floats over T3 (or every app) and opens a wheel of quick actions."
        features={features}
        controller={controller}
      />
      <OmnitrixWatchPreview state={controller.state} />
      {features.map((feature) => (
        <FeatureCard key={feature.id} controller={controller} feature={feature}>
          {feature.id === "watch" &&
          watchOn &&
          bridge &&
          (bridge.summonDial || bridge.resetDialPosition) ? (
            <div className="flex flex-wrap gap-2">
              {bridge.summonDial ? (
                <Button size="xs" variant="outline" onClick={() => void bridge.summonDial?.(true)}>
                  Show it now
                </Button>
              ) : null}
              {bridge.resetDialPosition ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void bridge.resetDialPosition?.()}
                >
                  Move it back to the corner
                </Button>
              ) : null}
            </div>
          ) : null}
        </FeatureCard>
      ))}
      {watchOn ? <OmnitrixWheelPlaylistSection /> : null}
    </div>
  );
}

function NotchPage({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const features = featuresForPage("notch");
  const projects = useProjects();
  const { state, context } = controller;
  const bridge = desktopAction();
  const notchReady =
    state.config.modules.notchHud.enabled && !notchUnavailableReason(state, context);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Notch"
        description={
          context.notchDetected === false
            ? "This Mac has no camera notch. The notch drawer can still show as a slim pill at the top of the screen."
            : "The notch drawer shows your threads, approvals, usage and pull requests at the top of the screen."
        }
        features={features}
        controller={controller}
      />
      {context.desktop ? (
        <OmnitrixNotchPreview state={state} notchDetected={context.notchDetected} />
      ) : null}
      {features.map((feature) => (
        <FeatureCard key={feature.id} controller={controller} feature={feature}>
          {feature.id === "notch" && notchReady ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs">
                Default project
                <select
                  className="max-w-52 rounded-md border border-border bg-background px-2 py-1"
                  value={state.notch.defaultProject}
                  onChange={(event) =>
                    void controller.apply({ notch: { defaultProject: event.target.value } })
                  }
                >
                  <option value="">All projects</option>
                  {projects.map((project) => {
                    const key = project.environmentId + "::" + project.id;
                    return (
                      <option key={key} value={key}>
                        {project.title}
                      </option>
                    );
                  })}
                </select>
              </label>
              {bridge ? (
                <Button size="xs" variant="outline" onClick={() => void bridge.previewNotchPeek()}>
                  Preview a peek
                </Button>
              ) : null}
            </div>
          ) : null}
        </FeatureCard>
      ))}
    </div>
  );
}

// ── Features ─────────────────────────────────────────────────────────────────────────────────────

function StayAwakeFeatureCard({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const feature = getOmnitrixFeature("stayAwake");
  return (
    <div className="@2xl:col-span-2">
      <FeatureCard controller={controller} feature={feature}>
        {isFeatureEnabled(feature, controller.state) ? (
          <OmnitrixStayAwakeSection
            prefs={controller.state.config.modules.stayAwake}
            onChange={(patch) =>
              void controller.apply({ server: { modules: { stayAwake: patch } } })
            }
          />
        ) : null}
      </FeatureCard>
    </div>
  );
}

const FEATURE_CATEGORIES = ["workspace", "previews", "ai", "everywhere"] as const;

function FeaturesPage({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const features = featuresForPage("features");
  const [category, setCategory] = useState<"all" | (typeof FEATURE_CATEGORIES)[number]>("all");
  const groups = category === "all" ? FEATURE_CATEGORIES : [category];
  const hash = useLocation({ select: (location) => location.hash });
  // A link to one feature lands on its card, not at the top of the list.
  const reveal = (page: HTMLDivElement | null) => {
    if (!hash.startsWith("omnitrix-feature-")) return;
    page?.querySelector(`[id="${hash}"]`)?.scrollIntoView({ block: "center" });
  };
  return (
    <div ref={reveal} className="@container space-y-5">
      <PageHeader
        title="Features"
        description="Choose the workspace, chat, and model tools you want to use."
        features={features}
        controller={controller}
      />
      <div role="group" aria-label="Feature categories" className="flex flex-wrap gap-2">
        {(["all", ...FEATURE_CATEGORIES] as const).map((group) => (
          <Button
            key={group}
            size="sm-pill"
            variant={category === group ? "secondary" : "outline"}
            aria-pressed={category === group}
            onClick={() => setCategory(group)}
          >
            {group === "all" ? "All features" : OMNITRIX_FEATURE_GROUP_LABELS[group]}
          </Button>
        ))}
      </div>
      {groups.map((group) => (
        <section key={group} className="space-y-2">
          {category === "all" ? (
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {OMNITRIX_FEATURE_GROUP_LABELS[group]}
            </h3>
          ) : null}
          <div className={cn("grid gap-2", group !== "everywhere" && "@2xl:grid-cols-2")}>
            {group === "workspace" ? <StayAwakeFeatureCard controller={controller} /> : null}
            {features
              .filter((feature) => feature.group === group && feature.id !== "stayAwake")
              .map((feature) => (
                <FeatureCard key={feature.id} controller={controller} feature={feature}>
                  {feature.id === "testerCore" && isFeatureEnabled(feature, controller.state) ? (
                    <OmnitrixTesterSection environmentId={controller.environmentId} />
                  ) : null}
                  {feature.id === "desktopControl" &&
                  isFeatureEnabled(feature, controller.state) ? (
                    <OmnitrixDesktopSection environmentId={controller.environmentId} />
                  ) : null}
                  {feature.id === "pooledUsage" ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        render={<Link to="/usage" search={{ metric: "limits" }} />}
                      >
                        Manage usage limits
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        render={<Link to="/usage" search={{ metric: "tokens" }} />}
                      >
                        Token history
                      </Button>
                    </div>
                  ) : null}
                </FeatureCard>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function HotkeysPage({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const features = featuresForPage("hotkeys");
  return (
    <div className="space-y-4">
      <PageHeader
        title="Hotkeys"
        description="Shortcuts that work from any app. If a shortcut shows as taken, another app (often Raycast or Alfred) already uses it: pick a different one."
        features={features}
        controller={controller}
      />
      {features.map((feature) => (
        <FeatureCard key={feature.id} controller={controller} feature={feature} />
      ))}
      <p className="text-[11px] text-muted-foreground">
        Shortcuts inside T3 itself are in Settings → Keyboard.
      </p>
    </div>
  );
}

function ConnectionsPage({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const { state, context, overlayStatus } = controller;
  const [jetrayBusy, setJetrayBusy] = useState(false);
  const [jetrayError, setJetrayError] = useState("");
  const runJetray = async (action: "link" | "unlink") => {
    const bridge = desktopAction();
    const call = action === "link" ? bridge?.linkJetray : bridge?.unlinkJetray;
    if (!call) return;
    setJetrayError("");
    setJetrayBusy(true);
    try {
      const result = await call();
      if (result === false || (typeof result === "object" && !result.ok)) {
        setJetrayError(
          typeof result === "object" && result.error
            ? result.error
            : "Couldn’t update the Raycast connection. Try again.",
        );
      }
      await controller.refreshOverlayStatus();
    } catch {
      setJetrayError("Couldn’t update the Raycast connection. Try again.");
    } finally {
      setJetrayBusy(false);
    }
  };
  const openDesign = getOmnitrixFeature("openDesign");
  const brainstorm = getOmnitrixFeature("brainstorm");
  const jetray = getOmnitrixFeature("jetray");
  const chromastone = getOmnitrixFeature("chromastone");
  return (
    <div className="space-y-4">
      <PageHeader
        title="Connections"
        description="Optional apps Omnitrix can work with. Nothing here is needed for the watch or the notch."
        features={[openDesign, brainstorm]}
        controller={controller}
      />
      <FeatureCard controller={controller} feature={brainstorm}>
        {isFeatureEnabled(brainstorm, state) ? <OmnitrixBrainstormSection /> : null}
      </FeatureCard>
      <FeatureCard controller={controller} feature={openDesign}>
        {isFeatureEnabled(openDesign, state) ? <OmnitrixOpenDesignSection /> : null}
      </FeatureCard>
      <FeatureCard
        controller={controller}
        feature={jetray}
        headerExtra={
          overlayStatus?.jetrayLinked ? (
            <span className="rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
              Linked
            </span>
          ) : null
        }
        control={
          context.raycastInstalled || overlayStatus?.jetrayLinked ? (
            <OmnitrixJetrayLinkButton
              overlayStatus={overlayStatus}
              busy={jetrayBusy}
              onLink={() => void runJetray("link")}
              onUnlink={() => void runJetray("unlink")}
            />
          ) : null
        }
      >
        {jetrayError ? (
          <p className="mb-3 text-xs text-destructive" role="alert">
            {jetrayError}
          </p>
        ) : null}
        <OmnitrixJetraySection
          raycastInstalled={context.raycastInstalled}
          overlayStatus={overlayStatus}
          onCheckRaycast={controller.recheckRaycast}
        />
      </FeatureCard>
      <FeatureCard controller={controller} feature={chromastone}>
        <OmnitrixChromastoneSection />
      </FeatureCard>
    </div>
  );
}

function UpdatesPage({ controller }: { readonly controller: OmnitrixSettingsController }) {
  const { context, overlayStatus, state } = controller;
  const { snapshot } = useOmnitrixUpdateState();
  const installedBuildAt = overlayStatus?.installedBuildAt;
  const rows: ReadonlyArray<readonly [string, string]> = [
    ["App", context.desktop ? "T3 Omnitrix desktop app" : "Web (no desktop features)"],
    ["Platform", overlayStatus?.platform ?? (context.desktop ? "Checking..." : "Browser")],
    [
      "Camera notch",
      context.notchDetected === null
        ? "Unknown"
        : context.notchDetected
          ? "Detected"
          : "Not detected",
    ],
    ["Raycast", context.raycastInstalled ? "Installed" : "Not found"],
    ["Official T3 Code", snapshot?.officialInstalled ?? "Not found"],
    ["Omnitrix is built on", snapshot?.omnitrixInstalledBase ?? "Unknown"],
    [
      "Shortcuts in use",
      state.dial.globalHotkeysEnabled
        ? [
            overlayStatus?.hotkeyRegistered,
            overlayStatus?.dialHotkeyRegistered,
            overlayStatus?.notchDrawerHotkey,
          ]
            .filter((key): key is string => Boolean(key))
            .map(formatAccelerator)
            .join(", ") || "None"
        : "None (turned off)",
    ],
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Updates and about" />
      <CustomUpdateSection
        key={controller.environmentId}
        environmentId={controller.environmentId}
      />
      <details className="group rounded-xl border border-border/80 bg-card text-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-2.5 font-medium text-foreground [&::-webkit-details-marker]:hidden">
          About this device
          <ChevronDownIcon className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <dl className="divide-y divide-border/60 border-t border-border/60">
          {installedBuildAt ? (
            <div className="flex items-center justify-between gap-4 px-3.5 py-2">
              <dt className="text-muted-foreground">Installed build</dt>
              <dd className="text-right font-medium text-foreground">
                <time dateTime={installedBuildAt}>
                  {new Intl.DateTimeFormat(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(installedBuildAt))}
                </time>
              </dd>
            </div>
          ) : null}
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-4 px-3.5 py-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

// ── Search ───────────────────────────────────────────────────────────────────────────────────────

function SearchResults({
  controller,
  query,
  onOpenPage,
}: {
  readonly controller: OmnitrixSettingsController;
  readonly query: string;
  readonly onOpenPage: (page: OmnitrixSettingsPage) => void;
}) {
  const results = searchOmnitrixFeatures(query).filter((result) =>
    isFeatureAvailable(result.feature, controller.context),
  );
  return (
    <div className="space-y-3">
      <PageHeader
        title={`Results for "${query.trim()}"`}
        description={
          results.length === 0
            ? "Nothing matches. Try a word like notch, clipboard, hotkey or usage."
            : "Change settings right here, or open the page they live on."
        }
      />
      {results.map((result) => (
        <FeatureCard
          key={result.feature.id}
          controller={controller}
          feature={result.feature}
          optionIds={result.optionIds}
          headerExtra={
            <button
              type="button"
              onClick={() => onOpenPage(result.feature.page)}
              className="rounded-full border border-border/80 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
            >
              {omnitrixPageLabel(result.feature.page)} →
            </button>
          }
        />
      ))}
      {results.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
          <OmnitrixFeatureIconTile icon="sparkles" enabled={false} size="sm" />
          No Omnitrix setting matches.
        </div>
      ) : null}
    </div>
  );
}

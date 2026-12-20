import {
  Disc3Icon,
  DownloadIcon,
  HomeIcon,
  KeyboardIcon,
  LayoutGridIcon,
  PanelTopIcon,
  PlugIcon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";
import type { OmnitrixSettingsPage } from "./omnitrixFeatures";

export const OMNITRIX_PAGES: ReadonlyArray<{
  readonly id: OmnitrixSettingsPage;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly section?: string;
}> = [
  { id: "overview", label: "Overview", icon: HomeIcon },
  { id: "watch", label: "Watch", icon: Disc3Icon, section: "Surfaces" },
  { id: "notch", label: "Notch", icon: PanelTopIcon, section: "Surfaces" },
  { id: "features", label: "Features", icon: LayoutGridIcon, section: "Features" },
  { id: "hotkeys", label: "Hotkeys", icon: KeyboardIcon, section: "Features" },
  { id: "connections", label: "Connections", icon: PlugIcon, section: "More" },
  { id: "updates", label: "Updates and about", icon: DownloadIcon, section: "More" },
];

export function omnitrixPageLabel(page: OmnitrixSettingsPage): string {
  return OMNITRIX_PAGES.find((entry) => entry.id === page)?.label ?? page;
}

interface OmnitrixSettingsRailProps {
  readonly activePage: OmnitrixSettingsPage;
  readonly onPageChange: (page: OmnitrixSettingsPage) => void;
  readonly changedPages: ReadonlySet<OmnitrixSettingsPage>;
  readonly searchQuery: string;
  readonly onSearchChange: (value: string) => void;
}

/** Left rail: search plus one entry per page. Collapses into a horizontal strip on narrow windows. */
export function OmnitrixSettingsRail({
  activePage,
  onPageChange,
  changedPages,
  searchQuery,
  onSearchChange,
}: OmnitrixSettingsRailProps) {
  let lastSection: string | undefined;
  return (
    <nav
      aria-label="Omnitrix settings"
      className="flex flex-col gap-2 md:sticky md:top-0 md:w-48 md:shrink-0 md:self-start"
    >
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onSearchChange("");
          }}
          placeholder="Search Omnitrix"
          aria-label="Search Omnitrix settings"
          className="w-full rounded-lg border border-border/70 bg-card py-1.5 pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground/70 focus:border-emerald-500/50 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
      </div>
      <div
        role="tablist"
        aria-orientation="vertical"
        className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
      >
        {OMNITRIX_PAGES.map((page) => {
          const Icon = page.icon;
          const active = !searchQuery && activePage === page.id;
          const header =
            page.section && page.section !== lastSection ? (
              <div
                key={`${page.section}-header`}
                className="mt-2 hidden px-2.5 text-[10px] font-semibold tracking-wide text-muted-foreground/80 uppercase md:block"
              >
                {page.section}
              </div>
            ) : null;
          lastSection = page.section;
          return [
            header,
            <button
              key={page.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                onSearchChange("");
                onPageChange(page.id);
              }}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition",
                active
                  ? "bg-emerald-500/12 font-semibold text-emerald-600 dark:text-emerald-400"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="flex-1 truncate">{page.label}</span>
              {changedPages.has(page.id) ? (
                <span
                  title="Changed from default"
                  className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                />
              ) : null}
            </button>,
          ];
        })}
      </div>
    </nav>
  );
}

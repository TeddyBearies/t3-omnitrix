import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { useGT } from "gt-react";
import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

import { keepClearOfWatch } from "~/components/omnitrix/omnitrixKeepClear";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { RadioGroup } from "~/components/ui/radio-group";
import { Switch } from "~/components/ui/switch";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

/** A question's answers as cards. Arrow keys move between them, like any radio group. */
export function CardChoices(props: {
  readonly label: string;
  readonly value: string | null;
  readonly onChange: (value: string) => void;
  readonly columns?: 1 | 2;
  readonly children: ReactNode;
}) {
  return (
    <RadioGroup
      aria-label={props.label}
      value={props.value}
      onValueChange={(value) => props.onChange(String(value))}
    >
      <div
        className={cn("grid grid-cols-1 gap-2", props.columns !== 1 && "@md/tester:grid-cols-2")}
      >
        {props.children}
      </div>
    </RadioGroup>
  );
}

export function ChoiceCard(props: {
  readonly value: string;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly icon?: LucideIcon | undefined;
  readonly status?:
    | { readonly tone: "good" | "attention" | "quiet"; readonly text: string }
    | undefined;
  readonly badge?: string | undefined;
  readonly disabled?: boolean;
  /** A click or tap, not the arrow keys, which only pass over the cards. */
  readonly onPress?: (() => void) | undefined;
}) {
  const Icon = props.icon;
  return (
    <RadioPrimitive.Root
      value={props.value}
      disabled={props.disabled ?? false}
      onClick={(event) => {
        if (event.detail > 0) props.onPress?.();
      }}
      className={cn(
        "flex min-h-11 w-full min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left outline-none transition-colors",
        "hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        "data-checked:border-primary data-checked:bg-primary/6 data-checked:ring-1 data-checked:ring-inset data-checked:ring-primary data-checked:focus-visible:ring-2",
        "data-disabled:cursor-not-allowed data-disabled:opacity-64 data-disabled:hover:bg-card",
      )}
    >
      {Icon ? <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 font-medium text-foreground text-sm">{props.title}</span>
          {props.badge ? (
            <span className="shrink-0 text-muted-foreground text-xs">{props.badge}</span>
          ) : null}
        </span>
        {props.detail ? (
          <span className="mt-0.5 block text-muted-foreground text-xs leading-relaxed">
            {props.detail}
          </span>
        ) : null}
        {props.status ? (
          <span
            className={cn(
              "mt-1 block text-xs",
              props.status.tone === "good" && "text-success-foreground",
              props.status.tone === "attention" && "text-warning-foreground",
              props.status.tone === "quiet" && "text-muted-foreground",
            )}
          >
            {props.status.text}
          </span>
        ) : null}
      </span>
    </RadioPrimitive.Root>
  );
}

/** Points at the one thing that needs the person now. It stays out of the way when nothing does. */
export function NextUp(props: { readonly active: boolean; readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <div
      data-next={props.active || undefined}
      className={cn(
        "relative rounded-xl transition-shadow duration-200 motion-reduce:transition-none",
        props.active && "tester-next-glow -mx-2 p-2 pt-3.5",
      )}
    >
      {props.active ? (
        <span className="-top-2.5 absolute left-3 z-10 rounded-full bg-primary px-2 py-0.5 font-medium text-primary-foreground text-xs">
          {gt("Next")}
        </span>
      ) : null}
      {props.children}
    </div>
  );
}

/** The footer's main button. It glows once nothing else needs the person first. */
export function NextButton(props: { readonly active: boolean; readonly children: ReactNode }) {
  return (
    <span className={cn("ml-auto inline-flex rounded-lg", props.active && "tester-next-glow")}>
      {props.children}
    </span>
  );
}

/** A short choice where every option fits on one line. */
export function Segments<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      aria-label={props.label}
      value={[props.value]}
      onValueChange={(next) => {
        const value = next[0] as T | undefined;
        if (value !== undefined) props.onChange(value);
      }}
      className="max-w-full flex-wrap"
    >
      {props.options.map((option) => (
        <Toggle key={option.value} value={option.value}>
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

export function Field(props: {
  readonly label: string;
  readonly help?: string | undefined;
  /** The help says what's wrong with the answer. */
  readonly invalid?: boolean;
  readonly children: (ids: {
    readonly id: string;
    readonly describedBy: string | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium text-foreground text-sm">
        {props.label}
      </label>
      {props.children({ id, describedBy: props.help ? helpId : undefined })}
      {props.help ? (
        <p
          id={helpId}
          role={props.invalid === undefined ? undefined : "status"}
          className={cn(
            "text-xs leading-relaxed",
            props.invalid ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {props.help}
        </p>
      ) : null}
    </div>
  );
}

/** A group of related controls under one step. */
export function Group(props: {
  readonly title: string;
  readonly help?: string | undefined;
  /** Puts a small control beside its title when there's room. */
  readonly inline?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section
      className={
        props.inline
          ? "flex flex-col items-start gap-2 @md/tester:flex-row @md/tester:items-center @md/tester:justify-between @md/tester:gap-6"
          : "space-y-2"
      }
    >
      <div className="min-w-0">
        <h4 className="font-medium text-foreground text-sm">{props.title}</h4>
        {props.help ? <p className="mt-0.5 text-muted-foreground text-xs">{props.help}</p> : null}
      </div>
      {props.children}
    </section>
  );
}

export function SwitchRow(props: {
  readonly label: string;
  readonly help?: string | undefined;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-1">
      <span className="min-w-0">
        <span id={id} className="block text-foreground text-sm">
          {props.label}
        </span>
        {props.help ? (
          <span className="block text-muted-foreground text-xs leading-relaxed">{props.help}</span>
        ) : null}
      </span>
      <Switch
        size="sm"
        className="mt-0.5"
        aria-labelledby={id}
        checked={props.checked}
        onCheckedChange={(checked) => props.onChange(checked)}
      />
    </div>
  );
}

/** Controls nobody has to touch. It opens by itself when one of them holds an answer. */
export function MoreOptions(props: {
  readonly label: string;
  readonly defaultOpen?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible defaultOpen={props.defaultOpen ?? false}>
      <CollapsibleTrigger className="group flex min-h-8 items-center gap-1.5 rounded-md text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon
          className="size-3.5 transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
          aria-hidden
        />
        {props.label}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="space-y-4 p-1 pt-3">{props.children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The frame every Tester screen shares: content that scrolls above actions that don't move. */
export function Screen(props: {
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly notice?: ReactNode;
  readonly fill?: boolean;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {props.fill ? (
        <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
      ) : (
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          {/* The room at the end lets the last control scroll clear of the floating Omnitrix. */}
          <div className="mx-auto w-full max-w-[632px] px-4 pt-4 pb-24">{props.children}</div>
        </div>
      )}
      <footer ref={keepClearOfWatch} className="shrink-0 border-border border-t bg-background py-3">
        {props.notice ? <div className="px-4">{props.notice}</div> : null}
        <div
          className={cn(
            "mx-auto flex w-full flex-wrap items-center gap-x-1 gap-y-2 px-4 @md/tester:gap-x-2",
            !props.fill && "max-w-[632px]",
          )}
        >
          {props.footer}
        </div>
      </footer>
    </div>
  );
}

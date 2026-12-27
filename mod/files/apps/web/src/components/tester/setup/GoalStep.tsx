import type {
  TesterRunMode,
  TesterSavedTest,
  TesterSetup,
  TesterSuggestionsResult,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  CompassIcon,
  FileCheckIcon,
  GitCompareIcon,
  PlusIcon,
  WandIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import type { TesterAnswer, TesterSetupPatch } from "~/testerPreferencesStore";
import { CardChoices, ChoiceCard, Field, Group, MoreOptions, NextUp } from "../parts";
import { goalLabel, type NextField, savedTestsFor } from "./setupFlow.logic";

const MAX_CHECKS = 8;

export function GoalStep(props: {
  readonly setup: TesterSetup;
  readonly suggestions: TesterSuggestionsResult | null;
  /** Which control needs the person now. */
  readonly next: NextField | null;
  /** Null when no model can write checks, which hides the offer. */
  readonly onSuggestChecks: (() => Promise<ReadonlyArray<string> | null>) | null;
  readonly onAnswer: (patch: TesterSetupPatch, chosen: ReadonlyArray<TesterAnswer>) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { setup, suggestions, onAnswer } = props;
  const changed = suggestions?.touchedFiles?.length ?? 0;
  const savedTests = savedTestsFor(setup.surfaceKind, suggestions);
  const hasTips = Boolean(setup.hint || setup.successCriteria || setup.expectedText);

  return (
    <div className="space-y-5">
      <CardChoices
        label={gt("Goal")}
        value={setup.runMode}
        onChange={(runMode) => onAnswer({ runMode: runMode as TesterRunMode }, ["goal"])}
      >
        <ChoiceCard
          value="diff-sweep"
          icon={GitCompareIcon}
          title={goalLabel("diff-sweep", resolve)}
          detail={
            suggestions === null
              ? gt("Looking at your changes…")
              : changed > 0
                ? gt(
                    "Suggested from {count, plural, one {# changed file} other {# changed files}}",
                    {
                      count: changed,
                    },
                  )
                : gt("No changed files found, so you write the checks")
          }
        />
        <ChoiceCard
          value="goal"
          icon={TargetIcon}
          title={goalLabel("goal", resolve)}
          detail={gt("Describe it in your own words")}
        />
        <ChoiceCard
          value="exploratory"
          icon={CompassIcon}
          title={goalLabel("exploratory", resolve)}
          detail={gt("It explores without a script")}
        />
        <ChoiceCard
          value="regression-suite"
          icon={FileCheckIcon}
          title={goalLabel("regression-suite", resolve)}
          detail={
            savedTests.length > 0
              ? gt("{count, plural, one {# test file} other {# test files}} in this project", {
                  count: savedTests.length,
                })
              : gt("No test files found in this project")
          }
        />
      </CardChoices>

      {setup.runMode === "diff-sweep" ? (
        <NextUp active={props.next === "checks" && suggestions !== null}>
          <CheckList
            checks={setup.checks ?? []}
            onChange={(checks) => onAnswer({ checks }, ["goal", "checks"])}
            onSuggest={props.onSuggestChecks}
          />
        </NextUp>
      ) : null}

      {setup.runMode === "goal" ? (
        <NextUp active={props.next === "goal"}>
          <Field
            label={gt("What should it do?")}
            help={gt("Write it like you would to a teammate.")}
          >
            {({ id, describedBy }) => (
              <Textarea
                id={id}
                aria-describedby={describedBy}
                rows={3}
                maxLength={1500}
                value={setup.goal}
                placeholder={gt("Apply a coupon at checkout and make sure the total changes")}
                onChange={(event) => onAnswer({ goal: event.target.value }, ["goal"])}
              />
            )}
          </Field>
        </NextUp>
      ) : null}

      {setup.runMode === "exploratory" ? (
        <Field label={gt("Anything to focus on or avoid? (optional)")}>
          {({ id }) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={1500}
              value={setup.goal}
              placeholder={gt("Focus on settings. Don't delete anything.")}
              onChange={(event) => onAnswer({ goal: event.target.value }, ["goal"])}
            />
          )}
        </Field>
      ) : null}

      {setup.runMode === "regression-suite" ? (
        <SavedTests
          tests={savedTests}
          value={setup.specFilter}
          onChange={(specFilter) => onAnswer({ specFilter }, ["goal"])}
        />
      ) : (
        <MoreOptions label={gt("More options")} defaultOpen={hasTips}>
          <Field label={gt("It passes when…")}>
            {({ id }) => (
              <Input
                id={id}
                maxLength={800}
                value={setup.successCriteria}
                placeholder={gt("The total goes down and no error shows")}
                onChange={(event) => onAnswer({ successCriteria: event.target.value }, [])}
              />
            )}
          </Field>
          <Field
            label={gt("This text should appear")}
            help={gt(
              "Counts only after Juryrigg has done something, and only when there's one check.",
            )}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                maxLength={400}
                value={setup.expectedText}
                onChange={(event) => onAnswer({ expectedText: event.target.value }, [])}
              />
            )}
          </Field>
          <Field label={gt("Tips for Juryrigg")}>
            {({ id }) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={800}
                value={setup.hint}
                placeholder={gt("The coupon box is under Order summary. Try SAVE20.")}
                onChange={(event) => onAnswer({ hint: event.target.value }, [])}
              />
            )}
          </Field>
        </MoreOptions>
      )}
    </div>
  );
}

function CheckList(props: {
  readonly checks: ReadonlyArray<string>;
  readonly onChange: (checks: ReadonlyArray<string>) => void;
  readonly onSuggest: (() => Promise<ReadonlyArray<string> | null>) | null;
}) {
  const gt = useGT();
  const { checks, onChange, onSuggest } = props;
  const [thinking, setThinking] = useState(false);
  const listRef = useRef<HTMLOListElement | null>(null);
  const focusLast = () =>
    requestAnimationFrame(() =>
      [...(listRef.current?.querySelectorAll("input") ?? [])].at(-1)?.focus(),
    );
  const add = () => {
    onChange([...checks, ""]);
    focusLast();
  };

  return (
    <Group title={gt("It will run these checks")} help={gt("Edit them however you like.")}>
      <ol ref={listRef} className="space-y-1.5">
        {checks.map((check, index) => (
          // The position is the only identity a line has while its text is being edited.
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} className="flex items-center gap-1.5">
            <Input
              aria-label={gt("Check {number}", { number: index + 1 })}
              value={check}
              maxLength={300}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !check.trim() || checks.length >= MAX_CHECKS) return;
                event.preventDefault();
                add();
              }}
              onChange={(event) =>
                onChange(checks.map((line, at) => (at === index ? event.target.value : line)))
              }
            />
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt("Remove check {number}", { number: index + 1 })}
              onClick={() => onChange(checks.filter((_, at) => at !== index))}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={checks.length >= MAX_CHECKS} onClick={add}>
          <PlusIcon />
          {gt("Add a check")}
        </Button>
        {onSuggest ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={thinking}
            onClick={async () => {
              setThinking(true);
              const better = await onSuggest();
              setThinking(false);
              if (better?.length) onChange(better.slice(0, MAX_CHECKS));
            }}
          >
            {thinking ? <Spinner /> : <WandIcon />}
            {thinking ? gt("Reading your changes…") : gt("Suggest better checks")}
          </Button>
        ) : null}
      </div>
    </Group>
  );
}

function SavedTests(props: {
  readonly tests: ReadonlyArray<TesterSavedTest>;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const { tests, value, onChange } = props;
  const [search, setSearch] = useState("");
  const lines = value.split("\n").filter(Boolean);
  const picked = new Set(lines);
  const paths = new Set(tests.map((test) => test.path));
  const typedFilter = lines.length > 0 && !lines.some((line) => paths.has(line));
  const needle = search.trim().toLowerCase();
  const shown = tests.filter((test) => test.path.toLowerCase().includes(needle));

  if (tests.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {gt(
          "Saved tests are Playwright, Maestro or Android Journey files that live in the project, and there are none here yet. Pick another goal, or run a command such as npm test in the next step.",
        )}
      </p>
    );
  }
  const toggle = (path: string) => {
    const next = tests.filter((test) => picked.has(test.path) !== (test.path === path));
    onChange(next.map((test) => test.path).join("\n"));
  };
  return (
    <Group title={gt("Which tests?")}>
      <label className="flex min-h-8 items-center gap-2.5 text-foreground text-sm">
        <Checkbox checked={lines.length === 0} onCheckedChange={() => onChange("")} />
        {gt("All of them ({count})", { count: tests.length })}
      </label>
      {tests.length > 8 ? (
        <Input
          type="search"
          size="sm"
          aria-label={gt("Search tests")}
          placeholder={gt("Search tests")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      <ul className="max-h-56 overflow-y-auto rounded-lg border border-border">
        {shown.map((test) => (
          <li key={test.path}>
            <label className="flex min-h-9 items-center gap-2.5 px-3 py-1.5 hover:bg-accent/50">
              <Checkbox checked={picked.has(test.path)} onCheckedChange={() => toggle(test.path)} />
              <span className="min-w-0">
                <span className="block truncate text-foreground text-sm">{test.name}</span>
                <span className="block truncate text-muted-foreground text-xs">{test.path}</span>
              </span>
            </label>
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="px-3 py-2 text-muted-foreground text-sm">{gt("No tests match.")}</li>
        ) : null}
      </ul>
      <MoreOptions label={gt("More options")} defaultOpen={typedFilter}>
        <Field label={gt("Filter by file name")} help={gt("Replaces the picks above.")}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              value={typedFilter ? value : ""}
              placeholder="checkout"
              onChange={(event) => onChange(event.target.value)}
            />
          )}
        </Field>
      </MoreOptions>
    </Group>
  );
}

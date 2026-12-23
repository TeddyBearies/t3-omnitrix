import type { TesterCommand, TesterCommandResult, TesterCustomTester } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Field } from "../parts";

type Command = (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;

/** What a project's tester runs, and the person's OK for it. */
export function CustomTesterDetail(props: {
  readonly tester: TesterCustomTester;
  readonly busy: boolean;
  readonly onCommand: Command;
}) {
  const gt = useGT();
  const { tester } = props;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <code className="block break-all rounded-md bg-muted px-2 py-1.5 font-mono text-foreground text-xs">
        {tester.command}
      </code>
      {tester.allowed ? (
        <p className="text-muted-foreground text-xs">
          {gt("You allowed this command. It asks again if it changes.")}
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-warning-foreground text-xs">
            {gt("It comes from the project's files and will run on your computer.")}
          </p>
          <Button
            size="xs"
            variant="outline"
            disabled={props.busy}
            onClick={() => void props.onCommand({ _tag: "allowTester", command: tester.command })}
          >
            {gt("Allow this command")}
          </Button>
        </div>
      )}
    </div>
  );
}

const EMPTY = { name: "", command: "", results: "" };

export function AddTester(props: {
  readonly busy: boolean;
  readonly onCommand: Command;
  readonly onAdded: (tester: TesterCustomTester) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<typeof EMPTY | null>(null);

  if (!draft) {
    return (
      <Button size="sm" variant="ghost-muted" className="-ms-2.5" onClick={() => setDraft(EMPTY)}>
        <PlusIcon />
        {gt("Add a tester")}
      </Button>
    );
  }

  const ready = draft.name.trim() !== "" && draft.command.trim() !== "";
  const save = async () => {
    const results = draft.results.trim();
    const reply = await props.onCommand({
      _tag: "saveTester",
      name: draft.name.trim(),
      command: draft.command.trim(),
      ...(results ? { results } : {}),
    });
    const added = reply?.state.customTesters?.find((tester) => tester.name === draft.name.trim());
    if (!added) return;
    setDraft(null);
    props.onAdded(added);
  };
  const input = (key: keyof typeof EMPTY, label: string, placeholder: string, help?: string) => (
    <Field label={label} help={help}>
      {({ id, describedBy }) => (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={draft[key]}
          placeholder={placeholder}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
        />
      )}
    </Field>
  );

  return (
    <form
      aria-label={gt("Add a tester")}
      className="space-y-3 rounded-lg border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void save();
      }}
    >
      {input("name", gt("Name"), gt("Checkout tests"))}
      {input(
        "command",
        gt("Command"),
        "npm run test:e2e",
        gt("Runs in this project's folder. It passes when it exits with 0."),
      )}
      {input(
        "results",
        gt("Results file (optional)"),
        "test-results/junit.xml",
        gt("A JUnit XML report, so each failed test is listed on its own."),
      )}
      <p className="text-muted-foreground text-xs">
        {gt("Saved in .omnitrix/testers, so your team gets it too.")}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
          {gt("Cancel")}
        </Button>
        <Button type="submit" size="sm" variant="outline" disabled={props.busy || !ready}>
          {gt("Save tester")}
        </Button>
      </div>
    </form>
  );
}

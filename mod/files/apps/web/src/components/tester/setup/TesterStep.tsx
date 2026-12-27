import type {
  TesterAdapterDescriptor,
  TesterCommand,
  TesterCommandResult,
  TesterCustomTester,
  TesterSetup,
  TesterSetupField,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  BotIcon,
  CloudIcon,
  FlaskConicalIcon,
  type LucideIcon,
  PlayIcon,
  SmartphoneIcon,
  TerminalIcon,
} from "lucide-react";

import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import type { TesterAnswer, TesterSetupPatch } from "~/testerPreferencesStore";
import { CardChoices, ChoiceCard, Field, Group, MoreOptions, NextUp, Segments } from "../parts";
import { AddTester, CustomTesterDetail } from "./CustomTesters";
import { currentTester, groupTesters, type NextField } from "./setupFlow.logic";

/** Decoration only: a tester the panel has never heard of still gets a full card. */
const ICONS: Readonly<Record<string, LucideIcon>> = {
  "omnitrix-vision": BotIcon,
  playwright: PlayIcon,
  "maestro-ad": SmartphoneIcon,
  "mcp-tester": TerminalIcon,
  "cloud-firebase": CloudIcon,
};

/** The one adapter that runs a command; a project's own testers are commands too. */
const COMMAND_TESTER = "mcp-tester";
const PROJECT = "project:";

export function TesterStep(props: {
  readonly setup: TesterSetup;
  readonly testers: ReadonlyArray<TesterAdapterDescriptor>;
  readonly customTesters: ReadonlyArray<TesterCustomTester>;
  readonly busy: boolean;
  readonly onCommand: (action: TesterCommand["action"]) => Promise<TesterCommandResult | null>;
  readonly recommendedId: string | null;
  /** Which control needs the person now. */
  readonly next: NextField | null;
  readonly onAnswer: (patch: TesterSetupPatch, chosen: ReadonlyArray<TesterAnswer>) => void;
}) {
  const gt = useGT();
  const { setup, testers, onAnswer } = props;
  const groups = groupTesters(setup, testers);
  const chosen = currentTester(setup, testers);
  const runsCommands = [...groups.ready, ...groups.needsSetup].some(
    (tester) => tester.id === COMMAND_TESTER,
  );
  const fromProject = runsCommands ? props.customTesters : [];
  const picked =
    setup.provider === COMMAND_TESTER
      ? fromProject.find((tester) => tester.id === setup.providerOptions.customTester)
      : undefined;

  /** A project tester's command never stays behind in the box for your own command. */
  const choose = (provider: string, custom?: TesterCustomTester) => {
    const { customTester, mcpCommand, ...options } = setup.providerOptions;
    onAnswer(
      {
        provider: provider as TesterSetup["provider"],
        providerOptions: custom
          ? { ...options, customTester: custom.id, mcpCommand: custom.command }
          : { ...options, ...(!customTester && mcpCommand ? { mcpCommand } : {}) },
      },
      ["tester"],
    );
  };

  const watchText = (tester: TesterAdapterDescriptor) =>
    tester.watchMode === "live"
      ? gt("Live view")
      : tester.watchMode === "progress"
        ? gt("Shows progress")
        : gt("Shows results");
  const card = (tester: TesterAdapterDescriptor) => {
    const setsUpHere = !tester.available && Boolean(tester.setupFields?.length);
    return (
      <ChoiceCard
        key={tester.id}
        value={tester.id}
        icon={ICONS[tester.id] ?? FlaskConicalIcon}
        title={tester.displayName}
        detail={tester.summary ?? tester.description}
        badge={watchText(tester)}
        status={
          tester.available
            ? {
                tone: "good",
                text: tester.id === props.recommendedId ? gt("Ready, recommended") : gt("Ready"),
              }
            : {
                tone: "attention",
                text: setsUpHere
                  ? gt("Needs a few details")
                  : [tester.unavailableReason, tester.setupAction].filter(Boolean).join(" "),
              }
        }
      />
    );
  };

  return (
    <div className="space-y-5">
      <NextUp active={props.next === "tester"}>
        <CardChoices
          label={gt("Tester")}
          value={picked ? `${PROJECT}${picked.id}` : setup.provider}
          onChange={(value) => {
            if (!value.startsWith(PROJECT)) return choose(value);
            const custom = fromProject.find((tester) => `${PROJECT}${tester.id}` === value);
            if (custom) choose(COMMAND_TESTER, custom);
          }}
        >
          {[...groups.ready, ...groups.needsSetup].map(card)}
          {fromProject.map((tester) => (
            <ChoiceCard
              key={tester.id}
              value={`${PROJECT}${tester.id}`}
              icon={TerminalIcon}
              title={tester.name}
              detail={tester.command}
              badge={gt("This project")}
              status={
                tester.allowed
                  ? { tone: "good", text: gt("Ready") }
                  : { tone: "attention", text: gt("Needs your OK") }
              }
            />
          ))}
        </CardChoices>
      </NextUp>

      {picked ? (
        <CustomTesterDetail tester={picked} busy={props.busy} onCommand={props.onCommand} />
      ) : null}

      {(picked ? [] : (chosen?.setupFields ?? [])).map((field) => (
        <NextUp
          key={`${setup.provider}:${field.key}`}
          active={typeof props.next === "object" && props.next?.setupField === field.key}
        >
          <SetupFieldInput
            field={field}
            value={setup.providerOptions[field.key] ?? field.defaultValue ?? ""}
            onChange={(value) =>
              onAnswer({ providerOptions: { ...setup.providerOptions, [field.key]: value } }, [
                "tester",
              ])
            }
          />
        </NextUp>
      ))}

      {runsCommands ? (
        <AddTester
          busy={props.busy}
          onCommand={props.onCommand}
          onAdded={(tester) => choose(COMMAND_TESTER, tester)}
        />
      ) : null}

      {groups.otherKinds.length > 0 ? (
        <MoreOptions
          label={gt(
            "{count, plural, one {# tester doesn't} other {# testers don't}} fit this app or goal",
            {
              count: groups.otherKinds.length,
            },
          )}
        >
          <TesterList
            testers={groups.otherKinds}
            reason={(tester) =>
              tester.supportedSurfaces.includes(setup.surfaceKind)
                ? gt("Works with a different goal")
                : gt("Works with a different kind of app")
            }
          />
        </MoreOptions>
      ) : null}

      {groups.comingNext.length > 0 ? (
        <Group title={gt("Coming next")}>
          <TesterList
            testers={groups.comingNext}
            reason={(tester) => tester.summary ?? tester.description}
          />
        </Group>
      ) : null}
    </div>
  );
}

function TesterList(props: {
  readonly testers: ReadonlyArray<TesterAdapterDescriptor>;
  readonly reason: (tester: TesterAdapterDescriptor) => string;
}) {
  return (
    <ul className="space-y-1">
      {props.testers.map((tester) => (
        <li key={tester.id} className="text-muted-foreground text-sm">
          <span className="text-foreground">{tester.displayName}</span>
          {": "}
          {props.reason(tester)}
        </li>
      ))}
    </ul>
  );
}

function SetupFieldInput(props: {
  readonly field: TesterSetupField;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const { field, value, onChange } = props;
  if (field.kind === "choice" && field.options && field.options.length <= 3) {
    return (
      <Group title={field.label} help={field.help}>
        <Segments label={field.label} value={value} options={field.options} onChange={onChange} />
      </Group>
    );
  }
  return (
    <Field
      label={field.required ? field.label : gt("{label} (optional)", { label: field.label })}
      help={field.help}
    >
      {({ id, describedBy }) =>
        field.kind === "choice" ? (
          <Select value={value} onValueChange={(next) => onChange(String(next ?? ""))}>
            <SelectTrigger id={id} aria-describedby={describedBy}>
              <SelectValue>
                {(current: string) =>
                  field.options?.find((option) => option.value === current)?.label ?? gt("Choose")
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {field.options?.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : (
          <Input
            id={id}
            aria-describedby={describedBy}
            value={value}
            spellCheck={false}
            autoComplete="off"
            font={field.kind === "text" ? "default" : "mono"}
            {...(field.placeholder ? { placeholder: field.placeholder } : {})}
            onChange={(event) => onChange(event.target.value)}
          />
        )
      }
    </Field>
  );
}

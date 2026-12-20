import { useAtomValue } from "@effect/atom-react";
import { defaultInstanceIdForDriver, ProviderDriverKind } from "@t3tools/contracts";
import { ImportChatsPrompt } from "../../import/ImportChatsPrompt";
import type { EnvironmentId, ProviderInstanceConfig } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import {
  DEFAULT_OPEN_DESIGN_ENABLED_AGENTS,
  formatOpenDesignAgentSelection,
  includesOpenDesignAgent,
  parseOpenDesignEnabledAgents,
  toggleOpenDesignAutoDiscover,
} from "@t3tools/shared/openDesignAgents";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../../hooks/useSettings";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";

const OPEN_DESIGN_DRIVER = ProviderDriverKind.make("openDesign");

const OPEN_DESIGN_DOWNLOAD_URL = "https://github.com/nexu-io/open-design/releases/latest";

/** Agents Open Design commonly ships with. Anything else can be added by id below. */
const SUGGESTED_AGENTS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly hint: string;
}> = [
  { id: "amr", label: "Open Design Cloud", hint: "Hosted models, no local install" },
  { id: "antigravity", label: "Antigravity", hint: "Gemini and Claude via agy" },
  { id: "codex", label: "Codex", hint: "OpenAI Codex CLI" },
  { id: "claude", label: "Claude Code", hint: "Anthropic's Claude Code CLI" },
  { id: "hermes", label: "Hermes", hint: "Models from your Hermes setup" },
  { id: "opencode", label: "OpenCode", hint: "Models from your OpenCode setup" },
  {
    id: "byok-opencode",
    label: "OpenCode with your own account",
    hint: "Accounts configured in Open Design",
  },
];

/** Open Design details: where its engine is, and which agents it may use. The on/off switch is the card's. */
export function OmnitrixOpenDesignSection() {
  const gt = useGT();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  if (!environmentId) {
    return (
      <p className="text-xs text-muted-foreground">
        {gt("Connect a local environment to configure Open Design.")}
      </p>
    );
  }
  return <OpenDesignAgentsEditor environmentId={environmentId} />;
}

function OpenDesignAgentsEditor({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const serverProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const [customAgent, setCustomAgent] = useState("");
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkMessage, setCheckMessage] = useState("");
  const [checkSuccessAt, setCheckSuccessAt] = useState<string | null>(null);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const instanceId = defaultInstanceIdForDriver(OPEN_DESIGN_DRIVER);
  const instance: ProviderInstanceConfig = settings.providerInstances?.[instanceId] ?? {
    driver: OPEN_DESIGN_DRIVER,
  };
  const instanceConfig =
    instance.config !== null && typeof instance.config === "object"
      ? (instance.config as Record<string, unknown>)
      : {};
  const rawEnabled =
    typeof instanceConfig.enabledAgents === "string"
      ? instanceConfig.enabledAgents
      : DEFAULT_OPEN_DESIGN_ENABLED_AGENTS;
  const enabled = parseOpenDesignEnabledAgents(rawEnabled);
  const isDefault = rawEnabled.trim() === DEFAULT_OPEN_DESIGN_ENABLED_AGENTS;

  const engineProvider = serverProviders.find((p) => p.instanceId === instanceId) ?? null;
  const liveAgents = new Map<string, { label: string; count: number }>();
  for (const model of engineProvider?.models ?? []) {
    const separator = model.slug.indexOf(":");
    if (separator <= 0 || !model.subProvider) continue;
    const id = model.slug.slice(0, separator);
    liveAgents.set(id, {
      label: model.subProvider,
      count: (liveAgents.get(id)?.count ?? 0) + 1,
    });
  }

  const saveConfig = async (patch: Record<string, string | undefined>) => {
    setSaving(true);
    try {
      const nextConfig: Record<string, unknown> = { ...instanceConfig };
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete nextConfig[key];
        else nextConfig[key] = value;
      }
      const next = { ...instance, config: nextConfig } as ProviderInstanceConfig;
      const result = await persistProviderInstance({
        operation: "upsert",
        instanceId,
        instance: next,
      });
      if (result._tag === "Success") return true;
      throw new Error("Could not save provider settings");
    } catch {
      toastManager.add({
        type: "error",
        title: gt("Could not update Open Design"),
        description: gt("Your changes could not be saved. Try again."),
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const save = (selection: ReturnType<typeof parseOpenDesignEnabledAgents>) =>
    saveConfig({ enabledAgents: formatOpenDesignAgentSelection(selection) });

  async function checkEngine() {
    setChecking(true);
    setCheckMessage("");
    setCheckSuccessAt(null);
    try {
      const result = await refreshProviders({
        environmentId,
        input: { instanceId, refreshModels: true, fresh: true },
      });
      if (result._tag !== "Success") {
        setCheckMessage("Couldn’t check Open Design. Try again when T3 is connected.");
      } else {
        setCheckSuccessAt("just now");
      }
    } catch {
      setCheckMessage("Couldn’t check Open Design. Try again when T3 is connected.");
    } finally {
      setChecking(false);
    }
  }

  const toggleAgent = (id: string) => {
    const next = { ...enabled, ids: new Set(enabled.ids), excluded: new Set(enabled.excluded) };
    const selection = next.all ? next.excluded : next.ids;
    if (selection.has(id)) selection.delete(id);
    else selection.add(id);
    void save(next);
  };

  const addCustomAgent = () => {
    const id = customAgent.trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/u.test(id)) {
      toastManager.add({
        type: "warning",
        title: gt("Use the agent's id"),
        description: gt(
          "Agent ids are lowercase letters, numbers and dashes, like claude or gemini.",
        ),
      });
      return;
    }
    setCustomAgent("");
    const excluded = new Set(enabled.excluded);
    excluded.delete(id);
    void save({ ...enabled, excluded, ids: new Set([...enabled.ids, id]) });
  };

  const suggestedIds = new Set(SUGGESTED_AGENTS.map((agent) => agent.id));
  const extraIds = new Set([...enabled.ids, ...enabled.excluded, ...liveAgents.keys()]);
  const agents = [
    ...SUGGESTED_AGENTS,
    ...[...extraIds]
      .filter((id) => !suggestedIds.has(id))
      .map((id) => ({
        id,
        label: liveAgents.get(id)?.label ?? id,
        hint: "",
      })),
  ];

  return (
    <div id="omnitrix-open-design" className="-m-3.5 divide-y divide-border/70">
      <OpenDesignEngineRows
        installed={engineProvider?.installed ?? null}
        status={engineProvider?.status ?? null}
        message={engineProvider?.message ?? null}
        version={engineProvider?.version ?? null}
        binaryPath={typeof instanceConfig.binaryPath === "string" ? instanceConfig.binaryPath : ""}
        serverUrl={typeof instanceConfig.serverUrl === "string" ? instanceConfig.serverUrl : ""}
        saving={saving}
        checking={checking}
        checkMessage={checkMessage}
        checkSuccessAt={checkSuccessAt}
        onCheck={() => void checkEngine()}
        onSave={(field, value) => saveConfig({ [field]: value.trim() || undefined })}
      />

      <div className="space-y-3 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">{gt("Agents in your model picker")}</div>
            <div className="text-xs text-muted-foreground">
              {gt(
                "Agents supply the models you can use in a design thread. Only agents with available models appear in the picker.",
              )}
            </div>
          </div>
          {!isDefault ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={saving}
              onClick={() => void saveConfig({ enabledAgents: DEFAULT_OPEN_DESIGN_ENABLED_AGENTS })}
            >
              {gt("Reset to recommended")}
            </Button>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 px-3 py-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold">{gt("Automatically discover agents")}</div>
            <div className="text-[11px] text-muted-foreground">
              {gt(
                "Add new agents when they’re ready. You can hide any agent below. Turn this off to keep a fixed list.",
              )}
            </div>
          </div>
          <Switch
            checked={enabled.all}
            disabled={saving}
            onCheckedChange={(checked) =>
              void save(
                toggleOpenDesignAutoDiscover(
                  enabled,
                  agents.map((agent) => agent.id),
                  Boolean(checked),
                ),
              )
            }
            aria-label={gt("Automatically discover Open Design agents")}
          />
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {agents.map((agent) => {
            const on = includesOpenDesignAgent(enabled, agent.id);
            const count = liveAgents.get(agent.id)?.count ?? 0;
            return (
              <button
                key={agent.id}
                type="button"
                disabled={saving}
                aria-pressed={on}
                onClick={() => toggleAgent(agent.id)}
                className={
                  on
                    ? "flex items-center justify-between gap-2 rounded-lg border border-emerald-500/45 bg-emerald-500/10 px-3 py-2 text-left transition disabled:opacity-70"
                    : "flex items-center justify-between gap-2 rounded-lg border border-border/80 px-3 py-2 text-left transition hover:bg-accent/50"
                }
              >
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">{agent.label}</span>
                  {agent.hint ? (
                    <span className="block text-[11px] text-muted-foreground">{agent.hint}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
                  {!on
                    ? gt("Hidden")
                    : count > 0
                      ? gt("{count, plural, one {{count} model} other {{count} models}}", { count })
                      : gt("No models")}
                </span>
              </button>
            );
          })}
        </div>

        {!enabled.all ? (
          <details className="space-y-2">
            <summary className="cursor-pointer text-xs font-medium">
              {gt("Add an agent by ID")}
            </summary>
            <div className="flex items-center gap-2">
              <Input
                value={customAgent}
                onChange={(event) => setCustomAgent(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") addCustomAgent();
                }}
                placeholder={gt("Agent id, for example gemini")}
                aria-label={gt("Open Design agent id")}
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={saving || !customAgent.trim()}
                onClick={addCustomAgent}
              >
                <PlusIcon className="size-3.5" />
                {gt("Add")}
              </Button>
            </div>
          </details>
        ) : null}

        {/* Open Design's agents supply models. Their past chats come in through the shared import. */}
        <ImportChatsPrompt
          environmentId={environmentId}
          message={gt("Already use these agents? Bring their past chats into T3.")}
        />
      </div>
    </div>
  );
}

function OpenDesignEngineRows({
  installed,
  status,
  message,
  version,
  binaryPath,
  serverUrl,
  saving,
  checking,
  checkMessage,
  checkSuccessAt,
  onCheck,
  onSave,
}: {
  readonly installed: boolean | null;
  readonly status: string | null;
  readonly message: string | null;
  readonly version: string | null;
  readonly binaryPath: string;
  readonly serverUrl: string;
  readonly saving: boolean;
  readonly checking: boolean;
  readonly checkMessage: string;
  readonly checkSuccessAt: string | null;
  readonly onCheck: () => void;
  readonly onSave: (field: "binaryPath" | "serverUrl", value: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [pathDraft, setPathDraft] = useState(binaryPath);
  const [urlDraft, setUrlDraft] = useState(serverUrl);
  const found = installed === true;
  const ready = found && status === "ready";
  const chooseApp = window.desktopBridge?.omnitrix?.chooseOpenDesignApp;
  const [pickError, setPickError] = useState("");
  const statusLine = ready
    ? gt("Open Design is ready")
    : installed === null
      ? gt("Open Design setup")
      : found
        ? version
          ? gt("Engine found (version {version}).", { version })
          : gt("Engine found.")
        : gt("No Open Design engine found on this Mac.");

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-start gap-2">
        <span
          className={
            ready
              ? "mt-1 size-2 shrink-0 rounded-full bg-emerald-500"
              : installed === null
                ? "mt-1 size-2 shrink-0 rounded-full bg-muted-foreground/50"
                : "mt-1 size-2 shrink-0 rounded-full bg-amber-500"
          }
        />
        <div className="min-w-0">
          <div className="text-sm font-medium">{statusLine}</div>
          <div className="text-xs text-muted-foreground">
            {ready
              ? gt(
                  "Build a visual prototype in a T3 thread. Start a thread, choose Open Design in the model picker, and describe what you want to make.",
                )
              : found
                ? (message ?? gt("Check the connection to find available models."))
                : gt(
                    "Open Design makes visual prototypes you can preview in T3. If setup is needed, download the app, move it to Applications, and check again.",
                  )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {ready ? (
          <Button size="sm" render={<Link to="/new" />}>
            {gt("Start a design thread")}
          </Button>
        ) : !found ? (
          <Button
            size="sm"
            render={<a href={OPEN_DESIGN_DOWNLOAD_URL} target="_blank" rel="noreferrer" />}
          >
            {gt("Get Open Design")}
          </Button>
        ) : null}
        {chooseApp && !ready ? (
          <Button
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => {
              setPickError("");
              void chooseApp().then(
                async (picked) => {
                  if (picked && (await onSave("binaryPath", picked))) {
                    setPathDraft(picked);
                    onCheck();
                  }
                },
                () =>
                  setPickError(
                    "Couldn’t choose an app. Try again or enter its location in Advanced.",
                  ),
              );
            }}
          >
            {gt("Choose installed app")}
          </Button>
        ) : null}
        <Button size="sm" variant="outline" disabled={checking || saving} onClick={onCheck}>
          {checking ? gt("Checking…") : gt("Check connection")}
        </Button>
      </div>
      {checkMessage || pickError ? (
        <p role="alert" className="text-xs text-destructive">
          {checkMessage || pickError}
        </p>
      ) : checkSuccessAt ? (
        <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
          {found
            ? version
              ? gt("Engine found · v{version} · {when}", {
                  version: version.replace(/^v/i, ""),
                  when: checkSuccessAt,
                })
              : gt("Engine found · {when}", { when: checkSuccessAt })
            : gt("Checked · no engine found · {when}", { when: checkSuccessAt })}
        </p>
      ) : null}
      <details className="border-t border-border/60 pt-2">
        <summary className="mb-2 cursor-pointer text-xs font-medium">
          Advanced engine settings
        </summary>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs font-medium">{gt("Engine location")}</span>
            <Input
              value={pathDraft}
              onChange={(event) => setPathDraft(event.target.value)}
              onBlur={() => {
                if (pathDraft.trim() !== binaryPath) void onSave("binaryPath", pathDraft);
              }}
              disabled={saving}
              placeholder={gt("Detect automatically")}
              aria-label={gt("Open Design engine location")}
              className="h-8 font-mono text-xs"
            />
            <span className="block text-[11px] text-muted-foreground">
              {gt("An Open Design.app or engine folder. Leave blank to detect it.")}
            </span>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium">{gt("Engine address")}</span>
            <Input
              value={urlDraft}
              onChange={(event) => setUrlDraft(event.target.value)}
              onBlur={() => {
                if (urlDraft.trim() !== serverUrl) void onSave("serverUrl", urlDraft);
              }}
              disabled={saving}
              placeholder={gt("Start one automatically")}
              aria-label={gt("Open Design engine address")}
              className="h-8 font-mono text-xs"
            />
            <span className="block text-[11px] text-muted-foreground">
              {gt("Use an Open Design that's already running, like http://127.0.0.1:65234.")}
            </span>
          </label>
        </div>
      </details>
    </div>
  );
}

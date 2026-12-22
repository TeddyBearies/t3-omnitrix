import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId } from "@t3tools/contracts";
import {
  exhaustedUsageWindow,
  matchingUsageReserve,
  usageReserveAccount,
  usageReserveStatus,
} from "@t3tools/shared/usageLimits";
import { T, useGT, useMessages } from "gt-react";
import {
  AlertTriangleIcon,
  CheckIcon,
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
  Wand2Icon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import {
  DEFAULT_ENHANCE_PROMPT_SETTINGS,
  listAllEnhancePromptPresets,
  resetEnhancePromptSettings,
  resolveEffectiveEnhanceConfig,
  updateEnhancePromptSettings,
  useEnhancePromptSettings,
  type EnhancePromptCreativity,
  type EnhancePromptPreset,
  type EnhancePromptStyle,
} from "../../enhancePromptSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useTextGenerationTargets } from "../../textGenerators";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";

const AUTO_VALUE = "__auto__";
const NONE_PRESET_VALUE = "__none__";
const NON_TEXT_GEN_DRIVERS = new Set(["fx", "kiro"]);
const DRIVER_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  antigravity: "Antigravity",
  claudeAgent: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  muse: "Muse",
  openDesign: "Open Design",
  opencode: "OpenCode",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  ollama: "Ollama",
  openaiCompatible: "Custom API",
};

export function PromptEnhancerSettings() {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnhancePromptSettings();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(primaryEnvironmentId));
  const enhancePrompt = useAtomCommand(serverEnvironment.enhancePrompt, { reportFailure: false });
  const [testing, setTesting] = useState(false);
  const [testOutcome, setTestOutcome] = useState<{
    readonly ok: boolean;
    readonly message: string;
    readonly preview?: string;
    readonly skippedReasons?: ReadonlyArray<string>;
    readonly clarifications?: ReadonlyArray<string>;
  } | null>(null);
  const [newPresetName, setNewPresetName] = useState("");
  const [newPresetInstructions, setNewPresetInstructions] = useState("");
  const [newPresetCreativity, setNewPresetCreativity] =
    useState<EnhancePromptCreativity>("medium");
  const [newPresetStyle, setNewPresetStyle] = useState<EnhancePromptStyle>("technical");
  const [addingPreset, setAddingPreset] = useState(false);

  const serverSettings = serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
  const textGeneratorIds = new Set(Object.keys(serverSettings.textGenerators ?? {}));

  const baseProviders = (serverConfig?.providers ?? []).filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.status !== "error" &&
      provider.auth.status !== "unauthenticated" &&
      !NON_TEXT_GEN_DRIVERS.has(provider.driver) &&
      (provider.driver === "openDesign" || provider.supportsTextGeneration !== false),
  );

  const textGenTargets = useTextGenerationTargets({
    environmentId: primaryEnvironmentId,
    settings: serverSettings,
    providers: baseProviders,
    projectId: null,
    selections:
      settings.preferredInstanceId && settings.preferredModel
        ? [
            {
              instanceId: ProviderInstanceId.make(settings.preferredInstanceId),
              model: settings.preferredModel,
            },
          ]
        : [],
  });

  const availableProviders = textGenTargets.providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.status !== "error" &&
      !NON_TEXT_GEN_DRIVERS.has(provider.driver),
  );

  const selectedProvider = settings.preferredInstanceId
    ? (availableProviders.find((p) => p.instanceId === settings.preferredInstanceId) ?? null)
    : null;

  const availableModels = selectedProvider
    ? selectedProvider.models.filter(
        (model) =>
          selectedProvider.driver === "openDesign" || model.supportsTextGeneration !== false,
      )
    : [];

  const selectedModel = settings.preferredModel
    ? (availableModels.find((model) => model.slug === settings.preferredModel) ?? null)
    : null;

  const isSelectedDirectApi = selectedProvider
    ? textGeneratorIds.has(selectedProvider.instanceId)
    : false;

  const selectedQuotaWarning = (() => {
    if (!selectedProvider || isSelectedDirectApi) return null;
    const now = Date.now();
    const modelSlug = selectedModel?.slug ?? availableModels[0]?.slug ?? "";
    if (exhaustedUsageWindow(selectedProvider, now, modelSlug)) {
      return gt("This provider's usage window is currently exhausted.");
    }
    const rules = Object.values(serverSettings.usageReserves ?? {});
    if (rules.length === 0) return null;
    const account = usageReserveAccount(selectedProvider);
    const matching = rules.filter((rule) =>
      matchingUsageReserve(rule, selectedProvider.instanceId, account, modelSlug),
    );
    for (const rule of matching) {
      const status = usageReserveStatus(rule, selectedProvider, now);
      if (status.state === "blocked") {
        return gt("Blocked by your {min}% Usage Reserve. Auto-fallback will skip it.", {
          min: rule.minimumRemainingPercent,
        });
      }
    }
    return null;
  })();

  const creativityOptions: ReadonlyArray<{
    readonly value: EnhancePromptCreativity;
    readonly label: string;
  }> = [
    { value: "low", label: gt("Low (strict polish only)") },
    { value: "medium", label: gt("Medium (balanced & clear)") },
    { value: "high", label: gt("High (detailed & structured)") },
  ];

  const styleOptions: ReadonlyArray<{
    readonly value: EnhancePromptStyle;
    readonly label: string;
  }> = [
    { value: "default", label: gt("Adaptive (default)") },
    { value: "concise", label: gt("Concise & direct") },
    { value: "technical", label: gt("Technical spec") },
    { value: "design", label: gt("Design & visual brief") },
  ];

  const allPresets = listAllEnhancePromptPresets(settings);
  const activePreset = settings.activePresetId
    ? (allPresets.find((p) => p.id === settings.activePresetId) ?? null)
    : null;

  const isDirty =
    settings.preferredInstanceId !== DEFAULT_ENHANCE_PROMPT_SETTINGS.preferredInstanceId ||
    settings.preferredModel !== DEFAULT_ENHANCE_PROMPT_SETTINGS.preferredModel ||
    settings.creativity !== DEFAULT_ENHANCE_PROMPT_SETTINGS.creativity ||
    settings.style !== DEFAULT_ENHANCE_PROMPT_SETTINGS.style ||
    settings.activePresetId !== DEFAULT_ENHANCE_PROMPT_SETTINGS.activePresetId ||
    settings.presets.length > 0 ||
    settings.includeContext !== DEFAULT_ENHANCE_PROMPT_SETTINGS.includeContext ||
    settings.includeSnippets !== DEFAULT_ENHANCE_PROMPT_SETTINGS.includeSnippets ||
    settings.includeWorkspaceContext !== DEFAULT_ENHANCE_PROMPT_SETTINGS.includeWorkspaceContext ||
    settings.includeClarifications !== DEFAULT_ENHANCE_PROMPT_SETTINGS.includeClarifications ||
    settings.allowFallback !== DEFAULT_ENHANCE_PROMPT_SETTINGS.allowFallback ||
    settings.customInstructions !== DEFAULT_ENHANCE_PROMPT_SETTINGS.customInstructions;

  const handleSaveCustomPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    const id = `custom:${slug || "preset"}-${Date.now().toString(36).slice(-4)}`;
    const nextPreset: EnhancePromptPreset = {
      id,
      name,
      creativity: newPresetCreativity,
      style: newPresetStyle,
      instructions: newPresetInstructions.trim(),
    };
    updateEnhancePromptSettings({
      presets: [...settings.presets, nextPreset],
      activePresetId: id,
    });
    setNewPresetName("");
    setNewPresetInstructions("");
    setAddingPreset(false);
  };

  const handleDeleteCustomPreset = (id: string) => {
    updateEnhancePromptSettings({
      presets: settings.presets.filter((p) => p.id !== id),
      ...(settings.activePresetId === id ? { activePresetId: null } : {}),
    });
  };

  const runLiveTest = async () => {
    if (!primaryEnvironmentId || testing) return;
    setTesting(true);
    setTestOutcome(null);
    const startedAt = Date.now();
    const effective = resolveEffectiveEnhanceConfig(settings);
    try {
      const result = await enhancePrompt({
        environmentId: primaryEnvironmentId,
        input: {
          prompt: "make the landing page hero cleaner and faster to scan",
          creativity: effective.creativity,
          style: effective.style,
          allowFallback: settings.allowFallback,
          includeWorkspaceContext: settings.includeWorkspaceContext,
          includeClarifications: settings.includeClarifications,
          ...(effective.customInstructions
            ? { customInstructions: effective.customInstructions }
            : {}),
          ...(settings.preferredInstanceId
            ? { preferredInstanceId: ProviderInstanceId.make(settings.preferredInstanceId) }
            : {}),
          ...(settings.preferredModel ? { preferredModel: settings.preferredModel } : {}),
        },
      });
      if (result._tag !== "Success") throw squashAtomCommandFailure(result);
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      const label = result.value.providerLabel
        ? `${result.value.providerLabel} · ${result.value.model}`
        : result.value.model;
      setTestOutcome({
        ok: true,
        message: gt("Succeeded with {model} in {seconds}s", {
          model: label,
          seconds: elapsedSec,
        }),
        preview: result.value.text,
        skippedReasons: result.value.skippedReasons,
        clarifications: result.value.clarifications,
      });
    } catch (error) {
      setTestOutcome({
        ok: false,
        message:
          errorDisplayMessage(error, m) ??
          thrownErrorMessage(error, m) ??
          gt("Enhancement test failed."),
      });
    } finally {
      setTesting(false);
    }
  };

  const providerLabel = (provider: (typeof availableProviders)[number]) =>
    provider.displayName?.trim() || DRIVER_DISPLAY_NAMES[provider.driver] || provider.driver;

  return (
    <SettingsSection id="prompt-enhancer" title={gt("Prompt Enhancer")}>
      <SettingsRow
        id="prompt-enhancer-provider"
        title={gt("AI provider")}
        description={gt(
          "Auto prefers configured direct API Text Generators (OpenAI, OpenRouter, Anthropic, Ollama) for sub-second speed, then falls back to connected agents while respecting Usage Reserves.",
        )}
        resetAction={
          settings.preferredInstanceId !== null ? (
            <SettingResetButton
              ariaLabel={gt("Reset enhancer provider to Auto")}
              onClick={() =>
                updateEnhancePromptSettings({ preferredInstanceId: null, preferredModel: null })
              }
            />
          ) : null
        }
        control={
          <Select
            value={settings.preferredInstanceId ?? AUTO_VALUE}
            onValueChange={(value) => {
              if (!value || value === AUTO_VALUE) {
                updateEnhancePromptSettings({ preferredInstanceId: null, preferredModel: null });
              } else {
                updateEnhancePromptSettings({ preferredInstanceId: value, preferredModel: null });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-auto min-w-44 max-w-full"
              aria-label={gt("Prompt enhancer AI provider")}
            >
              <SelectValue>
                {selectedProvider ? providerLabel(selectedProvider) : gt("Auto (smart fastest)")}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value={AUTO_VALUE}>
                <span className="flex items-center justify-between gap-4">
                  <T>Auto (smart fastest)</T>
                  {settings.preferredInstanceId === null && <CheckIcon aria-hidden="true" />}
                </span>
              </SelectItem>
              {availableProviders.map((provider) => {
                const isDirect = textGeneratorIds.has(provider.instanceId);
                return (
                  <SelectItem key={provider.instanceId} value={provider.instanceId}>
                    <span className="flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-1.5">
                        {providerLabel(provider)}
                        {isDirect ? (
                          <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1 py-0.5 text-[10px] font-medium text-primary">
                            <ZapIcon className="size-2.5" />
                            {gt("Direct API")}
                          </span>
                        ) : null}
                      </span>
                      {settings.preferredInstanceId === provider.instanceId && (
                        <CheckIcon aria-hidden="true" />
                      )}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectPopup>
          </Select>
        }
      >
        {selectedQuotaWarning ? (
          <div className="mt-2 flex max-w-2xl items-center gap-1.5 pb-2 text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangleIcon className="size-3.5 shrink-0" />
            <span>{selectedQuotaWarning}</span>
          </div>
        ) : null}
      </SettingsRow>

      {selectedProvider ? (
        <SettingsRow
          id="prompt-enhancer-model"
          title={gt("Model")}
          description={gt(
            "Select a specific model on {provider}, or leave on Auto for its fastest available model.",
            { provider: providerLabel(selectedProvider) },
          )}
          resetAction={
            settings.preferredModel !== null ? (
              <SettingResetButton
                ariaLabel={gt("Reset enhancer model to Auto")}
                onClick={() => updateEnhancePromptSettings({ preferredModel: null })}
              />
            ) : null
          }
          control={
            <Select
              value={settings.preferredModel ?? AUTO_VALUE}
              onValueChange={(value) => {
                updateEnhancePromptSettings({
                  preferredModel: !value || value === AUTO_VALUE ? null : value,
                });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-48 max-w-full"
                aria-label={gt("Prompt enhancer model")}
              >
                <SelectValue>
                  {selectedModel ? selectedModel.name : gt("Auto (fastest on provider)")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={AUTO_VALUE}>
                  <span className="flex items-center justify-between gap-4">
                    <T>Auto (fastest on provider)</T>
                    {settings.preferredModel === null && <CheckIcon aria-hidden="true" />}
                  </span>
                </SelectItem>
                {availableModels.map((model) => (
                  <SelectItem key={model.slug} value={model.slug}>
                    <span className="flex items-center justify-between gap-4">
                      {model.name}
                      {settings.preferredModel === model.slug && <CheckIcon aria-hidden="true" />}
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      ) : null}

      <SettingsRow
        id="prompt-enhancer-creativity"
        title={gt("Enhancement level")}
        description={gt("Controls how much the enhancer rewrites or expands your draft.")}
        control={
          <Select
            value={settings.creativity}
            onValueChange={(value) => {
              if (value === "low" || value === "medium" || value === "high") {
                updateEnhancePromptSettings({ creativity: value });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-auto min-w-44 max-w-full"
              aria-label={gt("Enhancement level")}
            >
              <SelectValue>
                {creativityOptions.find((o) => o.value === settings.creativity)?.label}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {creativityOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  <span className="flex items-center justify-between gap-4">
                    {option.label}
                    {settings.creativity === option.value && <CheckIcon aria-hidden="true" />}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        id="prompt-enhancer-style"
        title={gt("Writing style")}
        description={gt("Tailor the structure and tone of enhanced prompts.")}
        control={
          <Select
            value={settings.style}
            onValueChange={(value) => {
              if (
                value === "default" ||
                value === "concise" ||
                value === "technical" ||
                value === "design"
              ) {
                updateEnhancePromptSettings({ style: value });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-auto min-w-44 max-w-full"
              aria-label={gt("Enhancement writing style")}
            >
              <SelectValue>
                {styleOptions.find((o) => o.value === settings.style)?.label}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {styleOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  <span className="flex items-center justify-between gap-4">
                    {option.label}
                    {settings.style === option.value && <CheckIcon aria-hidden="true" />}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        id="prompt-enhancer-preset"
        title={gt("Default preset")}
        description={gt(
          "Optionally pin a built-in or custom preset synced across Desktop, Web, and Mobile.",
        )}
        resetAction={
          settings.activePresetId !== null ? (
            <SettingResetButton
              ariaLabel={gt("Clear default enhancer preset")}
              onClick={() => updateEnhancePromptSettings({ activePresetId: null })}
            />
          ) : null
        }
        control={
          <div className="flex items-center gap-2">
            <Select
              value={settings.activePresetId ?? NONE_PRESET_VALUE}
              onValueChange={(value) => {
                updateEnhancePromptSettings({
                  activePresetId: !value || value === NONE_PRESET_VALUE ? null : value,
                });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-40 max-w-full"
                aria-label={gt("Default prompt enhancer preset")}
              >
                <SelectValue>{activePreset ? activePreset.name : gt("None (manual)")}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={NONE_PRESET_VALUE}>
                  <span className="flex items-center justify-between gap-4">
                    <T>None (manual)</T>
                    {settings.activePresetId === null && <CheckIcon aria-hidden="true" />}
                  </span>
                </SelectItem>
                {allPresets.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    <span className="flex items-center justify-between gap-4">
                      {preset.name}
                      {settings.activePresetId === preset.id && <CheckIcon aria-hidden="true" />}
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAddingPreset((prev) => !prev)}
            >
              <PlusIcon className="size-3.5" />
              {gt("New preset")}
            </Button>
          </div>
        }
      >
        {addingPreset ? (
          <div className="mt-3 flex max-w-2xl flex-col gap-2 rounded-lg border border-border/70 bg-muted/25 p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.currentTarget.value)}
                placeholder={gt("Preset name (e.g. API Spec)")}
                aria-label={gt("New preset name")}
              />
              <Select
                value={newPresetCreativity}
                onValueChange={(v) => {
                  if (v === "low" || v === "medium" || v === "high") setNewPresetCreativity(v);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt("Preset enhancement level")}>
                  <SelectValue>
                    {creativityOptions.find((o) => o.value === newPresetCreativity)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {creativityOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <Select
                value={newPresetStyle}
                onValueChange={(v) => {
                  if (v === "default" || v === "concise" || v === "technical" || v === "design") {
                    setNewPresetStyle(v);
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label={gt("Preset writing style")}>
                  <SelectValue>
                    {styleOptions.find((o) => o.value === newPresetStyle)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {styleOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <Textarea
              rows={2}
              value={newPresetInstructions}
              onChange={(e) => setNewPresetInstructions(e.currentTarget.value)}
              placeholder={gt("Preset guidance applied when this preset runs…")}
              aria-label={gt("New preset instructions")}
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setAddingPreset(false)}
              >
                {gt("Cancel")}
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={!newPresetName.trim()}
                onClick={handleSaveCustomPreset}
              >
                {gt("Save preset")}
              </Button>
            </div>
          </div>
        ) : null}

        {settings.presets.length > 0 ? (
          <div className="mt-2.5 flex max-w-2xl flex-wrap gap-1.5 pb-3">
            {settings.presets.map((preset) => (
              <span
                key={preset.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/35 px-2 py-1 text-xs"
              >
                <span className="font-medium text-foreground">{preset.name}</span>
                <span className="text-[11px] text-muted-foreground">
                  {preset.creativity} · {preset.style}
                </span>
                <button
                  type="button"
                  aria-label={gt("Delete preset {name}", { name: preset.name })}
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => handleDeleteCustomPreset(preset.id)}
                >
                  <Trash2Icon className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </SettingsRow>

      <SettingsRow
        id="prompt-enhancer-context"
        title={gt("Include recent chat context")}
        description={gt(
          "Share recent turns, project name, and attached filenames so references like 'that page' resolve accurately.",
        )}
        control={
          <Switch
            checked={settings.includeContext}
            onCheckedChange={(checked) =>
              updateEnhancePromptSettings({ includeContext: Boolean(checked) })
            }
            aria-label={gt("Include recent chat context")}
          />
        }
      />

      <SettingsRow
        id="prompt-enhancer-snippets"
        title={gt("Include attached snippets")}
        description={gt(
          "Ground rewrites in budgeted excerpts from attached terminal output, review comments, and preview annotations.",
        )}
        control={
          <Switch
            checked={settings.includeSnippets}
            onCheckedChange={(checked) =>
              updateEnhancePromptSettings({ includeSnippets: Boolean(checked) })
            }
            aria-label={gt("Include attached snippets")}
          />
        }
      />

      <SettingsRow
        id="prompt-enhancer-workspace"
        title={gt("Workspace grounding (branch & files)")}
        description={gt(
          "Attach active Git branch, recently modified files, and fuzzy repository path matches without running agent tools.",
        )}
        control={
          <Switch
            checked={settings.includeWorkspaceContext}
            onCheckedChange={(checked) =>
              updateEnhancePromptSettings({ includeWorkspaceContext: Boolean(checked) })
            }
            aria-label={gt("Workspace grounding")}
          />
        }
      />

      <SettingsRow
        id="prompt-enhancer-clarifications"
        title={gt("Clarifying chips for vague drafts")}
        description={gt(
          "Offer 1–3 optional clickable follow-up constraint chips inside the review banner when a short draft is ambiguous.",
        )}
        control={
          <Switch
            checked={settings.includeClarifications}
            onCheckedChange={(checked) =>
              updateEnhancePromptSettings({ includeClarifications: Boolean(checked) })
            }
            aria-label={gt("Clarifying chips for vague drafts")}
          />
        }
      />

      <SettingsRow
        id="prompt-enhancer-fallback"
        title={gt("Automatic fallback")}
        description={gt(
          "If your preferred provider times out, hits its Usage Reserve, or fails, automatically retry with your next available provider.",
        )}
        control={
          <Switch
            checked={settings.allowFallback}
            onCheckedChange={(checked) =>
              updateEnhancePromptSettings({ allowFallback: Boolean(checked) })
            }
            aria-label={gt("Automatic fallback")}
          />
        }
      />

      <SettingsRow
        id="prompt-enhancer-instructions"
        title={gt("Custom instructions")}
        description={gt("Optional extra guidance applied whenever you enhance a prompt.")}
        resetAction={
          settings.customInstructions.length > 0 ? (
            <SettingResetButton
              ariaLabel={gt("Clear custom enhancer instructions")}
              onClick={() => updateEnhancePromptSettings({ customInstructions: "" })}
            />
          ) : null
        }
      >
        <div className="mt-3 max-w-2xl pb-3.5">
          <Textarea
            aria-label={gt("Prompt enhancer custom instructions")}
            rows={3}
            value={settings.customInstructions}
            onChange={(event) =>
              updateEnhancePromptSettings({ customInstructions: event.currentTarget.value })
            }
            placeholder={gt(
              "Example: Keep prompts concise, preserve exact filenames, and include clear acceptance criteria.",
            )}
          />
        </div>
      </SettingsRow>

      <SettingsRow
        id="prompt-enhancer-test"
        title={gt("Test enhancer")}
        description={gt("Verify your selected AI provider and model respond cleanly.")}
        resetAction={
          isDirty ? (
            <SettingResetButton
              ariaLabel={gt("Reset all prompt enhancer settings")}
              onClick={() => resetEnhancePromptSettings()}
            />
          ) : null
        }
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!primaryEnvironmentId || testing}
            onClick={() => void runLiveTest()}
          >
            {testing ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <Wand2Icon className="size-3.5" />
            )}
            {testing ? <T>Testing…</T> : <T>Run test</T>}
          </Button>
        }
      >
        {testOutcome ? (
          <div className="mt-2.5 max-w-2xl pb-3.5">
            <div
              className={
                testOutcome.ok
                  ? "rounded-lg border border-success/30 bg-success/8 p-3 text-xs"
                  : "rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-xs text-destructive"
              }
            >
              <div className="font-medium">{testOutcome.message}</div>
              {testOutcome.skippedReasons && testOutcome.skippedReasons.length > 0 ? (
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {gt("Skipped: {reasons}", { reasons: testOutcome.skippedReasons.join("; ") })}
                </div>
              ) : null}
              {testOutcome.preview ? (
                <p className="mt-1.5 whitespace-pre-wrap text-muted-foreground">
                  {testOutcome.preview}
                </p>
              ) : null}
              {testOutcome.clarifications && testOutcome.clarifications.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {testOutcome.clarifications.map((chip, idx) => (
                    <span
                      key={idx}
                      className="rounded-md border border-primary/25 bg-primary/8 px-1.5 py-0.5 text-[11px] text-foreground"
                    >
                      + {chip}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}

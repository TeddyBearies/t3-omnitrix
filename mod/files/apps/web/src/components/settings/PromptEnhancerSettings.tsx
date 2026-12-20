import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { ProviderInstanceId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, Loader2Icon, Wand2Icon } from "lucide-react";
import { useState } from "react";

import {
  DEFAULT_ENHANCE_PROMPT_SETTINGS,
  type EnhancePromptCreativity,
  type EnhancePromptStyle,
  resetEnhancePromptSettings,
  updateEnhancePromptSettings,
  useEnhancePromptSettings,
} from "../../enhancePromptSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";

const AUTO_VALUE = "__auto__";
const NON_TEXT_GEN_DRIVERS = new Set(["fx", "kiro"]);
const DRIVER_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  antigravity: "Antigravity",
  claudeAgent: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  muse: "Muse",
  openDesign: "Open Design",
  opencode: "OpenCode",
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
  } | null>(null);

  const availableProviders = (serverConfig?.providers ?? []).filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.status !== "error" &&
      provider.auth.status !== "unauthenticated" &&
      !NON_TEXT_GEN_DRIVERS.has(provider.driver) &&
      (provider.driver === "openDesign" || provider.supportsTextGeneration !== false),
  );

  const selectedProvider = settings.preferredInstanceId
    ? (availableProviders.find((p) => p.instanceId === settings.preferredInstanceId) ?? null)
    : null;

  const availableModels = selectedProvider
    ? selectedProvider.models.filter(
        (m) => selectedProvider.driver === "openDesign" || m.supportsTextGeneration !== false,
      )
    : [];

  const selectedModel = settings.preferredModel
    ? (availableModels.find((m) => m.slug === settings.preferredModel) ?? null)
    : null;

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

  const isDirty =
    settings.preferredInstanceId !== DEFAULT_ENHANCE_PROMPT_SETTINGS.preferredInstanceId ||
    settings.preferredModel !== DEFAULT_ENHANCE_PROMPT_SETTINGS.preferredModel ||
    settings.creativity !== DEFAULT_ENHANCE_PROMPT_SETTINGS.creativity ||
    settings.style !== DEFAULT_ENHANCE_PROMPT_SETTINGS.style ||
    settings.includeContext !== DEFAULT_ENHANCE_PROMPT_SETTINGS.includeContext ||
    settings.allowFallback !== DEFAULT_ENHANCE_PROMPT_SETTINGS.allowFallback ||
    settings.customInstructions !== DEFAULT_ENHANCE_PROMPT_SETTINGS.customInstructions;

  const runLiveTest = async () => {
    if (!primaryEnvironmentId || testing) return;
    setTesting(true);
    setTestOutcome(null);
    const startedAt = Date.now();
    try {
      const result = await enhancePrompt({
        environmentId: primaryEnvironmentId,
        input: {
          prompt: "make the landing page hero cleaner and faster to scan",
          creativity: settings.creativity,
          style: settings.style,
          allowFallback: settings.allowFallback,
          ...(settings.customInstructions.trim()
            ? { customInstructions: settings.customInstructions.trim() }
            : {}),
          ...(settings.preferredInstanceId
            ? { preferredInstanceId: ProviderInstanceId.make(settings.preferredInstanceId) }
            : {}),
          ...(settings.preferredModel ? { preferredModel: settings.preferredModel } : {}),
        },
      });
      if (result._tag !== "Success") throw squashAtomCommandFailure(result);
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      setTestOutcome({
        ok: true,
        message: gt("Succeeded with {model} in {seconds}s", {
          model: result.value.model,
          seconds: elapsedSec,
        }),
        preview: result.value.text,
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
          "Use Auto to pick your fastest connected provider, or pin a specific provider.",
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
              {availableProviders.map((provider) => (
                <SelectItem key={provider.instanceId} value={provider.instanceId}>
                  <span className="flex items-center justify-between gap-4">
                    {providerLabel(provider)}
                    {settings.preferredInstanceId === provider.instanceId && (
                      <CheckIcon aria-hidden="true" />
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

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
        id="prompt-enhancer-fallback"
        title={gt("Automatic fallback")}
        description={gt(
          "If your preferred provider times out or fails, automatically retry with your next available provider.",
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
              {testOutcome.preview ? (
                <p className="mt-1.5 whitespace-pre-wrap text-muted-foreground">
                  {testOutcome.preview}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}

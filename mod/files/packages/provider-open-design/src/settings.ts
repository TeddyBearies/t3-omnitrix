/**
 * Open Design instance settings. Shared by the server driver and the client
 * settings form, so it holds only browser-safe schema code.
 *
 * @module provider-open-design/settings
 */
import {
  CustomModelSetting,
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
  TrimmedString,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DEFAULT_OPEN_DESIGN_ENABLED_AGENTS } from "@t3tools/shared/openDesignAgents";
export {
  DEFAULT_OPEN_DESIGN_ENABLED_AGENTS,
  parseOpenDesignEnabledAgents,
} from "@t3tools/shared/openDesignAgents";

export const OpenDesignSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("").pipe(
      Schema.annotateKey({
        title: "Open Design runtime override",
        description:
          "Leave blank to use T3 Code's built-in headless Open Design engine. Optionally specify a custom embedded runtime directory or external Open Design.app path.",
        providerSettingsForm: {
          placeholder: "Built-in headless Open Design engine",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    serverUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Daemon URL",
        description:
          "Leave blank to automatically start and connect to T3 Code's embedded headless Open Design daemon.",
        providerSettingsForm: {
          placeholder: "http://127.0.0.1:65234",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    enabledAgents: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed(DEFAULT_OPEN_DESIGN_ENABLED_AGENTS)),
      Schema.annotateKey({
        title: "Enabled agents",
        description:
          "Choose which Open Design agents appear in the model picker. Use comma-separated ids, * for automatic discovery, -hermes to hide Hermes in automatic mode, or none to hide every agent.",
        providerSettingsForm: {
          placeholder: DEFAULT_OPEN_DESIGN_ENABLED_AGENTS,
        },
      }),
    ),
    defaultSessionMode: Schema.Literals(["design", "chat", "plan"]).pipe(
      Schema.withDecodingDefault(Effect.succeed("design" as const)),
      Schema.annotateKey({ title: "Default session mode" }),
    ),
    defaultDesignSystem: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({ title: "Default design system" }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: [
      "binaryPath",
      "serverUrl",
      "enabledAgents",
      "defaultSessionMode",
      "defaultDesignSystem",
    ],
  },
);
export type OpenDesignSettings = typeof OpenDesignSettings.Type;

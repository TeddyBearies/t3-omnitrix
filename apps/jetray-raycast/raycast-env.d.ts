/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** T3 Code Access Token - Open T3 Omnitrix → Settings → Omnitrix → Jetray and click 'Copy Access Token' (or run: t3 auth session issue --ttl 365d --label Jetray --token-only). */
  "token": string,
  /** Server Origin - Leave empty to auto-discover ~/.t3/userdata/server-runtime.json (loopback, https://, or *.ts.net). */
  "origin": string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `triage-threads` command */
  export type TriageThreads = ExtensionPreferences & {}
  /** Preferences accessible in the `prompt-t3` command */
  export type PromptT3 = ExtensionPreferences & {}
  /** Preferences accessible in the `omnitrix-settings` command */
  export type OmnitrixSettings = ExtensionPreferences & {}
  /** Preferences accessible in the `menu-bar` command */
  export type MenuBar = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `triage-threads` command */
  export type TriageThreads = {}
  /** Arguments passed to the `prompt-t3` command */
  export type PromptT3 = {}
  /** Arguments passed to the `omnitrix-settings` command */
  export type OmnitrixSettings = {}
  /** Arguments passed to the `menu-bar` command */
  export type MenuBar = {}
}


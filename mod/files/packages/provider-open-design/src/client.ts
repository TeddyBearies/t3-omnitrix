/**
 * Open Design client definition: settings form, label, and official Open Design glyph.
 * Browser- and React Native-safe.
 *
 * @module provider-open-design/client
 */
import { ProviderDriverKind } from "@t3tools/contracts";
import { defineProviderClient } from "@t3tools/provider-core/client";

import { OpenDesignSettings } from "./settings.ts";

export const OPEN_DESIGN_DRIVER_KIND = ProviderDriverKind.make("openDesign");

export const openDesignClient = defineProviderClient({
  driverKind: OPEN_DESIGN_DRIVER_KIND,
  label: "Open Design",
  featured: true,
  settingsSchema: OpenDesignSettings,
  icon: {
    viewBox: "41.51 41.51 172.98 172.98",
    fill: { light: "#18181B", dark: "#FAFAFA" },
    paths: [
      {
        d: "M128 41.5103C175.765 41.5103 214.486 80.2314 214.486 127.997C214.486 175.762 175.765 214.483 128 214.483H53.0203C46.6517 214.483 41.5136 209.347 41.5134 202.978V127.997C41.5135 80.2315 80.2347 41.5103 128 41.5103ZM128 58.8071C89.7879 58.8074 58.8114 89.7847 58.8113 127.997C58.8113 166.209 89.7878 197.186 128 197.186C166.212 197.186 197.189 166.209 197.189 127.997C197.189 89.7845 166.212 58.8071 128 58.8071Z",
      },
      {
        d: "M122.611 168.596L96.243 99.2061C95.3896 96.9605 97.5829 94.7589 99.8136 95.6219L169.236 122.48C172.093 123.585 171.306 127.85 168.245 127.85H127.952V167.604C127.952 170.687 123.705 171.475 122.611 168.596Z",
      },
    ],
  },
});

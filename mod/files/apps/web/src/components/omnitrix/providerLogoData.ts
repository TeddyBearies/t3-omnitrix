import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { ProviderDriverKind } from "@t3tools/contracts";
import { createElement } from "react";

import { ProviderInstanceIcon, providerLogoColor } from "../chat/ProviderInstanceIcon";
import { svgElementToDataUrl } from "./overlaySvg";

const logoByDriver = new Map<ProviderDriverKind, string | null>();

/** The provider's logo as the app draws it in dark theme, or null when it has no vector logo. */
export function providerLogoDataUrl(driverKind: ProviderDriverKind): string | null {
  let logo = logoByDriver.get(driverKind);
  if (logo === undefined) {
    const color =
      providerClients.get(driverKind)?.icon?.fill.dark ??
      providerLogoColor(driverKind) ??
      "#FFFFFF";
    logo = svgElementToDataUrl(
      createElement(ProviderInstanceIcon, { driverKind, displayName: String(driverKind) }),
      color,
    );
    logoByDriver.set(driverKind, logo);
  }
  return logo;
}

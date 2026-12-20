import { createFileRoute } from "@tanstack/react-router";
import { OmnitrixSettingsPanel } from "../components/settings/OmnitrixSettingsPanel";

export const Route = createFileRoute("/_chat/settings/omnitrix")({
  component: OmnitrixSettingsPanel,
});

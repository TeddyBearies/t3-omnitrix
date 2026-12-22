import { useGT } from "gt-react";
import { ShieldCheckIcon } from "lucide-react";

import { JuryriggIcon } from "~/components/tester/Juryrigg";

/**
 * Settings → Omnitrix → Features → Juryrigg Tester configuration & privacy summary card.
 */
export function OmnitrixTesterSection() {
  const gt = useGT();
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs text-muted-foreground">
      <div className="flex items-start gap-2">
        <JuryriggIcon className="mt-0.5 size-3.5 shrink-0 text-success" />
        <div className="space-y-1">
          <div className="font-medium text-foreground">
            {gt("Set up tests in the Juryrigg panel")}
          </div>
          <p className="leading-relaxed">
            {gt(
              "Open Juryrigg beside a chat (⌘⌥Y or Ctrl+Alt+Y) and it asks what to test, who should test it, and which AI to use. It works with the AI accounts and API services you've already added to T3.",
            )}
          </p>
        </div>
      </div>
      <div className="flex items-start gap-2 border-t border-border/50 pt-2">
        <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-info" />
        <p className="leading-relaxed">
          {gt(
            "Pictures stop while a password or one-time code is on screen. Known passwords, keys and tokens are removed from reports before they're saved or sent to your coding agent. Turning this off stops a running test.",
          )}
        </p>
      </div>
    </div>
  );
}

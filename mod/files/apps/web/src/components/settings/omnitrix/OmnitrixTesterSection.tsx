import { useGT } from "gt-react";
import { FlaskConicalIcon, ShieldCheckIcon } from "lucide-react";

/**
 * Settings → Omnitrix → Features → App Tester configuration & privacy summary card.
 */
export function OmnitrixTesterSection() {
  const gt = useGT();
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border/70 bg-background/70 p-2.5 text-[11px] text-muted-foreground">
      <div className="flex items-start gap-2">
        <FlaskConicalIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
        <div className="space-y-1">
          <div className="font-medium text-foreground">
            {gt("Built-in Engines, Targets & Guardrails")}
          </div>
          <p className="leading-relaxed">
            {gt(
              "Uses your thread's configured T3 model for Vision AI (no separate API key required), T3's isolated ServerBrowser for live Web/Mobile-Web/Electron/Tauri sessions, and workspace Playwright suites. Configure loop counts, auto-handoff batch caps, named run profiles, and saved auth sessions directly inside the Tester panel (⌘⌥Y / Ctrl+Alt+Y).",
            )}
          </p>
        </div>
      </div>
      <div className="flex items-start gap-2 border-t border-border/50 pt-2">
        <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-sky-400" />
        <p className="leading-relaxed">
          {gt(
            "Privacy & safety: Sensitive password/OTP fields pause frame capture and model observation automatically. Diagnostics and Failure Digests strip known secrets, tokens, and query strings before storage or agent handoff. Turning App Tester off immediately stops active runs and releases live input.",
          )}
        </p>
      </div>
    </div>
  );
}

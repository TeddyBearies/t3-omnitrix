import { useId, type CSSProperties } from "react";

export type OmnitrixLogoState = "idle" | "hovering" | "selected" | "spinning" | "active";
/**
 * What the collapsed dial is telling you. The ring itself carries this as color:
 * idle = titanium, running = emerald, waiting = amber (approval), question = violet (the AI asked you to choose).
 */
export type OmnitrixAlertState = "idle" | "running" | "waiting" | "question" | "stale" | "results";

const ALERT_PALETTE: Record<
  OmnitrixAlertState,
  { readonly main: string; readonly bright: string; readonly deep: string }
> = {
  idle: { main: "#A4B1AA", bright: "#E0E8E3", deep: "#515E57" },
  running: { main: "#10B981", bright: "#6EE7B7", deep: "#047857" },
  waiting: { main: "#F59E0B", bright: "#FDE68A", deep: "#B45309" },
  question: { main: "#8B5CF6", bright: "#DDD6FE", deep: "#5B21B6" },
  stale: { main: "#94A3B8", bright: "#E2E8F0", deep: "#475569" },
  results: { main: "#38BDF8", bright: "#BAE6FD", deep: "#0369A1" },
};

/** Max pips drawn under the hourglass; higher counts read as "4+". */
const MAX_COUNT_PIPS = 4;

export type OmnitrixSlotGlyphId =
  | "quick-chat"
  | "threads"
  | "notchHud"
  | "projectsRail"
  | "artifactsExplorer"
  | "brainstorm"
  | "promptEnhancer"
  | "openDesignStudio"
  | "previewStudio"
  | "appTester"
  | "pooledUsage"
  | "settings"
  | "next-waiting"
  | "new-thread"
  | "stop-run"
  | "slash-power"
  | "command-palette"
  | "pull-requests"
  | "modelPicker"
  | "approvals"
  | "mode"
  | "tools"
  | "branchBack";

/**
 * Shared CSS keyframes for the Omnitrix core states and custom wheel glyphs.
 * All animations operate strictly on GPU-composited transform/opacity/stroke-dashoffset
 * properties to guarantee 60fps with zero layout shift or flashing.
 */
export const OMNITRIX_ANIMATION_CSS = `
@keyframes omniCoreBreathe {
  0%, 100% { opacity: 0.78; transform: scale(1); }
  50% { opacity: 0.96; transform: scale(1.025); }
}
@keyframes omniRingPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.52; }
}
@keyframes omniEnergySweep {
  0% { stroke-dashoffset: 64; opacity: 0.95; }
  100% { stroke-dashoffset: 0; opacity: 0.45; }
}
@keyframes omniShockwave {
  0% { transform: scale(0.84); opacity: 0.92; }
  100% { transform: scale(1.62); opacity: 0; }
}
@keyframes omniDialBloom {
  0% { opacity: 0; transform: scale(0.86); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes omniPodsSwapIn {
  0% { opacity: 0; transform: scale(0.88) rotate(-14deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes omniPodsSwapBack {
  0% { opacity: 0; transform: scale(1.07) rotate(12deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes omniGlyphOrbit {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}
@keyframes omniGlyphPulse {
  0%, 100% { transform: scaleY(0.55); opacity: 0.65; }
  50% { transform: scaleY(1); opacity: 1; }
}
@keyframes omniGlyphFloat {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-1.4px); }
}
@keyframes omniGlyphScan {
  0%, 100% { transform: translateY(-3px); opacity: 0.4; }
  50% { transform: translateY(3px); opacity: 1; }
}
@keyframes omniGlyphRipple {
  0% { transform: scale(0.6); opacity: 0.85; }
  100% { transform: scale(1.85); opacity: 0; }
}
@keyframes omniGlyphBeacon {
  0%, 100% { transform: scale(0.92); opacity: 0.74; }
  50% { transform: scale(1.06); opacity: 1; }
}
@keyframes omniGlyphGlow {
  0%, 100% { opacity: 0.42; }
  50% { opacity: 1; }
}
@keyframes omniGlyphStopCore {
  0%, 100% { opacity: 0.62; }
  50% { opacity: 1; }
}
@keyframes omniGlyphDashFlow {
  0% { stroke-dashoffset: 33; }
  100% { stroke-dashoffset: 0; }
}
@keyframes omniRingSwapIn {
  0% { opacity: 0; transform: scale(0.68) rotate(-28deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes omniRingSwapBack {
  0% { opacity: 0; transform: scale(1.16) rotate(22deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes omniCoreToast {
  0% { opacity: 0; transform: scale(0.7); }
  20% { opacity: 1; transform: scale(1.04); }
  85% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.92); }
}
@media (prefers-reduced-motion: reduce) {
  .omni-motion-guard, .omni-motion-guard * {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
`;

/**
 * Fixed-geometry, zero-flash 5-state Omnitrix Logo Core.
 * Preserves the iconic open-arc `( ⌛ )` silhouette from reference image_40b9f29e
 * while elevating it into a unique brushed-titanium & faceted emerald tech core.
 */
export function OmnitrixLogoCore({
  logoState,
  alertState,
  size = 44,
  spinAngle = 0,
  showCorePrism = true,
  pipCount = 0,
  className = "",
}: {
  readonly logoState: OmnitrixLogoState;
  readonly alertState: OmnitrixAlertState;
  readonly size?: number;
  readonly spinAngle?: number;
  readonly showCorePrism?: boolean;
  /** How many items need attention; drawn as pips under the hourglass instead of a corner badge. */
  readonly pipCount?: number;
  readonly className?: string;
}) {
  const uid = useId();
  const ambientId = `${uid}-ambient`;
  const arcMetalId = `${uid}-arc`;
  const arcTintId = `${uid}-arc-tint`;
  const prismGradId = `${uid}-prism`;

  const isAlerting = alertState === "waiting" || alertState === "question";
  const isTinted = alertState !== "idle";
  const isActive = logoState === "active" || alertState === "running";
  const isHover = logoState === "hovering";
  const isSpinning = logoState === "spinning";
  const isSelected = logoState === "selected";

  const { main: coreMain, bright: coreBright, deep: coreDeep } = ALERT_PALETTE[alertState];
  const arcFill = isTinted ? `url(#${arcTintId})` : `url(#${arcMetalId})`;
  const visiblePips = Math.min(Math.max(Math.floor(pipCount), 0), MAX_COUNT_PIPS);

  const arcScale = isHover ? 1.06 : isActive ? 0.95 : isSelected ? 1.03 : 1;
  const arcRotate = isSpinning ? spinAngle * 0.45 : 0;
  const circuitOpacity = isSpinning ? 0.72 : isSelected || isActive ? 0.58 : isHover ? 0.48 : 0.22;
  const glowOpacity = isActive ? 0.58 : isSelected ? 0.42 : isHover || isSpinning ? 0.36 : 0.18;
  const prismOpacity = showCorePrism ? (isActive ? 1 : isHover || isSpinning ? 0.96 : 0.88) : 0.18;

  const arcStyle: CSSProperties = {
    transformOrigin: "32px 32px",
    transform: `rotate(${arcRotate}deg) scale(${arcScale})`,
    transition: isSpinning
      ? "transform 160ms cubic-bezier(0.22, 1, 0.36, 1), filter 240ms ease"
      : "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), filter 240ms ease",
    filter: isTinted ? `drop-shadow(0 0 2.4px ${coreMain})` : "none",
    animation: isAlerting ? "omniRingPulse 480ms ease-out 1" : "none",
  };

  const prismStyle: CSSProperties = {
    transformOrigin: "32px 32px",
    opacity: prismOpacity,
    animation: "none",
    transform: isActive ? "scale(1.06)" : isHover ? "scale(1.03)" : "scale(1)",
    transition: "opacity 220ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: "block", flexShrink: 0 }}
    >
      <defs>
        <radialGradient id={ambientId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={coreMain} stopOpacity="0.85" />
          <stop offset="65%" stopColor={coreMain} stopOpacity="0.16" />
          <stop offset="100%" stopColor={coreMain} stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={arcMetalId}
          x1="12"
          y1="8"
          x2="52"
          y2="56"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#F3F7F5" />
          <stop offset="50%" stopColor="#8E9B95" />
          <stop offset="100%" stopColor="#DCE5E0" />
        </linearGradient>
        <linearGradient
          id={arcTintId}
          x1="12"
          y1="8"
          x2="52"
          y2="56"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={coreBright} />
          <stop offset="50%" stopColor={coreMain} />
          <stop offset="100%" stopColor={coreBright} />
        </linearGradient>
        <linearGradient
          id={prismGradId}
          x1="20"
          y1="14"
          x2="44"
          y2="50"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={coreBright} />
          <stop offset="52%" stopColor={coreMain} />
          <stop offset="100%" stopColor={coreDeep} />
        </linearGradient>
      </defs>

      {/* Ambient core halo */}
      <circle
        cx="32"
        cy="32"
        r="28"
        fill={`url(#${ambientId})`}
        style={{ opacity: glowOpacity, transition: "opacity 240ms ease" }}
      />

      {/* Subtle perimeter silicon circuit trace ticks (unique tech DNA) */}
      <g
        stroke={coreBright}
        strokeWidth="1"
        strokeLinecap="round"
        style={{ opacity: circuitOpacity, transition: "opacity 240ms ease" }}
      >
        <path d="M32 4V9M32 55V60M4 32H9M55 32H60" />
        <path
          d="M12.5 12.5L15.8 15.8M48.2 48.2L51.5 51.5M51.5 12.5L48.2 15.8M15.8 48.2L12.5 51.5"
          strokeOpacity="0.6"
        />
      </g>

      {/* Kinetic spin-energy perimeter arc (visible only while spinning or active) */}
      <circle
        cx="32"
        cy="32"
        r="25.5"
        stroke={coreBright}
        strokeWidth="1.2"
        strokeDasharray="16 48"
        strokeLinecap="round"
        style={{
          opacity: isSpinning || isActive ? 0.85 : 0,
          animation: isSpinning ? "omniEnergySweep 350ms ease-out 1" : "none",
          transition: "opacity 180ms ease",
        }}
      />

      {/* Iconic Open-Arc Brushed Titanium Housing `(   )` with chamfered tech segments */}
      <g style={arcStyle}>
        <path
          d="M23.2 10.6A22.8 22.8 0 0 0 23.2 53.4"
          stroke={arcFill}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <path
          d="M40.8 10.6A22.8 22.8 0 0 1 40.8 53.4"
          stroke={arcFill}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Inner micro-bevel tech arcs */}
        <path
          d="M21.8 15.2A18.8 18.8 0 0 0 21.8 48.8"
          stroke={coreMain}
          strokeOpacity={isSelected || isActive ? "0.6" : "0.24"}
          strokeWidth="0.9"
          strokeLinecap="round"
        />
        <path
          d="M42.2 15.2A18.8 18.8 0 0 1 42.2 48.8"
          stroke={coreMain}
          strokeOpacity={isSelected || isActive ? "0.6" : "0.24"}
          strokeWidth="0.9"
          strokeLinecap="round"
        />
      </g>

      {/* Selected lock pips at 12 & 6 o'clock */}
      <g style={{ opacity: isSelected ? 1 : 0, transition: "opacity 200ms ease" }}>
        <circle cx="32" cy="8.5" r="1.8" fill={coreBright} />
        <circle cx="32" cy="55.5" r="1.8" fill={coreBright} />
      </g>

      {/* Count pips: how many things need you, in the ring's color (replaces the old corner badge) */}
      {visiblePips > 0 ? (
        <g fill={coreBright}>
          {Array.from({ length: visiblePips }, (_, i) => (
            <circle
              key={i}
              cx={32 + (i - (visiblePips - 1) / 2) * 5.2}
              cy="58"
              r="1.7"
              style={{ filter: `drop-shadow(0 0 1.6px ${coreMain})` }}
            />
          ))}
        </g>
      ) : null}

      {/* Faceted Optical-Glass Vertical Hourglass Core with precision waist seam */}
      <g style={prismStyle}>
        <path
          d="M20.2 17.6A18.5 18.5 0 0 1 43.8 17.6L35.4 30.5H28.6L20.2 17.6Z"
          fill={`url(#${prismGradId})`}
        />
        <path
          d="M28.6 33.5H35.4L43.8 46.4A18.5 18.5 0 0 1 20.2 46.4L28.6 33.5Z"
          fill={`url(#${prismGradId})`}
        />
        {/* Upper crystal facet reflection */}
        <path
          d="M24.6 16.4A16 16 0 0 1 39.4 16.4L33.8 29.4H30.2L24.6 16.4Z"
          fill="#FFFFFF"
          fillOpacity="0.24"
        />
        {/* Precision waist optical seam */}
        <line
          x1="27.4"
          y1="32"
          x2="36.6"
          y2="32"
          stroke={coreBright}
          strokeWidth="0.9"
          strokeOpacity="0.7"
        />
      </g>
    </svg>
  );
}

/**
 * 16 bespoke tech-inspired animated Omnitrix glyphs for each spin-wheel pod and center readout.
 */
export function OmnitrixSlotGlyph({
  id,
  size = 20,
  selected = false,
  spinning = false,
  enabled = true,
}: {
  readonly id: OmnitrixSlotGlyphId;
  readonly size?: number;
  readonly selected?: boolean;
  readonly spinning?: boolean;
  readonly enabled?: boolean;
}) {
  const accent = !enabled ? "rgba(255,255,255,0.34)" : selected ? "#6EE7B7" : "#34D399";
  const frame = !enabled
    ? "rgba(255,255,255,0.28)"
    : selected
      ? "#F2F7F4"
      : "rgba(242,247,244,0.78)";
  const activeAnim = selected || spinning;
  const alertAccent = !enabled ? "rgba(255,255,255,0.32)" : selected ? "#FCD34D" : "#F59E0B";
  const alertBright = !enabled ? "rgba(255,255,255,0.4)" : "#FDE68A";
  const stopAccent = !enabled ? "rgba(255,255,255,0.32)" : selected ? "#FCA5A5" : "#F87171";

  switch (id) {
    case "quick-chat":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4.5 6.8L7.2 4.5H16.8L19.5 6.8V14.2L16.8 16.5H11.2L7.5 19.5V16.5H7.2L4.5 14.2V6.8Z"
            stroke={frame}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <g style={{ transformOrigin: "12px 10.5px" }}>
            <rect
              x="8.2"
              y="9.4"
              width="2"
              height="3.2"
              rx="1"
              fill={accent}
              style={{
                transformOrigin: "9.2px 11px",
                animation: activeAnim ? "omniGlyphPulse 900ms ease-in-out infinite" : "none",
              }}
            />
            <rect
              x="11"
              y="8"
              width="2"
              height="5.2"
              rx="1"
              fill={accent}
              style={{
                transformOrigin: "12px 10.6px",
                animation: activeAnim ? "omniGlyphPulse 900ms ease-in-out 140ms infinite" : "none",
              }}
            />
            <rect
              x="13.8"
              y="9.4"
              width="2"
              height="3.2"
              rx="1"
              fill={accent}
              style={{
                transformOrigin: "14.8px 11px",
                animation: activeAnim ? "omniGlyphPulse 900ms ease-in-out 280ms infinite" : "none",
              }}
            />
          </g>
        </svg>
      );

    case "threads":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="7.8" stroke={frame} strokeOpacity="0.45" strokeWidth="1.4" />
          <g
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphOrbit 2.4s linear infinite" : "none",
            }}
          >
            <path
              d="M12 4.2A7.8 7.8 0 0 1 19.2 9"
              stroke={accent}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="19.2" cy="9" r="1.7" fill={accent} />
            <circle cx="4.8" cy="15" r="1.5" fill={frame} />
          </g>
          <circle cx="12" cy="12" r="2.4" fill={accent} />
        </svg>
      );

    case "notchHud":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="3"
            y="6.5"
            width="18"
            height="11"
            rx="3"
            stroke={frame}
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <path
            d="M7.8 6.5H16.2V8.8C16.2 9.9 15.3 10.8 14.2 10.8H9.8C8.7 10.8 7.8 9.9 7.8 8.8V6.5Z"
            fill={accent}
          />
          <rect
            x="9.3"
            y="13"
            width="1.5"
            height="2.4"
            rx="0.75"
            fill={accent}
            style={{
              transformOrigin: "10px 14.2px",
              animation: activeAnim ? "omniGlyphPulse 850ms ease-in-out infinite" : "none",
            }}
          />
          <rect
            x="11.3"
            y="12"
            width="1.5"
            height="3.4"
            rx="0.75"
            fill={accent}
            style={{
              transformOrigin: "12px 13.7px",
              animation: activeAnim ? "omniGlyphPulse 850ms ease-in-out 130ms infinite" : "none",
            }}
          />
          <rect
            x="13.3"
            y="13"
            width="1.5"
            height="2.4"
            rx="0.75"
            fill={accent}
            style={{
              transformOrigin: "14px 14.2px",
              animation: activeAnim ? "omniGlyphPulse 850ms ease-in-out 260ms infinite" : "none",
            }}
          />
        </svg>
      );

    case "projectsRail":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="4.5" width="16" height="15" rx="3" stroke={frame} strokeWidth="1.5" />
          <line
            x1="9.2"
            y1="4.5"
            x2="9.2"
            y2="19.5"
            stroke={frame}
            strokeOpacity="0.5"
            strokeWidth="1.4"
          />
          <g
            style={{
              animation: activeAnim ? "omniGlyphFloat 1.5s ease-in-out infinite" : "none",
            }}
          >
            <rect x="5.9" y="7.2" width="1.6" height="4.4" rx="0.8" fill={accent} />
            <circle cx="6.7" cy="14.5" r="0.9" fill={frame} />
          </g>
          <path
            d="M12 9.2H17M12 12.4H15.5M12 15.6H17"
            stroke={frame}
            strokeOpacity="0.7"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );

    case "artifactsExplorer":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g
            style={{ animation: activeAnim ? "omniGlyphFloat 1.7s ease-in-out infinite" : "none" }}
          >
            <path
              d="M12 3.8L19.2 7.8L12 11.8L4.8 7.8L12 3.8Z"
              fill={accent}
              fillOpacity="0.26"
              stroke={accent}
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d="M4.8 12.2L12 16.2L19.2 12.2"
              stroke={frame}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M4.8 16.1L12 20.1L19.2 16.1"
              stroke={frame}
              strokeOpacity="0.55"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      );

    case "promptEnhancer":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphOrbit 5s linear infinite" : "none",
            }}
          >
            <path
              d="M12 3.5V6.2M12 17.8V20.5M3.5 12H6.2M17.8 12H20.5"
              stroke={frame}
              strokeOpacity="0.65"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
          <path
            d="M12 6.8L14.2 9.8L17.2 12L14.2 14.2L12 17.2L9.8 14.2L6.8 12L9.8 9.8L12 6.8Z"
            fill={accent}
            fillOpacity="0.28"
            stroke={accent}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="1.4" fill={accent} />
        </svg>
      );

    case "openDesignStudio":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M6.5 17.5C6.5 11.5 11.5 6.5 17.5 6.5"
            stroke={accent}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <line
            x1="6.5"
            y1="6.5"
            x2="17.5"
            y2="6.5"
            stroke={frame}
            strokeOpacity="0.45"
            strokeWidth="1.2"
            strokeDasharray="2 2"
          />
          <line
            x1="6.5"
            y1="6.5"
            x2="6.5"
            y2="17.5"
            stroke={frame}
            strokeOpacity="0.45"
            strokeWidth="1.2"
            strokeDasharray="2 2"
          />
          <rect x="4.8" y="4.8" width="3.4" height="3.4" rx="0.8" fill={frame} />
          <circle cx="17.5" cy="6.5" r="2.1" fill={accent} />
          <circle cx="6.5" cy="17.5" r="2.1" fill={accent} />
          <path
            d="M12.5 12.5L18.5 15L15.6 16.3L14.3 19.2L12.5 12.5Z"
            fill={frame}
            style={{ animation: activeAnim ? "omniGlyphFloat 1.4s ease-in-out infinite" : "none" }}
          />
        </svg>
      );

    case "previewStudio":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M5.5 8.5V5.5H8.5M15.5 5.5H18.5V8.5M18.5 15.5V18.5H15.5M8.5 18.5H5.5V15.5"
            stroke={frame}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="8.2"
            y="8.2"
            width="7.6"
            height="7.6"
            rx="1.6"
            stroke={accent}
            strokeOpacity="0.6"
            strokeWidth="1.3"
          />
          <line
            x1="7.5"
            y1="12"
            x2="16.5"
            y2="12"
            stroke={accent}
            strokeWidth="1.8"
            strokeLinecap="round"
            style={{ animation: activeAnim ? "omniGlyphScan 1.5s ease-in-out infinite" : "none" }}
          />
        </svg>
      );

    case "appTester":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M0 3.55 5.7 9.27 5.01 10.69 12.01 7.61 18.95 10.66 18.3 9.29 24 3.55 21.13 11.41 23.35 10.26 19.2 15.27 19.29 12.91 17 16.82 12.01 20.45 9.54 17.96 4.2 19.87 7.07 16.66 6.76 16.75 4.38 13 4.38 15.2 0.72 10.22 2.56 11.23Z"
            fill={frame}
          />
          <path
            d="M5.9 6.42C6.98 5.7 8.4 5.19 9.95 5.12L10.98 5.12Q11.49 5.12 11.38 5.55L10.96 7.18Q10.89 7.34 10.62 7.41L7.32 8.35Q7.03 8.44 6.85 8.17L5.88 6.65Q5.81 6.51 5.9 6.42ZM12.73 5.21C14.14 4.96 15.87 5.28 17.22 5.9Q17.74 6.13 18.07 6.4Q18.28 6.51 18.07 6.8L17.15 8.15Q16.97 8.46 16.66 8.35L13.36 7.36Q13.16 7.32 13.09 7.14L12.62 5.57Q12.53 5.3 12.73 5.21ZM5.43 11.63 11.09 14.1 7.57 14.73ZM18.32 11.63 12.55 14.17 16.07 14.86Z"
            fill={accent}
          />
        </svg>
      );

    case "pooledUsage":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M5.6 16.8A8 8 0 1 1 18.4 16.8"
            stroke={frame}
            strokeOpacity="0.4"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M5.6 16.8A8 8 0 0 1 16.2 5.2"
            stroke={accent}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12.5" r="2.2" fill={accent} />
          <path
            d="M12 12.5L15.4 8.6"
            stroke={frame}
            strokeWidth="1.6"
            strokeLinecap="round"
            style={{
              transformOrigin: "12px 12.5px",
              transform: activeAnim ? "rotate(12deg)" : "rotate(0deg)",
              transition: "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          />
        </svg>
      );

    case "settings":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <polygon
            points="12,3.6 19.2,7.8 19.2,16.2 12,20.4 4.8,16.2 4.8,7.8"
            stroke={frame}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <g
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphOrbit 4.5s linear infinite" : "none",
            }}
          >
            <circle cx="12" cy="12" r="3.2" stroke={accent} strokeWidth="1.6" />
            <path
              d="M12 6.8V8.8M16.5 14.6L14.8 13.6M7.5 14.6L9.2 13.6"
              stroke={accent}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
        </svg>
      );

    case "next-waiting":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          {activeAnim ? (
            <g>
              <circle
                cx="12"
                cy="12"
                r="7.2"
                stroke={alertAccent}
                strokeOpacity="0.6"
                strokeWidth="1.2"
                style={{
                  transformOrigin: "12px 12px",
                  animation: "omniGlyphRipple 1.6s ease-out infinite",
                }}
              />
              <circle
                cx="12"
                cy="12"
                r="7.2"
                stroke={alertAccent}
                strokeOpacity="0.4"
                strokeWidth="1.2"
                style={{
                  transformOrigin: "12px 12px",
                  animation: "omniGlyphRipple 1.6s ease-out 800ms infinite",
                }}
              />
            </g>
          ) : null}
          <path
            d="M12 3.2L18.9 7.3V16.7L12 20.8L5.1 16.7V7.3L12 3.2Z"
            stroke={frame}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M12 7.1L15.9 12L12 16.9L8.1 12L12 7.1Z"
            fill={alertAccent}
            fillOpacity="0.26"
            stroke={alertAccent}
            strokeWidth="1.4"
            strokeLinejoin="round"
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphBeacon 1.1s ease-in-out infinite" : "none",
            }}
          />
          <circle
            cx="12"
            cy="12"
            r="1.8"
            fill={alertBright}
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphBeacon 1.1s ease-in-out infinite" : "none",
            }}
          />
          <path
            d="M12 5V6.6M19 8.8L17.6 9.6M5 8.8L6.4 9.6"
            stroke={alertAccent}
            strokeOpacity="0.6"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "new-thread":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M9.5 3.3H14.5L20.7 9.5V14.5L14.5 20.7H9.5L3.3 14.5V9.5L9.5 3.3Z"
            stroke={frame}
            strokeOpacity="0.62"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M12 5.9L18.1 12L12 18.1L5.9 12L12 5.9Z"
            fill={accent}
            fillOpacity="0.14"
            stroke={accent}
            strokeWidth="1.2"
            strokeLinejoin="round"
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphGlow 1.5s ease-in-out infinite" : "none",
            }}
          />
          <path
            d="M12 7.7V16.3M7.7 12H16.3"
            stroke={accent}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="1.5" fill={frame} />
        </svg>
      );

    case "stop-run":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <polygon
            points="8.6,2.9 15.4,2.9 21.1,8.6 21.1,15.4 15.4,21.1 8.6,21.1 2.9,15.4 2.9,8.6"
            stroke={frame}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <polygon
            points="9.1,6.2 14.9,6.2 17.8,9.1 17.8,14.9 14.9,17.8 9.1,17.8 6.2,14.9 6.2,9.1"
            fill="none"
            stroke={stopAccent}
            strokeOpacity="0.4"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <rect
            x="8.1"
            y="8.1"
            width="7.8"
            height="7.8"
            rx="1.4"
            fill={stopAccent}
            style={{
              animation: activeAnim ? "omniGlyphStopCore 880ms ease-in-out infinite" : "none",
            }}
          />
          <path
            d="M12 2.9V4.6M21.1 12H19.4M2.9 12H4.6M12 21.1V19.4"
            stroke={frame}
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "slash-power":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g
            stroke={frame}
            strokeOpacity="0.7"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4.2 8.4V4.2H8.4" />
            <path d="M19.8 8.4V4.2H15.6" />
            <path d="M4.2 15.6V19.8H8.4" />
            <path d="M19.8 15.6V19.8H15.6" />
          </g>
          <path
            d="M15.9 4.6L8.1 19.4"
            stroke={accent}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray={activeAnim ? "7 4" : undefined}
            style={
              activeAnim ? { animation: "omniGlyphDashFlow 620ms linear infinite" } : undefined
            }
          />
          <circle cx="8.1" cy="19.4" r="1.5" fill={accent} fillOpacity={enabled ? 0.9 : 0.3} />
          <circle cx="15.9" cy="4.6" r="1.5" fill={accent} fillOpacity={enabled ? 0.9 : 0.3} />
        </svg>
      );

    case "command-palette":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="11.2" cy="11.2" r="6.6" stroke={frame} strokeWidth="1.5" />
          <circle cx="11.2" cy="11.2" r="3.4" stroke={frame} strokeOpacity="0.35" strokeWidth="1" />
          <path d="M15.9 15.9L20.6 20.6" stroke={frame} strokeWidth="1.9" strokeLinecap="round" />
          <g
            style={{
              transformOrigin: "11.2px 11.2px",
              animation: activeAnim ? "omniGlyphOrbit 3.8s linear infinite" : "none",
            }}
          >
            <path
              d="M11.2 2.9V5.1M11.2 17.3V19.5M2.9 11.2H5.1M17.3 11.2H19.5"
              stroke={accent}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
          <circle
            cx="11.2"
            cy="11.2"
            r="1.9"
            fill={accent}
            style={{
              transformOrigin: "11.2px 11.2px",
              animation: activeAnim ? "omniGlyphGlow 1.4s ease-in-out infinite" : "none",
            }}
          />
        </svg>
      );

    case "pull-requests":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M9 4.4V19.6"
            stroke={accent}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeDasharray={activeAnim ? "7 4" : undefined}
            style={
              activeAnim ? { animation: "omniGlyphDashFlow 900ms linear infinite" } : undefined
            }
          />
          <path
            d="M4.6 7.3L9 12M19.4 16.7L9 12"
            stroke={frame}
            strokeOpacity="0.72"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="4.6" cy="7.3" r="2" fill={frame} fillOpacity={enabled ? 0.9 : 0.35} />
          <circle cx="19.4" cy="16.7" r="2" fill={frame} fillOpacity={enabled ? 0.9 : 0.35} />
          <path
            d="M9 8.1L12.4 12L9 15.9L5.6 12L9 8.1Z"
            fill={accent}
            fillOpacity="0.24"
            stroke={accent}
            strokeWidth="1.4"
            strokeLinejoin="round"
            style={{
              transformOrigin: "9px 12px",
              animation: activeAnim ? "omniGlyphGlow 1.3s ease-in-out infinite" : "none",
            }}
          />
          <circle cx="9" cy="19.6" r="1.6" fill={accent} />
        </svg>
      );

    case "modelPicker":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4.5" y="4.5" width="15" height="15" rx="3.2" stroke={frame} strokeWidth="1.5" />
          <path
            d="M8.5 2.5V4.5M12 2.5V4.5M15.5 2.5V4.5M8.5 19.5V21.5M12 19.5V21.5M15.5 19.5V21.5M2.5 9H4.5M2.5 15H4.5M19.5 9H21.5M19.5 15H21.5"
            stroke={frame}
            strokeOpacity="0.6"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <polygon
            points="12,7.6 15.8,12 12,16.4 8.2,12"
            fill={accent}
            fillOpacity="0.28"
            stroke={accent}
            strokeWidth="1.5"
            strokeLinejoin="round"
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphBeacon 1.3s ease-in-out infinite" : "none",
            }}
          />
          <circle cx="12" cy="12" r="1.4" fill={accent} />
        </svg>
      );

    case "approvals":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3.2L19 6.2V11.8C19 16.2 15.9 19.6 12 20.9C8.1 19.6 5 16.2 5 11.8V6.2L12 3.2Z"
            fill={alertAccent}
            fillOpacity="0.14"
            stroke={frame}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M8.7 12.1L11.1 14.5L15.6 9.6"
            stroke={alertAccent}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              transformOrigin: "12px 12px",
              animation: activeAnim ? "omniGlyphBeacon 1.2s ease-in-out infinite" : "none",
            }}
          />
        </svg>
      );

    case "mode":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.8" y="6.2" width="16.4" height="5" rx="2.5" stroke={frame} strokeWidth="1.4" />
          <circle
            cx="15.5"
            cy="8.7"
            r="1.7"
            fill={accent}
            style={{
              transformOrigin: "15.5px 8.7px",
              animation: activeAnim ? "omniGlyphGlow 1.3s ease-in-out infinite" : "none",
            }}
          />
          <rect
            x="3.8"
            y="13.2"
            width="16.4"
            height="5"
            rx="2.5"
            stroke={frame}
            strokeOpacity="0.65"
            strokeWidth="1.4"
          />
          <circle cx="8.5" cy="15.7" r="1.7" fill={frame} />
        </svg>
      );

    case "tools":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="4.2"
            y="4.2"
            width="6.6"
            height="6.6"
            rx="1.6"
            stroke={accent}
            strokeWidth="1.5"
            fill={accent}
            fillOpacity="0.18"
          />
          <rect
            x="13.2"
            y="4.2"
            width="6.6"
            height="6.6"
            rx="1.6"
            stroke={frame}
            strokeWidth="1.5"
          />
          <rect
            x="4.2"
            y="13.2"
            width="6.6"
            height="6.6"
            rx="1.6"
            stroke={frame}
            strokeWidth="1.5"
          />
          <rect
            x="13.2"
            y="13.2"
            width="6.6"
            height="6.6"
            rx="1.6"
            stroke={accent}
            strokeWidth="1.5"
            style={{
              transformOrigin: "16.5px 16.5px",
              animation: activeAnim ? "omniGlyphBeacon 1.4s ease-in-out infinite" : "none",
            }}
          />
        </svg>
      );

    case "brainstorm":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M5.5 13.5C5.5 9.1 8.4 6 12 6C15.6 6 18.5 9.1 18.5 13.5"
            stroke={frame}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M7.8 13.5C7.8 10.6 9.6 8.5 12 8.5C14.4 8.5 16.2 10.6 16.2 13.5"
            stroke={accent}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M12.6 3.5L10.4 7.8H13.3L11.2 12"
            stroke={accent}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M6.8 16.2H17.2M9.2 19H14.8"
            stroke={frame}
            strokeOpacity="0.8"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case "branchBack":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M14.8 6.4L9.2 12L14.8 17.6"
            stroke={accent}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10.2 12H18.5"
            stroke={frame}
            strokeOpacity="0.6"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

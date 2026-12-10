import React from "react";

/**
 * Minimal geometric Omnitrix dial/hourglass mark — restrained Apple/Linear craft
 * with a subtle emerald core nod to Ben 10's Omnitrix.
 */
export function OmnitrixMark({
  size = 20,
  active = true,
  className = "",
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-label="T3 Omnitrix"
    >
      <circle
        cx="14"
        cy="14"
        r="12.25"
        fill="#090c0e"
        stroke={active ? "rgba(52, 211, 153, 0.65)" : "rgba(255,255,255,0.22)"}
        strokeWidth="1.5"
      />
      <path
        d="M8.5 7.5H19.5L14 14L19.5 20.5H8.5L14 14L8.5 7.5Z"
        fill={active ? "#10b981" : "rgba(255,255,255,0.45)"}
        fillOpacity={active ? "0.92" : "0.5"}
      />
      <circle cx="14" cy="14" r="1.6" fill="#090c0e" />
    </svg>
  );
}

/**
 * Minimal swept manta-wing chevron for Jetray (the Raycast extension module).
 */
export function JetrayMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-label="Jetray">
      <rect width="24" height="24" rx="6" fill="url(#jetrayGrad)" />
      <path
        d="M4.5 14.5L12 7.5L19.5 14.5L15.2 13.4L12 16.5L8.8 13.4L4.5 14.5Z"
        fill="#ffffff"
      />
      <defs>
        <linearGradient id="jetrayGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ff6b6b" />
          <stop offset="1" stopColor="#e11d48" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function ActivityWave() {
  return (
    <span className="omni-wave" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

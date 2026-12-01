// Paper-cut emblems for a workout kind: shoe, barbell, moon, or a dashed empty slot. Colours come from CSS tokens (see calendar.css).
import type { WorkoutKind } from "../lib/plan-api";

export type EmblemKind = WorkoutKind | "Empty";

function Shapes({ kind }: { kind: EmblemKind }) {
  if (kind === "Run") return <>
    <path className="main" d="M20 74 C20 62 28 54 38 54 L50 54 C56 62 64 66 78 68 L110 72 C122 74 130 80 130 88 L130 94 L20 94 Z" />
    <path className="main2" d="M16 94 H134 V101 Q134 105 130 105 H20 Q16 105 16 101 Z" />
    <rect className="cut" x="42" y="62" width="14" height="4" rx="2" transform="rotate(24 49 64)" />
    <rect className="cut" x="52" y="66" width="14" height="4" rx="2" transform="rotate(24 59 68)" />
    <rect className="cut" x="62" y="70" width="14" height="4" rx="2" transform="rotate(24 69 72)" />
    <path className="line" d="M2 40 H26 M8 52 H22 M0 64 H14" strokeWidth="5" strokeLinecap="round" />
    <path className="road" d="M10 114 H150" strokeWidth="4" strokeLinecap="round" strokeDasharray="14 10" />
  </>;
  if (kind === "Strength") return <>
    <rect className="main2" x="40" y="54" width="80" height="10" rx="3" />
    <rect className="main" x="28" y="32" width="16" height="54" rx="4" />
    <rect className="main" x="116" y="32" width="16" height="54" rx="4" />
    <rect className="main2" x="12" y="42" width="14" height="34" rx="4" />
    <rect className="main2" x="134" y="42" width="14" height="34" rx="4" />
    <rect className="cut" x="33" y="38" width="4" height="30" rx="2" />
    <rect className="cut" x="123" y="38" width="4" height="30" rx="2" />
  </>;
  if (kind === "Rest") return <>
    <path className="main" d="M100 14 A44 44 0 1 0 140 82 A34 34 0 1 1 100 14 Z" />
    <path className="main2" d="M20 100 C20 70 42 62 66 64 C66 86 48 106 20 100 Z" />
    <path className="vein" d="M24 98 C34 84 46 76 60 70" strokeWidth="2.5" strokeLinecap="round" />
    <circle className="main2" cx="126" cy="26" r="4" />
    <circle className="main2" cx="144" cy="46" r="3" />
    <circle className="main2" cx="90" cy="96" r="3" />
  </>;
  return <>
    <rect className="empty" x="34" y="18" width="92" height="88" rx="14" strokeWidth="4" strokeDasharray="10 8" />
    <rect className="main2" x="76" y="42" width="8" height="40" rx="3" />
    <rect className="main2" x="60" y="58" width="40" height="8" rx="3" />
  </>;
}

/** Decorative: size comes from the parent via CSS (width), colour from the card's --k. */
export function WorkoutEmblem({ kind }: { kind: EmblemKind }) {
  return <svg className="cal-emblem" viewBox="0 0 160 120" aria-hidden="true" focusable="false">
    <g className="sh" transform="translate(4 5)"><Shapes kind={kind} /></g>
    <g><Shapes kind={kind} /></g>
  </svg>;
}

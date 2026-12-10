import type { CSSProperties, ReactNode } from "react";
import { runTypeStyleVars } from "../lib/run-type-style";
import { emblemKind, shoeTint, type EmblemKind, type EmblemSource } from "../lib/emblem";
import "../emblem.css";

/** One cut of paper: a hairline shadow copy under the shape, no filter, so a long list of emblems stays cheap. */
function Cut({ d, tone, circle }: { d: string; tone: "a" | "b" | "dot" | "ink"; circle?: [number, number, number] }) {
  const style = { fill: `var(--emb-${tone})` };
  if (circle) {
    const [cx, cy, r] = circle;
    return <><circle cx={cx} cy={cy + 1} r={r} className="emblem-shade" /><circle cx={cx} cy={cy} r={r} style={style} /></>;
  }
  return <><path d={d} transform="translate(0 1)" className="emblem-shade" /><path d={d} style={style} /></>;
}

const SHAPES: Record<EmblemKind, ReactNode> = {
  easy: <><Cut tone="a" d="M-2 34 Q12 22 24 30 T50 26 V50 H-2Z" /><Cut tone="b" d="M-2 40 Q16 32 30 38 T50 36 V50 H-2Z" /></>,
  recovery: <><Cut tone="a" d="M-2 36 Q10 30 22 36 T50 34 V50 H-2Z" /><Cut tone="b" d="M-2 42 Q12 38 24 42 T50 40 V50 H-2Z" /></>,
  long: <><Cut tone="a" d="M-2 36 L10 22 L20 30 L32 16 L50 34 V50 H-2Z" /><Cut tone="b" d="M-2 42 Q22 30 50 40 V50 H-2Z" /></>,
  tempo: <><Cut tone="a" d="M-2 40 Q24 14 50 30 V50 H-2Z" /><Cut tone="b" d="M-2 44 Q26 30 50 42 V50 H-2Z" /></>,
  interval: <><Cut tone="a" d="M-2 40 L8 24 L14 40 L22 18 L30 40 L38 24 L50 40 V50 H-2Z" /><Cut tone="b" d="M-2 44 H50 V50 H-2Z" /></>,
  hill: <><Cut tone="a" d="M-2 40 L16 18 L26 32 L34 24 L50 40 V50 H-2Z" /><Cut tone="b" d="M-2 44 Q24 36 50 44 V50 H-2Z" /></>,
  race: <><Cut tone="b" d="M13 14 H16 V42 H13Z" /><Cut tone="a" d="M16 15 H34 L30 21 L34 27 H16Z" /><Cut tone="b" d="M-2 42 H50 V50 H-2Z" /></>,
  strength: <><Cut tone="a" d="M9 27 H37 V34 H9Z" /><Cut tone="b" d="M6 22 H12 V39 H6Z" /><Cut tone="b" d="M34 22 H40 V39 H34Z" /></>,
  rest: <Cut tone="b" d="M-2 40 Q24 32 50 40 V50 H-2Z" />,
  lt: <><Cut tone="a" d="M-2 30 L10 30 L15 20 L23 40 L28 28 L50 28 V50 H-2Z" /><Cut tone="b" d="M-2 44 H50 V50 H-2Z" /></>,
  run: <><Cut tone="a" d="M-2 44 Q14 30 26 38 T50 30 V50 H-2Z" /><Cut tone="b" d="M-2 46 H50 V50 H-2Z" /></>,
};

const MOON = "M30 9a8 8 0 1 0 6 13 7 7 0 1 1-6-13Z";

type Size = "md" | "lg";

/** Paper-cut emblem for a Planned Workout kind or Run Type, sized like an app icon. Decorative. */
export function Emblem({ kind, size = "md", tint }: { kind: EmblemKind; size?: Size; tint?: string | null }) {
  return (
    <span className="emblem" data-kind={kind} data-size={size} data-tint={tint ?? undefined} style={tint ? runTypeStyleVars(tint) : undefined} aria-hidden="true">
      <svg viewBox="0 0 46 46" focusable="false">
        <rect width="46" height="46" style={{ fill: "var(--emb-s)" }} />
        {kind === "rest" ? <Cut tone="dot" d={MOON} /> : <Cut tone="dot" d="" circle={[33, 14, 5]} />}
        {SHAPES[kind]}
      </svg>
    </span>
  );
}

/** The emblem a Planned Workout wears, from its kind and Run Type; `tint` (a Run Type colour key) recolours it. */
export function WorkoutKindEmblem({ source, size, tint }: { source: EmblemSource; size?: Size; tint?: string | null }) {
  return <Emblem kind={emblemKind(source)} size={size} tint={tint} />;
}

/** A shoe: its photo when it has one, else a cut-out shoe tinted for this pair. Decorative. */
export function ShoeEmblem({ shoeId, photoUrl, size = "md" }: { shoeId: string; photoUrl?: string | null; size?: Size }) {
  if (photoUrl) {
    return <span className="emblem" data-kind="shoe-photo" data-size={size} aria-hidden="true"><img src={photoUrl} alt="" loading="lazy" decoding="async" /></span>;
  }
  const tint = { "--shoe-tint": `var(--shoe-${shoeTint(shoeId)})` } as CSSProperties;
  return (
    <span className="emblem" data-kind="shoe" data-size={size} style={tint} aria-hidden="true">
      <svg viewBox="0 0 46 46" focusable="false">
        <Cut tone="ink" d="M6 31V18l8 2.5c2 3.5 5 4.5 8.5 4.5l9 2c4.5 1 8 3 8.5 7H6Z" />
        <Cut tone="dot" d="M5 34h36v4.5H5Z" />
      </svg>
    </span>
  );
}

import { useId } from "react";
import { fitRoute } from "../lib/run-icon-route";
import { PATTERNS, runTypePattern, runTypeStyleVars } from "../lib/run-type-style";
import "../run-type-style.css";

/** Points of an icon route, normalised to the unit square. */
export type TileRoute = readonly (readonly [number, number])[];

/** A Run Type's paper-cut pattern in its colour, with an optional route drawn over it. Unknown keys render neutral. */
export function PatternTile({ pattern, color, route, size, testId, className }: { pattern: string | null | undefined; color: string | null | undefined; route?: TileRoute | null; size?: "sm" | "lg"; testId?: string; className?: string }) {
  const filter = `cut-${useId().replace(/\W/g, "")}`;
  const key = runTypePattern(pattern);
  const withRoute = !!route && route.length > 1;
  const soft = withRoute ? 0.55 : 0.75, deep = withRoute ? 0.8 : 1;
  const drawn = withRoute ? fitRoute(route) : null;
  return <span className={className ? `pattern-tile ${className}` : "pattern-tile"} data-size={size} data-route={withRoute ? "line" : "none"} data-testid={testId} data-pattern={key} style={runTypeStyleVars(color)}>
    <svg viewBox="0 0 60 60" aria-hidden="true" focusable="false">
      <defs><filter id={filter} x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy=".9" stdDeviation=".8" floodColor="#1a1008" floodOpacity=".28" /></filter></defs>
      {PATTERNS[key].shapes.map((shape, i) => {
        const fill = shape.layer === "tile" ? "var(--rt-tile)" : "var(--rt-layer)";
        const common = { fill, fillOpacity: shape.layer === "a" ? soft : shape.layer === "b" ? deep : 1, filter: shape.layer === "tile" ? undefined : `url(#${filter})` };
        if (shape.tag === "path") return <path key={i} d={shape.d} {...common} />;
        if (shape.tag === "circle") return <circle key={i} cx={shape.cx} cy={shape.cy} r={shape.r} {...common} />;
        return <rect key={i} x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} {...common} />;
      })}
      {drawn ? <>
        <path d={drawn.d} fill="none" stroke="var(--rt-tile)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" opacity=".9" />
        <path d={drawn.d} fill="none" stroke="var(--rt-ink)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={drawn.start[0]} cy={drawn.start[1]} r="3" fill="var(--rt-tile)" stroke="var(--rt-ink)" strokeWidth="1.6" />
      </> : null}
    </svg>
  </span>;
}

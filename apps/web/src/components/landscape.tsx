import { useId } from "react";

const fill = (token: string) => ({ fill: `var(--art-${token})` });
const STARS: [number, number, number][] = [[40, 30, 1.3], [120, 18, 1], [200, 42, 1.4], [250, 20, 1], [372, 100, 1.2], [160, 70, 1]];

/**
 * Paper-cut landscape: sky, sun or moon, cloud and three layers of hills. Colours are --art-* tokens, so the same
 * markup is a day scene on paper and a moonlit night on charcoal. Decorative, and it reserves its own height in
 * CSS (.landscape in paper.css), so it never moves the page.
 */
export function Landscape({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const sky = `${id}-sky`;
  const cut = `${id}-cut`;
  const shape = { filter: `url(#${cut})` };
  return (
    <div className={className ? `landscape ${className}` : "landscape"} aria-hidden="true">
      <svg viewBox="0 0 390 250" preserveAspectRatio="xMidYMid slice" focusable="false">
        <defs>
          <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: "var(--art-sky1)" }} />
            <stop offset="1" style={{ stopColor: "var(--art-sky2)" }} />
          </linearGradient>
          <filter id={cut} x="-10%" y="-10%" width="120%" height="140%">
            <feDropShadow dx="0" dy="1.6" stdDeviation="1.4" floodColor="#1a1008" floodOpacity=".34" />
          </filter>
        </defs>
        <rect width="390" height="250" fill={`url(#${sky})`} />
        <g style={fill("star")}>{STARS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} />)}</g>
        <circle cx="318" cy="56" r="26" style={{ ...fill("sun1"), ...shape }} />
        <circle cx="318" cy="56" r="17" style={{ ...fill("sun2"), ...shape }} />
        <path d="M240 92 q10-14 26-8 q8-12 24-4 q16-2 16 12 Z" style={{ ...fill("cloud"), ...shape }} />
        <path d="M0 168 L46 130 L84 152 L140 104 L196 146 L246 118 L300 150 L352 122 L390 140 V250 H0Z" style={{ ...fill("far"), ...shape }} />
        <path d="M0 186 Q60 150 120 172 T250 164 T390 170 V250 H0Z" style={{ ...fill("mid"), ...shape }} />
        <path d="M0 206 Q90 178 180 196 T390 192 V250 H0Z" style={{ ...fill("near"), ...shape }} />
        <path d="M150 250 C176 226 210 214 236 206 C258 200 276 198 300 196 L306 200 C284 204 262 208 244 216 C220 226 198 240 184 250Z" style={{ ...fill("road"), ...shape }} />
        <path d="M0 230 Q100 212 200 226 T390 222 V250 H0Z" style={{ ...fill("front"), ...shape }} />
      </svg>
    </div>
  );
}

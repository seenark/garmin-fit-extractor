/* Paper-cut scenes: hand-drawn SVG layers from fixed seeds, no raster art. Colours are --art-* tokens, so Latte is a day scene and Mocha a night scene
   (moon, stars, cool light). The markup is built from seeds and numbers only (no user text), so injecting it as HTML is safe. */
import { useMemo } from "react";

export type SceneKind = "home" | "runs" | "run-detail" | "plan" | "lt" | "settings" | "landing";

function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fill = (name: string) => `style="fill:var(--art-${name})"`;
const stroke = (name: string) => `var(--art-${name})`;
const num = (n: number) => n.toFixed(0);

function ridge(seed: number, y0: number, amp: number, n: number, h = 460, w = 1200) {
  const R = rng(seed);
  let d = `M0 ${h}`;
  for (let i = 0; i <= n; i++) {
    const peak = i % 2 === 0;
    d += ` L${num((w / n) * i)} ${num(peak ? y0 - amp * (0.45 + 0.55 * R()) : y0 - amp * 0.12 * R())}`;
  }
  return `${d} L${w} ${h} Z`;
}

// Smooth quadratic path through points, closed down to the sheet bottom.
function smooth(points: [number, number][], h = 460) {
  let d = `M0 ${h} L${num(points[0][0])} ${num(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    const [px, py] = points[i - 1];
    d += ` Q${num(px)} ${num(py)} ${num((px + x) / 2)} ${num((py + y) / 2)}`;
  }
  const last = points[points.length - 1];
  return `${d} L${num(last[0])} ${num(last[1])} L1200 ${num(last[1])} L1200 ${h} Z`;
}

// Rolling hill through seeded points; used where a zig-zag would read as rock.
function hill(seed: number, y0: number, amp: number) {
  const R = rng(seed);
  return smooth(Array.from({ length: 9 }, (_, i) => [i * 150, y0 - amp * R()] as [number, number]));
}

// The run's own elevation profile as a ridge: lowest point sits at the base, highest at the top of the range.
function profileRidge(elevation: readonly number[], base: number, amp: number) {
  const n = Math.min(24, elevation.length);
  const sampled = Array.from({ length: n }, (_, i) => elevation[Math.round((i * (elevation.length - 1)) / Math.max(1, n - 1))]);
  const lo = Math.min(...sampled);
  const span = Math.max(...sampled) - lo || 1;
  return smooth(sampled.map((v, i) => [(1200 * i) / (n - 1), base - (amp * (v - lo)) / span] as [number, number]));
}

const cut = (c: string, d: string) => `<path filter="url(#pp-cut)" ${fill(c)} d="${d}"/>`;
const lay = (body: string) => `<g filter="url(#pp-cut)">${body}</g>`;
const orb = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" ${fill("orb")}/><circle cx="${x}" cy="${y}" r="${r * 0.6}" ${fill("orb2")}/>`;
const cloud = (x: number, y: number, s: number) =>
  `<path transform="translate(${x} ${y}) scale(${s})" ${fill("cloud")} d="M0 30 a18 18 0 0 1 14 -29 a24 24 0 0 1 44 -6 a20 20 0 0 1 30 12 a16 16 0 0 1 8 23 z"/>`;
const clouds = (list: [number, number, number][]) => lay(list.map(([x, y, s]) => cloud(x, y, s)).join(""));
const bush = (x: number, y: number, s: number) =>
  `<g transform="translate(${x} ${y}) scale(${s})" ${fill("green-d")}><circle cx="0" cy="-10" r="14"/><circle cx="18" cy="-16" r="18"/><circle cx="38" cy="-9" r="13"/><rect x="-14" y="-8" width="66" height="8"/></g>`;

// Straight-cut slopes with a zig-zag snow line.
function fuji(cx: number, by: number, w: number, h: number) {
  const t = w * 0.07;
  const fr = 0.72;
  const lx = cx - w / 2 + (w / 2 - t) * fr;
  const rx = cx + w / 2 - (w / 2 - t) * fr;
  const sy = by - h * fr;
  const z = [[lx, sy], [cx - w * 0.13, sy + h * 0.1], [cx - w * 0.06, sy + 2], [cx, sy + h * 0.12], [cx + w * 0.06, sy + 3], [cx + w * 0.13, sy + h * 0.09], [rx, sy]];
  const back = z.slice(0, 6).reverse().map((p) => `L${p[0]} ${p[1]}`).join(" ");
  return (
    `<path ${fill("blue")} d="M${cx - w / 2} ${by} L${cx - t} ${by - h} L${cx + t} ${by - h} L${cx + w / 2} ${by} Z"/>` +
    `<path ${fill("snow")} d="M${cx - t} ${by - h} L${cx + t} ${by - h} L${z[6][0]} ${z[6][1]} ${back} Z"/>`
  );
}

const blossom = (x: number, y: number, r: number, c: string) =>
  `<g transform="translate(${x} ${y})" ${fill(c)}>${[0, 72, 144, 216, 288].map((a) => `<ellipse rx="${r * 0.52}" ry="${r * 0.8}" cy="${-r * 0.6}" transform="rotate(${a})"/>`).join("")}<circle r="${r * 0.26}" ${fill("yellow")}/></g>`;

function branch(x: number, y: number, s: number, flip = 1) {
  const pts = [[40, -40, 11], [78, -62, 9], [112, -92, 12], [150, -104, 8], [70, -22, 8], [120, -50, 10], [178, -130, 9]];
  return (
    `<g transform="translate(${x} ${y}) scale(${s * flip} ${s})">` +
    `<path d="M0 0 Q60 -20 110 -70 T190 -140" fill="none" stroke="${stroke("wood")}" stroke-width="7" stroke-linecap="round"/>` +
    `<path d="M60 -22 Q90 -30 120 -52 M110 -68 Q130 -88 150 -102" fill="none" stroke="${stroke("wood")}" stroke-width="4" stroke-linecap="round"/>` +
    pts.map((p, i) => blossom(p[0], p[1], p[2], i % 2 ? "pink" : "rose")).join("") +
    `</g>`
  );
}

// Runner from round-capped strokes; legs end bare, no footwear.
const runner = (x: number, y: number, s: number) =>
  `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${stroke("ink")}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="26" cy="6" r="5" ${fill("ink")}/><path d="M23 14 L17 28 M22 17 L29 23 L34 18 M21 18 L14 21 L10 16 M17 28 L26 34 L25 45 M17 28 L10 37 L2 34"/></g>`;

const torii = (x: number) =>
  `<g transform="translate(${x} 0)" ${fill("rose")}><rect x="758" y="262" width="16" height="108"/><rect x="826" y="262" width="16" height="108"/><rect x="750" y="288" width="100" height="11"/><path d="M730 252 Q800 240 870 252 L864 268 L736 268 Z"/></g>`;

function petals(n: number, seed: number, w: number, h: number) {
  const R = rng(seed);
  return Array.from({ length: n }, () =>
    `<ellipse class="petal" cx="${num(R() * w)}" cy="${num(R() * h * 0.5)}" rx="4" ry="2.6" style="fill:var(--art-pink);--dx:${num(20 + R() * 50)}px;--dy:${num(h * 0.5 + R() * 60)}px;animation-delay:-${(R() * 8).toFixed(1)}s;animation-duration:${(7 + R() * 5).toFixed(1)}s"/>`,
  ).join("");
}

// Scenes below share a 1200x460 sheet; the viewBox shows its lower part, so orbs and peaks stay under y=130.
const BUILD: Record<Exclude<SceneKind, "landing" | "run-detail">, () => string> = {
  home: () =>
    lay(orb(300, 200, 56)) + clouds([[430, 150, 1.2], [20, 170, 1.4]]) +
    lay(fuji(740, 390, 700, 260)) +
    cut("lav", ridge(21, 320, 70, 14)) + cut("mauve", ridge(22, 342, 48, 18)) + cut("teal", ridge(23, 360, 32, 22)) +
    cut("green", "M0 460 L0 382 Q300 350 600 378 T1200 366 L1200 460 Z") +
    lay(bush(140, 386, 1.3) + bush(1000, 378, 1.5) + runner(560, 326, 1.2)),
  runs: () =>
    lay(orb(330, 200, 52)) + clouds([[560, 150, 1.3], [800, 190, 1.1]]) +
    cut("lav", ridge(31, 290, 100, 12)) + cut("mauve", ridge(32, 318, 70, 16)) +
    cut("green", "M0 460 L0 340 Q600 300 1200 336 L1200 460 Z") +
    `<path filter="url(#pp-cut)" style="fill:var(--art-road)" d="M575 318 L625 318 L930 460 L270 460 Z"/>` +
    `<path d="M600 322 L600 460" fill="none" stroke-dasharray="14 12" stroke-width="5" style="stroke:var(--art-yellow)"/>` +
    lay(bush(180, 366, 1.2) + bush(900, 356, 1.4) + runner(572, 296, 0.75)),
  plan: () =>
    lay(orb(260, 200, 52)) + clouds([[560, 160, 1.3]]) +
    cut("lav", ridge(41, 300, 80, 12)) + cut("mauve", ridge(42, 328, 55, 16)) +
    cut("green", "M0 460 L0 366 Q400 336 800 366 T1200 356 L1200 460 Z") +
    lay(torii(-90) + bush(120, 376, 1.4) + bush(1010, 366, 1.3) + runner(420, 320, 1.1)),
  lt: () =>
    lay(orb(520, 200, 50)) + clouds([[100, 160, 1.7], [700, 150, 1.3]]) +
    cut("lav", ridge(51, 290, 90, 12)) + cut("mauve", ridge(52, 316, 60, 16)) +
    `<rect y="330" width="1200" height="130" filter="url(#pp-cut)" ${fill("teal")}/>` +
    lay([[120, 350], [420, 372], [760, 346], [980, 380]].map(([x, y]) => `<rect x="${x}" y="${y}" width="120" height="7" rx="3.5" ${fill("cloud")}/>`).join("")) +
    lay(`<ellipse cx="520" cy="372" rx="60" ry="9" ${fill("orb2")}/>`),
  settings: () =>
    lay(orb(300, 200, 50)) + clouds([[700, 150, 1.6]]) +
    cut("lav", ridge(61, 300, 80, 12)) + cut("mauve", ridge(62, 328, 55, 16)) +
    cut("green", "M0 460 L0 364 Q300 338 600 362 T1200 352 L1200 460 Z") +
    `<g fill="none" stroke-linecap="round" style="stroke:var(--art-wood)" stroke-width="9"><path d="M1210 170 Q1040 190 900 250"/><path d="M1040 186 Q1000 150 960 150"/><path d="M-10 160 Q120 180 220 240"/></g>` +
    lay([[1120, 170, 26, "pink"], [1000, 190, 22, "rose"], [940, 150, 20, "pink"], [900, 248, 24, "pink"], [40, 166, 24, "pink"], [150, 186, 22, "rose"], [220, 238, 26, "pink"]].map(([x, y, r, c]) => blossom(x as number, y as number, r as number, c as string)).join("")),
};

// Rolling hills whose front ridge is the run's elevation; with no profile the ridge is seeded.
function runDetail(elevation?: readonly number[]) {
  const R = rng(11);
  const front = elevation && elevation.length > 1
    ? profileRidge(elevation, 372, 70)
    : hill(14, 380, 40);
  const trail = `M-20 440 C 180 ${num(400 - R() * 30)} 360 ${num(436 - R() * 14)} 560 ${num(408 - R() * 20)} S 900 ${num(386 - R() * 20)} 1220 ${num(414 - R() * 20)}`;
  return (
    lay(orb(620, 200, 48)) + clouds([[350, 160, 1.2]]) +
    cut("lav", hill(11, 310, 70)) + cut("mauve", hill(12, 334, 50)) + cut("teal", hill(13, 352, 34)) +
    cut("green", front) +
    `<path d="${trail}" fill="none" stroke-linecap="round" stroke-width="12" style="stroke:var(--art-wood)"/>` +
    `<path d="${trail}" fill="none" stroke-linecap="round" stroke-width="3" stroke-dasharray="2 14" style="stroke:var(--art-snow)"/>`
  );
}

const FILTERS =
  `<filter id="pp-cut" x="-5%" y="-10%" width="110%" height="125%"><feDropShadow dx="0" dy="-1.5" stdDeviation="0" style="flood-color:var(--art-glint)" flood-opacity=".35"/><feDropShadow dx="0" dy="5" stdDeviation="0" style="flood-color:var(--art-shadow)" flood-opacity=".28"/></filter>` +
  // Paper grain: fractal noise stretched over the sheet.
  `<filter id="pp-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .5 0"/></filter>`;

function stars(seed: number) {
  const R = rng(seed + 5);
  return Array.from({ length: 22 }, () => `<circle cx="${num(R() * 1200)}" cy="${num(110 + R() * 150)}" r="${(1.5 + R() * 2).toFixed(1)}" ${fill("star")}/>`).join("");
}

// The large landing/sign-in scene: Fuji with sakura branches and drifting petals.
const LANDING =
  lay(orb(300, 150, 72)) + clouds([[80, 70, 1.8], [520, 40, 1.5], [980, 90, 1.9]]) +
  lay(fuji(780, 400, 700, 330)) +
  cut("lav", ridge(21, 385, 85, 14)) + cut("mauve", ridge(22, 410, 55, 18)) + cut("teal", ridge(23, 434, 38, 22)) +
  cut("green", "M0 460 L0 420 Q300 380 600 418 T1200 400 L1200 460 Z") +
  lay(bush(120, 440, 1.6) + bush(980, 430, 1.8) + bush(1110, 446, 1.2) + runner(560, 372, 1.35)) +
  lay(branch(1200, 120, 1.9, -1) + branch(0, 90, 1.5)) +
  petals(16, 5, 1200, 460);

function sheet(body: string, viewBox: string, seed: number) {
  return `<defs>${FILTERS}</defs><rect y="0" width="1200" height="460" ${fill("sky")}/>${stars(seed)}${body}<rect width="1200" height="460" filter="url(#pp-grain)" opacity=".3"/>`;
}

const VIEW = "0 110 1200 350";
const cache = new Map<SceneKind, string>();
function markup(kind: SceneKind, elevation?: readonly number[]) {
  if (kind === "run-detail") return sheet(runDetail(elevation), VIEW, 7);
  const hit = cache.get(kind);
  if (hit) return hit;
  const made = kind === "landing" ? sheet(LANDING, "0 60 1200 400", 3) : sheet(BUILD[kind](), VIEW, kind.length);
  cache.set(kind, made);
  return made;
}

/**
 * Decorative paper-cut scene. It reserves its height in CSS (see .scene in paper.css), so it never moves the page.
 * `elevation` shapes the front ridge of the run-detail scene and is ignored elsewhere.
 */
export function Scene({ kind, elevation }: { kind: SceneKind; elevation?: readonly number[] }) {
  const html = useMemo(() => markup(kind, elevation), [kind, elevation]);
  return (
    <div className="scene" data-scene={kind} aria-hidden="true">
      <svg
        viewBox={kind === "landing" ? "0 60 1200 400" : VIEW}
        preserveAspectRatio="xMidYMax slice"
        focusable="false"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

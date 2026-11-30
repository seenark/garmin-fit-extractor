/* Diorama hero: hand-drawn SVG paper-cut layers, no raster art. Colours are --art-* tokens so both themes work.
   The markup is built once from fixed seeds (no user input), so injecting it as HTML is safe. */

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

function ridge(seed: number, y0: number, amp: number, n: number, h: number, w = 1200) {
  const R = rng(seed);
  let d = `M0 ${h}`;
  for (let i = 0; i <= n; i++) {
    const peak = i % 2 === 0;
    d += ` L${((w / n) * i).toFixed(0)} ${(peak ? y0 - amp * (0.45 + 0.55 * R()) : y0 - amp * 0.12 * R()).toFixed(0)}`;
  }
  return `${d} L${w} ${h} Z`;
}

const cloud = (x: number, y: number, s: number) =>
  `<path transform="translate(${x} ${y}) scale(${s})" ${fill("cloud")} d="M0 30 a18 18 0 0 1 14 -29 a24 24 0 0 1 44 -6 a20 20 0 0 1 30 12 a16 16 0 0 1 8 23 z"/>`;

const sun = (x: number, y: number, r: number, c: string) => `<circle cx="${x}" cy="${y}" r="${r}" ${fill(c)}/>`;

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

function petals(n: number, seed: number, w: number, h: number) {
  const R = rng(seed);
  return Array.from({ length: n }, () =>
    `<ellipse class="petal" cx="${(R() * w).toFixed(0)}" cy="${(R() * h * 0.5).toFixed(0)}" rx="4" ry="2.6" style="fill:var(--art-pink);--dx:${(20 + R() * 50).toFixed(0)}px;--dy:${(h * 0.5 + R() * 60).toFixed(0)}px;animation-delay:-${(R() * 8).toFixed(1)}s;animation-duration:${(7 + R() * 5).toFixed(1)}s"/>`,
  ).join("");
}

const layer = (filter: string, body: string) => `<g filter="url(#${filter})">${body}</g>`;
const cut = (filter: string, color: string, d: string) => `<path filter="url(#${filter})" ${fill(color)} d="${d}"/>`;

const SCENE =
  layer("paper-deep", sun(300, 150, 72, "peach") + sun(300, 150, 44, "rose")) +
  layer("paper-mid", cloud(80, 70, 1.8) + cloud(520, 40, 1.5) + cloud(980, 90, 1.9)) +
  layer("paper-deep", fuji(780, 400, 700, 330)) +
  cut("paper-deep", "lav", ridge(21, 385, 85, 14, 460)) +
  cut("paper-deep", "mauve", ridge(22, 410, 55, 18, 460)) +
  cut("paper-deep", "teal", ridge(23, 434, 38, 22, 460)) +
  cut("paper-deep", "green", "M0 460 L0 420 Q300 380 600 418 T1200 400 L1200 460 Z") +
  layer("paper-deep", bush(120, 440, 1.6) + bush(980, 430, 1.8) + bush(1110, 446, 1.2) + runner(560, 372, 1.35)) +
  layer("paper-mid", branch(1200, 120, 1.9, -1) + branch(0, 90, 1.5)) +
  petals(16, 5, 1200, 460);

const FILTERS =
  `<filter id="paper-mid" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="2.2" style="flood-color:var(--art-shadow)" flood-opacity=".34"/></filter>` +
  `<filter id="paper-deep" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="-2" stdDeviation="1" style="flood-color:var(--art-glint)" flood-opacity=".25"/><feDropShadow dx="0" dy="9" stdDeviation="6" style="flood-color:var(--art-shadow)" flood-opacity=".5"/></filter>` +
  // Paper grain: fractal noise stretched over the sheet, applied to the sky rect below.
  `<filter id="paper-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .55 0"/></filter>`;

const MARKUP =
  `<defs>${FILTERS}</defs><rect y="60" width="1200" height="400" ${fill("sky")}/>` +
  SCENE +
  `<rect y="60" width="1200" height="400" filter="url(#paper-grain)" opacity=".35"/>`;

export function HeroScene() {
  return (
    <div className="scene-band" aria-hidden="true">
      <svg
        viewBox="0 60 1200 400"
        preserveAspectRatio="xMidYMax slice"
        focusable="false"
        dangerouslySetInnerHTML={{ __html: MARKUP }}
      />
    </div>
  );
}

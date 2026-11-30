/* Hand-drawn SVG paper-cut art. No raster images. Colours come from CSS vars (--d-*, --sky) so both themes work. */
const A = (() => {
  const f = (c) => `style="fill:${c}"`;
  const ridge = (seed, y0, amp, n, h, w = 1200) => {
    const R = rng(seed);
    let d = `M0 ${h}`;
    for (let i = 0; i <= n; i++) {
      const x = (w / n) * i, peak = i % 2 === 0;
      d += ` L${x.toFixed(0)} ${(peak ? y0 - amp * (0.45 + 0.55 * R()) : y0 - amp * 0.12 * R()).toFixed(0)}`;
    }
    return d + ` L${w} ${h} Z`;
  };
  const cloud = (x, y, s, c) => `<path transform="translate(${x} ${y}) scale(${s})" ${f(c)} d="M0 30 a18 18 0 0 1 14 -29 a24 24 0 0 1 44 -6 a20 20 0 0 1 30 12 a16 16 0 0 1 8 23 z"/>`;
  const sun = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" ${f(c)}/>`;
  const bush = (x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})" ${f(c)}><circle cx="0" cy="-10" r="14"/><circle cx="18" cy="-16" r="18"/><circle cx="38" cy="-9" r="13"/><rect x="-14" y="-8" width="66" height="8"/></g>`;
  // Fuji: straight-cut slopes, zig-zag snow line
  const fuji = (cx, by, w, h, body, snow) => {
    const t = w * 0.07, fr = 0.72;
    const lx = cx - w / 2 + (w / 2 - t) * fr, rx = cx + w / 2 - (w / 2 - t) * fr, sy = by - h * fr;
    const z = [[lx, sy], [cx - w * 0.13, sy + h * 0.1], [cx - w * 0.06, sy + 2], [cx, sy + h * 0.12], [cx + w * 0.06, sy + 3], [cx + w * 0.13, sy + h * 0.09], [rx, sy]];
    return `<path ${f(body)} d="M${cx - w / 2} ${by} L${cx - t} ${by - h} L${cx + t} ${by - h} L${cx + w / 2} ${by} Z"/>` +
      `<path ${f(snow)} d="M${cx - t} ${by - h} L${cx + t} ${by - h} L${z[6][0]} ${z[6][1]} ${z.slice(0, 6).reverse().map((p) => `L${p[0]} ${p[1]}`).join(' ')} Z"/>`;
  };
  const blossom = (x, y, r, c, ctr = 'var(--d-yellow)') =>
    `<g transform="translate(${x} ${y})" ${f(c)}>${[0, 72, 144, 216, 288].map((a) => `<ellipse rx="${r * 0.52}" ry="${r * 0.8}" cy="${-r * 0.6}" transform="rotate(${a})"/>`).join('')}<circle r="${r * 0.26}" style="fill:${ctr}"/></g>`;
  const branch = (x, y, s, flip = 1) => {
    const pts = [[40, -40, 11], [78, -62, 9], [112, -92, 12], [150, -104, 8], [70, -22, 8], [120, -50, 10], [178, -130, 9]];
    return `<g transform="translate(${x} ${y}) scale(${s * flip} ${s})">` +
      `<path d="M0 0 Q60 -20 110 -70 T190 -140" fill="none" stroke="var(--d-wood)" stroke-width="7" stroke-linecap="round"/>` +
      `<path d="M60 -22 Q90 -30 120 -52 M110 -68 Q130 -88 150 -102" fill="none" stroke="var(--d-wood)" stroke-width="4" stroke-linecap="round"/>` +
      pts.map((p, i) => blossom(p[0], p[1], p[2], i % 2 ? 'var(--d-pink)' : 'var(--d-rose)')).join('') + `</g>`;
  };
  // Runner silhouette from round-capped strokes; legs end bare, no footwear.
  const runner = (x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${c}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">` +
    `<circle cx="26" cy="6" r="5" style="fill:${c}"/><path d="M23 14 L17 28 M22 17 L29 23 L34 18 M21 18 L14 21 L10 16 M17 28 L26 34 L25 45 M17 28 L10 37 L2 34"/></g>`;
  const petals = (n, seed, w, h) => { const R = rng(seed); return Array.from({ length: n }, () => `<ellipse class="pet" cx="${(R() * w).toFixed(0)}" cy="${(R() * h * 0.5).toFixed(0)}" rx="4" ry="2.6" style="fill:var(--d-pink);--dx:${(20 + R() * 50).toFixed(0)}px;--dy:${(h * 0.5 + R() * 60).toFixed(0)}px;animation-delay:-${(R() * 8).toFixed(1)}s;animation-duration:${(7 + R() * 5).toFixed(1)}s"/>`).join(''); };

  // Kirigami: thin header strip, shallow shadows
  const strip = () => `<svg viewBox="0 0 1200 150" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<g filter="url(#sh-thin)">${cloud(60, 18, 1.1, 'var(--d-cloud)')}${cloud(430, 8, 0.9, 'var(--d-cloud)')}${cloud(760, 22, 1.2, 'var(--d-cloud)')}${cloud(1040, 10, 1, 'var(--d-cloud)')}</g>
<g filter="url(#sh-thin)">${sun(880, 62, 24, 'var(--d-red)')}</g>
<path filter="url(#sh-thin)" ${f('var(--d-lav)')} d="${ridge(4, 118, 46, 16, 150)}"/>
<g filter="url(#sh-thin)">${fuji(960, 130, 330, 100, 'var(--d-blue)', 'var(--d-snow)')}</g>
<path filter="url(#sh-thin)" ${f('var(--d-teal)')} d="${ridge(9, 136, 24, 22, 150)}"/>
<g filter="url(#sh-thin)">${bush(150, 150, 1, 'var(--d-green)')}${bush(610, 150, 1.2, 'var(--d-green)')}${bush(1090, 150, 0.9, 'var(--d-green)')}${branch(0, 40, 0.5)}${runner(330, 92, 0.85, 'var(--d-crust)')}</g></svg>`;

  // Diorama: tall hero, thick stacked layers, deep shadows
  const hero = () => `<svg viewBox="0 0 1200 460" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<g filter="url(#sh-deep)">${sun(300, 150, 72, 'var(--d-peach)')}${sun(300, 150, 44, 'var(--d-red)')}</g>
<g filter="url(#sh-mid)">${cloud(80, 70, 1.8, 'var(--d-cloud)')}${cloud(520, 40, 1.5, 'var(--d-cloud)')}${cloud(980, 90, 1.9, 'var(--d-cloud)')}</g>
<g filter="url(#sh-deep)">${fuji(780, 400, 700, 330, 'var(--d-blue)', 'var(--d-snow)')}</g>
<path filter="url(#sh-deep)" ${f('var(--d-lav)')} d="${ridge(21, 385, 85, 14, 460)}"/>
<path filter="url(#sh-deep)" ${f('var(--d-mauve)')} d="${ridge(22, 410, 55, 18, 460)}"/>
<path filter="url(#sh-deep)" ${f('var(--d-teal)')} d="${ridge(23, 434, 38, 22, 460)}"/>
<path filter="url(#sh-deep)" ${f('var(--d-green)')} d="M0 460 L0 420 Q300 380 600 418 T1200 400 L1200 460 Z"/>
<g filter="url(#sh-deep)">${bush(120, 440, 1.6, 'var(--d-green-d)')}${bush(980, 430, 1.8, 'var(--d-green-d)')}${bush(1110, 446, 1.2, 'var(--d-green-d)')}${runner(560, 372, 1.35, 'var(--d-crust)')}</g>
<g filter="url(#sh-mid)">${branch(1200, 120, 1.9, -1)}${branch(0, 90, 1.5)}</g>${petals(16, 5, 1200, 460)}</svg>`;

  // Washi: ink-wash panel with a big sun disc, one branch, torn edges applied in CSS
  const wash = () => `<svg viewBox="0 0 600 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<g filter="url(#sh-thin)">${sun(420, 110, 54, 'var(--d-red)')}</g>
<path ${f('var(--d-lav)')} d="${ridge(31, 190, 70, 10, 300, 600)}" opacity=".85"/>
<g>${fuji(250, 230, 360, 130, 'var(--d-blue)', 'var(--d-snow)')}</g>
<path ${f('var(--d-teal)')} d="${ridge(33, 260, 30, 14, 300, 600)}"/>
<g>${cloud(40, 40, 1.1, 'var(--d-cloud)')}${cloud(300, 24, 0.9, 'var(--d-cloud)')}${bush(480, 296, 1.1, 'var(--d-green)')}${runner(110, 212, 0.7, 'var(--d-crust)')}${branch(600, 20, 0.9, -1)}</g></svg>`;

  const icons = {
    run: '<svg viewBox="0 0 40 48" width="16" height="16" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="26" cy="6" r="4" fill="currentColor"/><path d="M23 14 L17 28 M22 17 L29 23 L34 18 M21 18 L14 21 L10 16 M17 28 L26 34 L25 45 M17 28 L10 37 L2 34"/></svg>',
    strength: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M3 9v6M7 6v12M17 6v12M21 9v6M7 12h10"/></svg>',
    rest: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>',
  };

  // Favicon candidates, 32 grid. Must read at 16px: few shapes, thick strokes.
  const FAV = {
    dark: { bg: '#89b4fa', fg: '#11111b', sun: '#f38ba8', snow: '#f5e0dc', mt: '#1e1e2e', hanko: '#f38ba8', hankoInk: '#11111b' },
    light: { bg: '#1e66f5', fg: '#ffffff', sun: '#d20f39', snow: '#ffffff', mt: '#1e3a8a', hanko: '#d20f39', hankoInk: '#ffffff' },
  };
  const favicon = (kind, theme, size) => {
    const c = FAV[theme];
    const body = {
      runner: `<rect width="32" height="32" rx="7" fill="${c.bg}"/><g transform="translate(5 3) scale(.56)" fill="none" stroke="${c.fg}" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="26" cy="6" r="5.5" fill="${c.fg}"/><path d="M23 14 L17 28 M22 17 L29 23 L34 18 M21 18 L14 21 L10 16 M17 28 L26 34 L25 45 M17 28 L10 37 L2 34"/></g>`,
      fuji: `<rect width="32" height="32" rx="7" fill="${c.bg}"/><circle cx="22" cy="10" r="5.5" fill="${c.sun}"/><path d="M2 28 L13 10 L16 10 L27 28 Z" fill="${c.mt}"/><path d="M13 10 L16 10 L18.5 14.5 L16 13.5 L14.5 15 L13.5 13.5 L10.5 15 Z" fill="${c.snow}"/><path d="M0 26h32v6H0z" fill="${c.mt}"/>`,
      hanko: `<rect x="1" y="1" width="30" height="30" rx="5" fill="${c.hanko}"/><rect x="4" y="4" width="24" height="24" rx="3" fill="none" stroke="${c.hankoInk}" stroke-width="1.6" opacity=".7"/><text x="16" y="22.5" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="900" font-size="15" letter-spacing="-.5" fill="${c.hankoInk}">RG</text>`,
    }[kind];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}">${body}</svg>`;
  };
  return { strip, hero, wash, icons, favicon, branch, blossom, runner, cloud, bush, fuji, sun, ridge };
})();

/* Shared engine for the prototypes: sample data, paper-cut scenes, views, hash router, bottom sheets, theme.
   Variants only differ by the config passed to Paper.start(). All data is invented. */
const Paper = (() => {
  /* ---------- icons ---------- */
  const IC = {
    home: '<path d="M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10"/>',
    runs: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18h6.3a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H15.8"/>',
    plan: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4"/>',
    lt: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5 15.5 10M9.5 2.5h5"/>',
    settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chev: '<path d="m9 5 7 7-7 7"/>',
    back: '<path d="m15 5-7 7 7 7"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/>',
  };
  const icon = (n, s = 24) =>
    `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;
  const chev = `<span class="chev">${icon("chev", 18)}</span>`;

  /* ---------- sample data (invented) ---------- */
  const rng = (seed) => {
    let a = (seed * 2654435761) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const WD = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
  const MO = ["", "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const dateTh = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return `${WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MO[m]}`;
  };
  const pace = (s) => {
    const r = Math.round(s);
    return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
  };
  const dur = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    const p = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
  };
  const mkLaps = (r) => {
    const R = rng(r.i + 3), n = Math.ceil(r.km);
    return Array.from({ length: n }, (_, k) => {
      const d = Math.min(1, r.km - k);
      const wob = /Interval/.test(r.title) ? (k % 2 ? -28 : 22) : (R() - 0.5) * 18 + (k / n) * 8;
      return {
        label: d < 1 ? `${d.toFixed(1)} กม.` : `กม. ${k + 1}`,
        pace: Math.round(r.pace + wob),
        hr: Math.round(r.hr - 9 + (18 * k) / n + (R() - 0.5) * 4),
      };
    });
  };
  const RUNS = [
    ["Tempo 8 กม.", "2026-12-02", 12.0, 305, 158, 34, 172],
    ["Easy run", "2026-11-30", 8.0, 358, 141, 22, 166],
    ["Long run", "2026-11-28", 21.1, 342, 152, 86, 168],
    ["Interval 6×800", "2026-11-26", 9.4, 312, 163, 14, 174],
    ["Recovery", "2026-11-24", 5.0, 384, 134, 8, 162],
    ["Hill repeat", "2026-11-22", 8.8, 348, 155, 148, 170],
    ["Easy run", "2026-11-20", 7.5, 355, 143, 18, 166],
    ["Long run", "2026-11-15", 18.0, 350, 149, 64, 167],
  ].map(([title, date, km, p, hr, elev, cad], i) => {
    const r = { i, title, date, km, pace: p, hr, elev, cad, time: Math.round(km * p) };
    return { ...r, laps: mkLaps(r) };
  });
  const PLAN = [
    { d: "จ.", date: "30 พ.ย.", t: "Easy run", km: 8, s: "เพซ 5:55–6:15 /กม.", done: true },
    { d: "อ.", date: "1 ธ.ค.", t: "พัก", km: 0, s: "" },
    { d: "พ.", date: "2 ธ.ค.", t: "Tempo 8 กม.", km: 12, s: "เพซ 5:05 /กม.", done: true },
    { d: "พฤ.", date: "3 ธ.ค.", t: "Easy run", km: 6, s: "วันนี้ · เพซ 5:55–6:15 /กม." },
    { d: "ศ.", date: "4 ธ.ค.", t: "พัก", km: 0, s: "" },
    { d: "ส.", date: "5 ธ.ค.", t: "Long run", km: 20, s: "เพซ 5:40–5:55 /กม." },
    { d: "อา.", date: "6 ธ.ค.", t: "พัก", km: 0, s: "" },
  ];
  const PLAN_KM = PLAN.reduce((a, p) => a + p.km, 0);
  const WEEK_KM = RUNS.filter((r) => r.date >= "2026-11-30").reduce((a, r) => a + r.km, 0);
  const NEXT = [
    ...PLAN.filter((p) => !p.done && p.km),
    { d: "จ.", date: "7 ธ.ค.", t: "Interval 5×1000 ม.", km: 10, s: "เพซ 4:50 /กม." },
  ];
  const LT = { pace: 292, hr: 168, date: "8 พ.ย. 2026", hist: [["4 ต.ค.", 297, 166], ["30 ส.ค.", 301, 165]] };
  const TABS = {
    home: ["Home", "home"], runs: ["Runs", "runs"], plan: ["แผนซ้อม", "plan"], lt: ["LT", "lt"], settings: ["ตั้งค่า", "settings"],
  };

  /* ---------- paper-cut scenes ---------- */
  const f = (n) => `style="fill:var(--art-${n})"`;
  const ridge = (seed, y0, amp, n, h = 460, w = 1200) => {
    const R = rng(seed);
    let d = `M0 ${h}`;
    for (let i = 0; i <= n; i++) {
      const peak = i % 2 === 0;
      d += ` L${((w / n) * i).toFixed(0)} ${(peak ? y0 - amp * (0.45 + 0.55 * R()) : y0 - amp * 0.12 * R()).toFixed(0)}`;
    }
    return `${d} L${w} ${h} Z`;
  };
  // Smooth rolling hill through random points; used where a hand-cut zig-zag would read as rock.
  const hill = (seed, y0, amp) => {
    const R = rng(seed), p = Array.from({ length: 9 }, (_, i) => [i * 150, y0 - amp * R()]);
    let d = `M0 460 L${p[0][0]} ${p[0][1].toFixed(0)}`;
    for (let i = 1; i < p.length; i++) {
      const [x, y] = p[i], [px, py] = p[i - 1];
      d += ` Q${px} ${py.toFixed(0)} ${((px + x) / 2).toFixed(0)} ${((py + y) / 2).toFixed(0)}`;
    }
    return `${d} L1200 ${p[8][1].toFixed(0)} L1200 460 Z`;
  };
  const cut = (c, d) => `<path filter="url(#pp-cut)" ${f(c)} d="${d}"/>`;
  const lay = (b) => `<g filter="url(#pp-cut)">${b}</g>`;
  const orb = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" ${f("orb")}/><circle cx="${x}" cy="${y}" r="${r * 0.6}" ${f("orb2")}/>`;
  const cloud = (x, y, s) =>
    `<path transform="translate(${x} ${y}) scale(${s})" ${f("cloud")} d="M0 30 a18 18 0 0 1 14 -29 a24 24 0 0 1 44 -6 a20 20 0 0 1 30 12 a16 16 0 0 1 8 23 z"/>`;
  const clouds = (a) => lay(a.map((c) => cloud(...c)).join(""));
  const bush = (x, y, s) =>
    `<g transform="translate(${x} ${y}) scale(${s})" ${f("green-d")}><circle cx="0" cy="-10" r="14"/><circle cx="18" cy="-16" r="18"/><circle cx="38" cy="-9" r="13"/><rect x="-14" y="-8" width="66" height="8"/></g>`;
  const fuji = (cx, by, w, h) => {
    const t = w * 0.07, fr = 0.72;
    const lx = cx - w / 2 + (w / 2 - t) * fr, rx = cx + w / 2 - (w / 2 - t) * fr, sy = by - h * fr;
    const z = [[lx, sy], [cx - w * 0.13, sy + h * 0.1], [cx - w * 0.06, sy + 2], [cx, sy + h * 0.12], [cx + w * 0.06, sy + 3], [cx + w * 0.13, sy + h * 0.09], [rx, sy]];
    const back = z.slice(0, 6).reverse().map((p) => `L${p[0]} ${p[1]}`).join(" ");
    return (
      `<path ${f("blue")} d="M${cx - w / 2} ${by} L${cx - t} ${by - h} L${cx + t} ${by - h} L${cx + w / 2} ${by} Z"/>` +
      `<path ${f("snow")} d="M${cx - t} ${by - h} L${cx + t} ${by - h} L${z[6][0]} ${z[6][1]} ${back} Z"/>`
    );
  };
  const runner = (x, y, s) =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="var(--art-ink)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="26" cy="6" r="5" ${f("ink")}/><path d="M23 14 L17 28 M22 17 L29 23 L34 18 M21 18 L14 21 L10 16 M17 28 L26 34 L25 45 M17 28 L10 37 L2 34"/></g>`;
  const blossom = (x, y, r, c) =>
    `<g transform="translate(${x} ${y})" ${f(c)}>${[0, 72, 144, 216, 288].map((a) => `<ellipse rx="${r * 0.52}" ry="${r * 0.8}" cy="${-r * 0.6}" transform="rotate(${a})"/>`).join("")}<circle r="${r * 0.26}" ${f("yellow")}/></g>`;

  const FILTERS =
    `<defs><filter id="pp-cut" x="-5%" y="-10%" width="110%" height="125%"><feDropShadow dx="0" dy="-1.5" stdDeviation="0" style="flood-color:var(--art-glint)" flood-opacity=".35"/><feDropShadow dx="0" dy="5" stdDeviation="0" style="flood-color:var(--art-shadow)" flood-opacity=".28"/></filter>` +
    `<filter id="pp-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .5 0"/></filter></defs>`;

  const SCENES = {
    fuji: () =>
      lay(orb(300, 120, 70)) + clouds([[420, 70, 1.2], [20, 40, 1.4]]) +
      lay(fuji(700, 380, 700, 300)) +
      cut("lav", ridge(21, 310, 70, 14)) + cut("mauve", ridge(22, 332, 48, 18)) + cut("teal", ridge(23, 350, 32, 22)) +
      cut("green", "M0 460 L0 372 Q300 340 600 368 T1200 356 L1200 460 Z") +
      lay(bush(140, 376, 1.3) + bush(980, 368, 1.5) + runner(560, 316, 1.2)),
    road: () =>
      lay(orb(330, 120, 62)) + clouds([[560, 60, 1.3], [760, 100, 1.1]]) +
      cut("lav", ridge(31, 290, 100, 12)) + cut("mauve", ridge(32, 318, 70, 16)) +
      cut("green", "M0 460 L0 340 Q600 300 1200 336 L1200 460 Z") +
      `<path filter="url(#pp-cut)" style="fill:var(--art-road)" d="M575 318 L625 318 L930 460 L270 460 Z"/>` +
      `<path d="M600 322 L600 460" fill="none" stroke-dasharray="14 12" stroke-width="5" style="stroke:var(--art-yellow)"/>` +
      lay(bush(180, 366, 1.2) + bush(900, 356, 1.4) + runner(572, 296, 0.75)),
    hills: (seed, o = {}) => {
      const a = 40 + (o.elev || 40) / 2, R = rng(seed + 11);
      const sx = 560 + R() * 220;
      return (
        lay(orb(sx, 110, 52)) + clouds([[350 + R() * 20, 95, 1.2]]) +
        cut("lav", hill(seed, 300, a * 1.4)) + cut("mauve", hill(seed + 1, 330, a)) + cut("teal", hill(seed + 2, 352, a * 0.6)) +
        cut("green", hill(seed + 3, 380, a * 0.4)) +
        `<path d="M-20 440 C 180 ${380 - R() * 40} 360 ${430 - R() * 20} 560 ${392 - R() * 30} S 900 ${360 - R() * 30} 1220 ${400 - R() * 30}" fill="none" stroke-linecap="round" stroke-width="12" style="stroke:var(--art-wood)"/>` +
        `<path d="M-20 440 C 180 ${380 - R() * 40} 360 ${430 - R() * 20} 560 ${392 - R() * 30} S 900 ${360 - R() * 30} 1220 ${400 - R() * 30}" fill="none" stroke-linecap="round" stroke-width="3" stroke-dasharray="2 14" style="stroke:var(--art-snow)"/>`
      );
    },
    torii: () =>
      lay(orb(260, 120, 60)) + clouds([[560, 50, 1.3]]) +
      cut("lav", ridge(41, 300, 80, 12)) + cut("mauve", ridge(42, 328, 55, 16)) +
      cut("green", "M0 460 L0 366 Q400 336 800 366 T1200 356 L1200 460 Z") +
      lay(
        `<g transform="translate(-90 0)" ${f("rose")}><rect x="758" y="262" width="16" height="108"/><rect x="826" y="262" width="16" height="108"/><rect x="750" y="288" width="100" height="11"/><path d="M730 252 Q800 240 870 252 L864 268 L736 268 Z"/></g>` +
          bush(120, 376, 1.4) + bush(1010, 366, 1.3) + runner(420, 320, 1.1),
      ),
    lake: () =>
      lay(orb(520, 110, 56)) + clouds([[100, 50, 1.7], [700, 40, 1.3]]) +
      cut("lav", ridge(51, 290, 90, 12)) + cut("mauve", ridge(52, 316, 60, 16)) +
      `<rect y="330" width="1200" height="130" filter="url(#pp-cut)" ${f("teal")}/>` +
      lay([[120, 350], [420, 372], [760, 346], [980, 380]].map(([x, y]) => `<rect x="${x}" y="${y}" width="120" height="7" rx="3.5" ${f("cloud")}/>`).join("")) +
      lay(`<ellipse cx="520" cy="372" rx="60" ry="9" ${f("orb2")}/>`),
    blossom: () =>
      lay(orb(300, 130, 56)) + clouds([[700, 40, 1.6]]) +
      cut("lav", ridge(61, 300, 80, 12)) + cut("mauve", ridge(62, 328, 55, 16)) +
      cut("green", "M0 460 L0 364 Q300 338 600 362 T1200 352 L1200 460 Z") +
      `<g fill="none" stroke-linecap="round" style="stroke:var(--art-wood)" stroke-width="9"><path d="M1210 70 Q1040 110 900 190"/><path d="M1040 106 Q1000 70 960 70"/><path d="M-10 60 Q120 90 220 170"/></g>` +
      lay([[1120, 90, 26, "pink"], [1000, 110, 22, "rose"], [940, 70, 20, "pink"], [900, 188, 24, "pink"], [40, 76, 24, "pink"], [150, 96, 22, "rose"], [220, 168, 26, "pink"]].map((b) => blossom(...b)).join("")),
  };
  const scene = (kind, seed = 1, o) => {
    const R = rng(seed + 5);
    const stars = Array.from({ length: 18 }, () => `<circle cx="${(R() * 1200).toFixed(0)}" cy="${(R() * 230).toFixed(0)}" r="${(1.5 + R() * 2).toFixed(1)}" ${f("star")}/>`).join("");
    return (
      `<svg viewBox="0 0 1200 460" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">${FILTERS}` +
      `<rect width="1200" height="460" ${f("sky")}/>${stars}${SCENES[kind](seed, o)}` +
      `<rect width="1200" height="460" filter="url(#pp-grain)" opacity=".3"/>` +
      `<path filter="url(#pp-cut)" style="fill:var(--color-paper-2)" d="M0 460 L0 392 Q200 360 420 382 T820 376 T1200 372 L1200 460 Z"/></svg>`
    );
  };

  /* ---------- view builders ---------- */
  let cfg;
  const card = (inner, cls = "") => `<section class="card ${cls}">${inner}</section>`;
  const sec = (t) => `<h2 class="sec">${t}</h2>`;
  const go = (name, cls, inner) =>
    cfg.sheets.includes(name)
      ? `<button type="button" class="${cls}" data-sheet="${name}">${inner}</button>`
      : `<a class="${cls}" href="#/${name}">${inner}</a>`;
  const row = (o) => {
    const inner =
      (o.lead ? `<span class="lead">${o.lead}</span>` : "") +
      `<span class="row-main"><span class="row-t ${o.cls || ""}">${o.t}</span>${o.s ? `<span class="row-s">${o.s}</span>` : ""}</span>` +
      (o.v ? `<span class="row-v num ${o.vcls || ""}">${o.v}</span>` : "") + (o.href || o.go ? chev : "");
    return o.go ? go(o.go, "row", inner) : o.href ? `<a class="row" href="${o.href}">${inner}</a>` : `<div class="row">${inner}</div>`;
  };
  const kv = (t, v, vcls) => row({ t, v, vcls });
  const page = ({ kind, seed, o, title, sub, body, actions = "" }) =>
    `<div class="scene">${scene(kind, seed, o)}</div>` +
    `<div class="titlewrap"><div class="tt"><h1 class="title">${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div>${actions}</div>` +
    body + `<p class="foot">ข้อมูลตัวอย่างทั้งหมด · <a href="index.html">เลือกแบบอื่น</a></p>`;
  const filesBtn = `<button type="button" class="pill" data-sheet="files">${icon("plus", 18)}&nbsp;เพิ่มไฟล์</button>`;
  const bar = (pct, label) =>
    `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${label}"><i style="width:${pct}%"></i></div>`;
  const stats = (a) => `<dl class="stats">${a.map(([k, v, c]) => `<div><dt>${k}</dt><dd class="${c || ""}">${v}</dd></div>`).join("")}</dl>`;
  const SHADES = ["", "c-pink", "c-green", "c-peach"];

  const workouts = () =>
    card(NEXT.slice(0, 3).map((p) => row({ href: "#/plan", lead: p.d, t: p.t, s: `${p.date} · ${p.km} กม.` })).join(""), "c-green");

  const home = (style) => {
    const r = RUNS[0], pct = Math.round((WEEK_KM / PLAN_KM) * 100), left = PLAN_KM - WEEK_KM;
    const weekNote = `เหลือ ${left.toFixed(1)} กม. · อีก ${PLAN.filter((p) => !p.done && p.km).length} ซ้อมตามแผน`;
    let body;
    if (style === "big") {
      body =
        `<a class="card bigcard" href="#/runs/0"><div class="eyebrow"><span>วิ่งล่าสุด · ${dateTh(r.date)}</span>${chev}</div>` +
        `<div class="bigline"><span class="bignum">${r.km.toFixed(1)}</span><span class="unit">กม.</span></div><div class="bc-title">${r.title}</div>` +
        stats([["เวลา", dur(r.time)], ["เพซ /กม.", pace(r.pace), "pace"], ["ชีพจร", r.hr, "hr"]]) + `</a>` +
        card(
          `<div class="eyebrow"><span>สัปดาห์นี้ เทียบแผน</span></div><div class="bigline"><span class="bignum">${WEEK_KM.toFixed(1)}</span><span class="unit">/ ${PLAN_KM} กม.</span></div>` +
            bar(pct, "ระยะสัปดาห์นี้เทียบแผน") + `<p class="row-s" style="margin:8px 0 0">${weekNote}</p>`,
          "bigcard c-peach",
        ) +
        sec("ซ้อมถัดไป") + workouts() +
        go("lt", "card bigcard c-pink", `<div class="eyebrow"><span>LT ล่าสุด · ${LT.date}</span>${chev}</div><div class="bigline"><span class="bignum">${pace(LT.pace)}</span><span class="unit">/กม.</span></div>${stats([["ชีพจร LT", LT.hr, "hr"]])}`);
    } else {
      body =
        sec("วิ่งล่าสุด") +
        card(row({ href: "#/runs/0", t: r.title, s: dateTh(r.date), v: `${r.km.toFixed(1)} กม.` }) + kv("เพซเฉลี่ย", `${pace(r.pace)} /กม.`, "pace") + kv("ชีพจรเฉลี่ย", `${r.hr} bpm`, "hr")) +
        sec("สัปดาห์นี้ เทียบแผน") +
        card(kv("ระยะ", `${WEEK_KM.toFixed(1)} / ${PLAN_KM} กม.`) + `<div class="prow">${bar(pct, "ระยะสัปดาห์นี้เทียบแผน")}<p>${weekNote}</p></div>`, "c-peach") +
        sec("ซ้อมถัดไป") + workouts() +
        sec("LT") +
        card(row({ go: "lt", t: "LT เพซ", s: `ประเมิน ${LT.date}`, v: `${pace(LT.pace)} /กม.` }), "c-pink");
    }
    return page({ kind: "fuji", seed: 1, title: "Runner’s Garage", sub: "by น้ำเน่ารันคลับ", body });
  };

  const runsPage = (style) => {
    const body =
      style === "big"
        ? RUNS.map((r) =>
            `<a class="card runcard ${SHADES[r.i % 4]}" href="#/runs/${r.i}"><span class="rc-l"><span class="bignum sm">${r.km.toFixed(1)}</span><span class="unit">กม.</span></span>` +
            `<span class="rc-m"><b>${r.title}</b><span>${dateTh(r.date)}</span></span>` +
            `<span class="rc-r num"><span class="pace">${pace(r.pace)} /กม.</span><span class="hr">${r.hr} bpm</span></span>${chev}</a>`).join("")
        : card(RUNS.map((r) => row({ href: `#/runs/${r.i}`, t: r.title, s: `${dateTh(r.date)} · ${pace(r.pace)} /กม. · ${r.hr} bpm`, v: `${r.km.toFixed(1)} กม.` })).join(""));
    return page({ kind: "road", seed: 2, title: "Runs", sub: `${RUNS.length} กิจกรรม`, body, actions: filesBtn });
  };

  const chart = (r) => {
    const W = 340, H = 150, L = r.laps, n = L.length;
    const x = (i) => 12 + (i * (W - 24)) / Math.max(1, n - 1);
    const scale = (vals, flip) => {
      const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
      return vals.map((v, i) => [x(i), 14 + ((flip ? v - lo : hi - v) / span) * (H - 44)]);
    };
    const pp = scale(L.map((l) => l.pace), true), hp = scale(L.map((l) => l.hr), false);
    const pts = (a) => a.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
    const mid = Math.round(r.km / 2);
    return (
      `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="กราฟเพซและชีพจรรายกิโลเมตร ${r.title}">` +
      [14, 14 + (H - 44) / 2, H - 30].map((y) => `<line x1="0" x2="${W}" y1="${y}" y2="${y}" style="stroke:var(--color-rule)" stroke-width="1" opacity=".6"/>`).join("") +
      `<polygon points="${x(0)},${H - 30} ${pts(pp)} ${x(n - 1)},${H - 30}" style="fill:var(--art-blue)" opacity=".28"/>` +
      `<polyline points="${pts(pp)}" fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" style="stroke:var(--color-pace)"/>` +
      `<polyline points="${pts(hp)}" fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" style="stroke:var(--color-hr)"/>` +
      [["0", 12, "start"], [`${mid} กม.`, W / 2, "middle"], [`${r.km.toFixed(1)}`, W - 12, "end"]].map(([t, px, a]) => `<text x="${px}" y="${H - 8}" text-anchor="${a}" font-size="11" style="fill:var(--color-muted)">${t}</text>`).join("") +
      `</svg>`
    );
  };

  const detail = (r, style) => {
    const items = [
      ["ระยะทาง", r.km.toFixed(1), "กม."], ["เวลา", dur(r.time), ""], ["เพซเฉลี่ย", pace(r.pace), "/กม."],
      ["ชีพจรเฉลี่ย", r.hr, "bpm"], ["ความสูงสะสม", r.elev, "ม."], ["ก้าวต่อนาที", r.cad, "spm"],
    ];
    const summary =
      style === "big"
        ? `<div class="statgrid">${items.map(([k, v, u], i) => `<div class="card ${SHADES[i % 4]}"><div class="eyebrow">${k}</div><div class="bigline"><span class="bignum sm">${v}</span><span class="unit">${u}</span></div></div>`).join("")}</div>`
        : card(items.map(([k, v, u]) => kv(k, `${v} ${u}`)).join(""));
    const maxP = Math.max(...r.laps.map((l) => l.pace)), minP = Math.min(...r.laps.map((l) => l.pace));
    const laps =
      `<div class="lap lap-head"><span>รอบ</span><span>เพซ</span><span>/กม.</span><span>HR</span></div>` +
      r.laps.map((l) => `<div class="lap num"><span>${l.label}</span>${bar(Math.round(100 - ((l.pace - minP) / (maxP - minP || 1)) * 70), `เพซ ${pace(l.pace)}`)}<span class="pace">${pace(l.pace)}</span><span class="hr">${l.hr}</span></div>`).join("");
    const body =
      summary + sec("เพซและชีพจร") +
      card(`<div class="chartbox"><div class="legend"><span class="pace">เพซ ${pace(Math.min(...r.laps.map((l) => l.pace)))}–${pace(maxP)}</span><span class="hr">ชีพจร ${Math.min(...r.laps.map((l) => l.hr))}–${Math.max(...r.laps.map((l) => l.hr))}</span></div>${chart(r)}</div>`, "c-pink") +
      sec("รอบ") + card(laps, "c-green");
    return page({ kind: "hills", seed: r.i + 1, o: { elev: r.elev }, title: r.title, sub: dateTh(r.date), body });
  };

  const planPage = () =>
    page({
      kind: "torii", seed: 3, title: "แผนซ้อม", sub: `สัปดาห์นี้ ${PLAN_KM} กม.`,
      body:
        card(kv("ทำแล้ว", `${WEEK_KM.toFixed(1)} / ${PLAN_KM} กม.`) + `<div class="prow">${bar(Math.round((WEEK_KM / PLAN_KM) * 100), "ระยะสัปดาห์นี้เทียบแผน")}</div>`, "c-peach") +
        sec("30 พ.ย. – 6 ธ.ค.") +
        card(PLAN.map((p) => row({ lead: p.d, t: p.t, s: [p.km ? `${p.km} กม.` : "", p.s].filter(Boolean).join(" · ") || p.date, v: p.done ? "เสร็จ" : "", vcls: "pace" })).join("")),
    });

  const ltBody = () =>
    card(kv("LT เพซ", `${pace(LT.pace)} /กม.`, "pace") + kv("LT ชีพจร", `${LT.hr} bpm`, "hr") + kv("ประเมินเมื่อ", LT.date), "c-pink") +
    sec("ประวัติ") + card(LT.hist.map(([d, p, h]) => row({ t: d, v: `${pace(p)} /กม. · ${h}` })).join(""));
  const ltPage = () => page({ kind: "lake", seed: 4, title: "LT", sub: "ค่าประมาณ LT (ตัวอย่าง)", body: ltBody() });

  const pref = () => localStorage.getItem("pp-theme") || "auto";
  const seg = (v, t) => `<button type="button" data-theme-set="${v}" aria-pressed="${pref() === v}">${t}</button>`;
  const sw = (t, on) => `<button type="button" class="row" role="switch" aria-checked="${on}"><span class="row-main"><span class="row-t">${t}</span></span><span class="track"><i></i></span></button>`;
  const settingsBody = () =>
    sec("ธีม") + card(`<div class="seg" role="group" aria-label="ธีม">${seg("auto", "อัตโนมัติ")}${seg("latte", "Latte")}${seg("mocha", "Mocha")}</div>`) +
    sec("การแสดงผล") + card(sw("แสดงเพซเป็น /กม.", true) + sw("ซ่อนจุดเริ่มวิ่งในไฟล์ที่ส่งออก", true) + sw("ซิงก์เมื่อเปิดแอป", false), "c-green") +
    sec("บัญชี") + card(kv("Google", "runner@example.com") + `<button type="button" class="row"><span class="row-main"><span class="row-t danger">ออกจากระบบ</span></span></button>`);
  const settingsPage = () => page({ kind: "blossom", seed: 5, title: "ตั้งค่า", body: settingsBody() });

  const filesBody = () =>
    `<button type="button" class="btn">เลือกไฟล์ FIT หรือ ZIP</button><p class="help">เลือกได้ 1–10 ไฟล์ · ZIP ละไม่เกิน 20 MiB</p>` +
    sec("ผลล่าสุด (ตัวอย่าง)") +
    card(row({ t: "morning_run.fit", s: "พร้อมใช้", v: "12.0 กม." }) + row({ t: "export_nov.zip", s: "2 ไฟล์ · พร้อมใช้" }) + row({ t: "ride.fit", s: "ไม่รองรับ: ไม่ใช่กีฬาวิ่ง", cls: "danger" }));
  const SHEETS = {
    files: ["เพิ่มไฟล์", filesBody],
    settings: ["ตั้งค่า", settingsBody],
    lt: ["LT", ltBody],
  };

  /* ---------- theme ---------- */
  const root = document.documentElement;
  const effective = () => root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "mocha" : "latte");
  const applyTheme = (v) => {
    localStorage.setItem("pp-theme", v);
    if (v === "auto") delete root.dataset.theme;
    else root.dataset.theme = v;
    syncTheme();
  };
  const syncTheme = () => {
    document.querySelectorAll("[data-act=theme]").forEach((b) => (b.innerHTML = icon(effective() === "mocha" ? "sun" : "moon", 22)));
    document.querySelectorAll("[data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", String(pref() === b.dataset.themeSet)));
  };
  const init = () => {
    if (pref() !== "auto") root.dataset.theme = pref();
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncTheme);
    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-act=theme],[data-theme-set],[role=switch]");
      if (!t) return;
      if (t.matches("[role=switch]")) t.setAttribute("aria-checked", String(t.getAttribute("aria-checked") !== "true"));
      else applyTheme(t.dataset.themeSet || (effective() === "mocha" ? "latte" : "mocha"));
    });
    syncTheme();
  };

  /* ---------- sheets ---------- */
  const openSheet = (name, opener) => {
    const shell = document.querySelector(".app");
    if (shell.querySelector(".sheet")) return;
    const [title, body] = SHEETS[name];
    const bd = document.createElement("div");
    bd.className = "backdrop";
    const sh = document.createElement("section");
    sh.className = "sheet";
    sh.tabIndex = -1;
    sh.setAttribute("role", "dialog");
    sh.setAttribute("aria-modal", "true");
    sh.setAttribute("aria-label", title);
    sh.innerHTML = `<div class="sheet-head"><div class="grabber"></div><div class="sheet-bar"><h2>${title}</h2><button type="button" class="done" data-close>เสร็จ</button></div></div><div class="sheet-body">${body()}</div>`;
    shell.append(bd, sh);
    const behind = shell.querySelectorAll(".screen,.tabbar,.fab,.back,.navbar");
    behind.forEach((e) => (e.inert = true));
    sh.offsetHeight;
    bd.classList.add("in");
    sh.classList.add("in");
    sh.focus();
    syncTheme();

    let closing = false;
    const close = () => {
      if (closing) return;
      closing = true;
      document.removeEventListener("keydown", onKey);
      bd.classList.remove("in");
      sh.classList.remove("in", "drag");
      sh.style.transform = "";
      behind.forEach((e) => (e.inert = false));
      opener?.focus();
      setTimeout(() => (bd.remove(), sh.remove()), 380);
    };
    const onKey = (e) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    bd.addEventListener("click", close);
    sh.querySelector("[data-close]").addEventListener("click", close);

    // Drag the grabber/title bar down to dismiss. Buttons keep their own taps.
    const head = sh.querySelector(".sheet-head");
    let y0 = null, dy = 0, py = 0, pt = 0, v = 0;
    head.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      y0 = py = e.clientY;
      pt = e.timeStamp;
      dy = v = 0;
      head.setPointerCapture(e.pointerId);
      sh.classList.add("drag");
    });
    head.addEventListener("pointermove", (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      v = (e.clientY - py) / (e.timeStamp - pt || 1);
      py = e.clientY;
      pt = e.timeStamp;
      sh.style.transform = `translateY(${dy}px)`;
      bd.style.opacity = String(1 - dy / sh.offsetHeight);
    });
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      sh.classList.remove("drag");
      bd.style.opacity = "";
      if (dy > sh.offsetHeight * 0.3 || (v > 0.6 && dy > 20)) close();
      else sh.style.transform = "";
    };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
  };

  /* ---------- router + shell ---------- */
  const start = (c) => {
    cfg = c;
    init();
    const app = document.getElementById("app");
    const settingsFab = cfg.sheets.includes("settings") ? `<button type="button" class="ibtn" data-sheet="settings" aria-label="ตั้งค่า">${icon("settings", 22)}</button>` : "";
    app.innerHTML =
      `<div class="app" id="shell">` +
      (cfg.collapse ? `<div class="navbar" aria-hidden="true"><span class="nav-title"></span></div>` : "") +
      `<main class="screen" id="screen" tabindex="-1"></main>` +
      `<a class="back" hidden>${icon("back", 22)}<span></span></a>` +
      `<div class="fab">${settingsFab}<button type="button" class="ibtn" data-act="theme" aria-label="สลับธีม"></button></div>` +
      `<nav class="tabbar" aria-label="เมนูหลัก">${cfg.tabs.map((t) => `<a class="tab" data-tab="${t}" href="#/${t}">${icon(TABS[t][1])}<span>${TABS[t][0]}</span></a>`).join("")}</nav></div>`;
    const shell = document.getElementById("shell"), screen = document.getElementById("screen");
    const back = shell.querySelector(".back");

    app.addEventListener("click", (e) => {
      const s = e.target.closest("[data-sheet]");
      if (s) openSheet(s.dataset.sheet, s);
    });
    if (cfg.collapse) {
      let tick = false;
      screen.addEventListener("scroll", () => {
        if (tick) return;
        tick = true;
        requestAnimationFrame(() => {
          shell.classList.toggle("collapsed", screen.scrollTop > 120);
          tick = false;
        });
      });
    }

    const parse = () => {
      const [seg, arg] = location.hash.slice(2).split("/");
      return [cfg.tabs.includes(seg) ? seg : "home", arg];
    };
    const build = ([seg, arg]) => {
      if (seg === "runs") return RUNS[arg] ? detail(RUNS[arg], cfg.style.detail) : runsPage(cfg.style.runs);
      return { home: () => home(cfg.style.home), plan: planPage, lt: ltPage, settings: settingsPage }[seg]();
    };
    let prev = null;
    const render = () => {
      const r = parse();
      const html = build(r);
      const apply = () => {
        screen.innerHTML = html;
        screen.scrollTop = 0;
        shell.classList.remove("collapsed");
        shell.querySelectorAll(".tab").forEach((t) => (t.dataset.tab === r[0] ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")));
        const isDetail = r[0] === "runs" && RUNS[r[1]];
        back.hidden = !isDetail;
        back.href = "#/runs";
        back.lastChild.textContent = "Runs";
        const title = isDetail ? RUNS[r[1]].title : r[0] === "home" ? "Runner’s Garage" : TABS[r[0]][0];
        const nt = shell.querySelector(".nav-title");
        if (nt) nt.textContent = title;
        document.title = `${title} · ${cfg.name}`;
        syncTheme();
      };
      const depth = r[1] != null && RUNS[r[1]] ? 2 : 1;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (prev && document.startViewTransition && !reduce) {
        root.dataset.dir = depth > prev ? "fwd" : depth < prev ? "back" : "fade";
        document.startViewTransition(apply);
      } else apply();
      prev = depth;
    };
    addEventListener("hashchange", render);
    render();
  };

  return { start, init, scene, icon };
})();

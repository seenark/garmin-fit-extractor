/* Shared screen markup. Variants differ by shell (below), art and CSS, not by data. */
const S = { v: 0, s: 'list', t: 'latte', run: 'r2', filter: 'all', kind: 'all', sel: 'p1', fav: 'runner' };
const SC = {};
const runOf = (id) => RUNS.find((r) => r.id === id);
const seriesFor = (id) => (SC[id] ??= buildSeries(runOf(id)));
const GROUP = { 'Easy run': 'easy', 'Long run': 'long', 'Half marathon': 'race', Tempo: 'quality', Interval: 'quality' };
const FILTERS = [['all', 'ทั้งหมด'], ['easy', 'Easy'], ['long', 'Long'], ['quality', 'Tempo / Interval'], ['race', 'แข่ง']];
const rise = (i) => `class="rise" style="--i:${i}"`;
const num = (n, d = 1) => n.toFixed(d);

const listScreen = () => {
  const rs = RUNS.filter((r) => S.filter === 'all' || GROUP[r.type] === S.filter);
  const km = RUNS.reduce((a, r) => a + r.km, 0), sec = RUNS.reduce((a, r) => a + r.sec, 0);
  return `<header class="ph rise" style="--i:0"><h1>กิจกรรมวิ่ง</h1><p>Run Activity ทั้งหมดของคุณ เรียงจากล่าสุด</p></header>
<dl class="tiles">
 <div class="tile rise" style="--i:1"><dt>ระยะรวม 30 วัน</dt><dd class="num">${num(km)}<small>กม.</small></dd></div>
 <div class="tile rise" style="--i:2"><dt>เวลารวม</dt><dd class="num">${hms(sec)}</dd></div>
 <div class="tile rise" style="--i:3"><dt>เพซเฉลี่ย</dt><dd class="num">${mmss(sec / km)}<small>/กม.</small></dd></div>
 <div class="tile rise" style="--i:4"><dt>จำนวนครั้ง</dt><dd class="num">${RUNS.length}<small>ครั้ง</small></dd></div>
</dl>
<div class="filters rise" style="--i:5" role="group" aria-label="กรองประเภท">${FILTERS.map(([k, n]) => `<button class="chip" data-act="filter" data-v="${k}" aria-pressed="${S.filter === k}">${n}</button>`).join('')}</div>
<ul class="acts">${rs.map((r, i) => `<li ${rise(6 + i)}><button class="act" data-act="open" data-run="${r.id}">
 <span class="act-date"><b class="num">${r.d}</b><i>${TH_MONTH[r.m]}</i><em>${r.dow}</em></span>
 <span class="act-main"><strong>${r.type}</strong><span>${r.laps} รอบ · ${num(r.km, 2)} กม.</span></span>
 <span class="act-stats"><span><i>เวลา</i><b class="num">${hms(r.sec)}</b></span><span><i>เพซ</i><b class="num t-pace">${mmss(r.pace)}</b></span><span><i>HR</i><b class="num t-hr">${r.hr}/${r.hrmax}</b></span></span>
 <span class="act-go" aria-hidden="true">›</span></button></li>`).join('')}</ul>`;
};

const METRICS = [
  { k: 'pace', name: 'เพซ', unit: '/กม.', inv: true, f: mmss },
  { k: 'hr', name: 'อัตราหัวใจ', unit: 'bpm', f: (v) => Math.round(v) },
  { k: 'pw', name: 'กำลัง', unit: 'W', f: (v) => Math.round(v) },
  { k: 'cad', name: 'จังหวะก้าว', unit: 'spm', f: (v) => Math.round(v) },
  { k: 'elev', name: 'ความสูง', unit: 'ม.', f: (v) => Math.round(v) },
];
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const multiples = (run, s) => `<div class="mrows" tabindex="0" role="group" aria-label="กราฟเส้น 5 ชุดใช้เคอร์เซอร์ร่วมกัน ใช้ลูกศรซ้ายขวาเลื่อน">${METRICS.map((m) => {
  const a = s[m.k], lo = Math.min(...a), hi = Math.max(...a), pad = (hi - lo) * 0.12 || 1;
  const y = (v) => { const t = (v - (lo - pad)) / (hi - lo + 2 * pad); return 64 - (m.inv ? 1 - t : t) * 64; };
  const pts = a.map((v, i) => `${((i / (a.length - 1)) * 600).toFixed(1)} ${y(v).toFixed(1)}`);
  const line = 'M' + pts.join(' L');
  return `<div class="mrow m-${m.k}"><div class="mhead"><span class="mname">${m.name}</span><output class="mval num" data-k="${m.k}">${m.f(avg(a))}</output><span class="munit">${m.unit}</span><span class="mnote">${m.k === 'elev' ? 'ต่ำสุด ' + Math.round(lo) + ' · สูงสุด ' + Math.round(hi) : m.inv ? 'เร็วอยู่บน' : 'เฉลี่ย'}</span></div>
<svg class="mplot" viewBox="0 0 600 64" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${line} L600 64 L0 64 Z"/><path class="line" d="${line}"/><line class="cur" x1="-10" x2="-10" y1="0" y2="64"/></svg></div>`;
}).join('')}<div class="maxis"><span>0</span><span>${num(run.km / 2)} กม.</span><span>${num(run.km, 2)} กม.</span></div></div>`;

const lapBars = (run, s) => {
  const v = s.lapPace.map((p) => 1 / p), vmin = Math.min(...v), vmax = Math.max(...v);
  const hOf = (x) => (0.18 + ((x - vmin * 0.97) / (vmax * 1.01 - vmin * 0.97)) * 0.82).toFixed(3);
  const fast = s.lapPace.indexOf(Math.min(...s.lapPace)), slow = s.lapPace.indexOf(Math.max(...s.lapPace));
  return `<div class="laps" style="--avg:${hOf(1 / run.pace)}" role="img" aria-label="เพซรายรอบ ${run.laps} รอบ เร็วสุดรอบที่ ${fast + 1} ${mmss(s.lapPace[fast])} ช้าสุดรอบที่ ${slow + 1} ${mmss(s.lapPace[slow])}"><span class="lap-avg"></span>${s.lapPace.map((p, i) =>
    `<div class="lap${i === fast ? ' fast' : ''}${i === slow ? ' slow' : ''}" data-lap="${i}" style="flex:${s.lapKm[i]} 1 0;--h:${hOf(v[i])}" title="รอบ ${i + 1}: ${mmss(p)}/กม."><span class="lap-v num">${i === fast || i === slow ? mmss(p) : ''}</span><span class="lap-bar"></span><span class="lap-n num">${(i + 1) % 3 === 1 || i === run.laps - 1 ? i + 1 : ''}</span></div>`).join('')}</div>
<p class="note">สูง = เร็ว · เส้นประ = เพซเฉลี่ย ${mmss(run.pace)}/กม. · กว้างตามระยะของรอบ</p>`;
};

const zoneBars = (run, s) => {
  const mx = Math.max(...s.zones);
  return `<ol class="zones">${HR_ZONES.map((z, i) => `<li class="zone z${i + 1}"><span class="zname"><b>${z.z}</b> ${z.name}</span><span class="zrange num">${z.hi > 900 ? '171+' : z.lo ? `${z.lo}–${z.hi}` : `&lt;${z.hi}`}</span><span class="ztrack"><span class="zfill" style="--w:${(s.zones[i] / mx * 100).toFixed(1)}%"></span></span><span class="ztime num">${hms(s.zones[i])} <small>${Math.round((s.zones[i] / run.sec) * 100)}%</small></span></li>`).join('')}</ol>`;
};

const detailScreen = () => {
  const r = runOf(S.run), s = seriesFor(r.id);
  return `<div class="detail" data-run="${r.id}">
<header class="ph rise" style="--i:0"><button class="back" data-act="screen" data-s="list">‹ กลับรายการ</button><h1>${r.type} <span class="nt">${r.label}</span></h1><p>${r.dow} · ${r.laps} รอบ · ${num(r.km, 2)} กม.</p></header>
<dl class="tiles tiles-6">
 <div class="tile rise" style="--i:1"><dt>ระยะ</dt><dd class="num">${num(r.km, 2)}<small>กม.</small></dd></div>
 <div class="tile rise" style="--i:2"><dt>เวลา</dt><dd class="num">${hms(r.sec)}</dd></div>
 <div class="tile rise" style="--i:3"><dt>เพซเฉลี่ย</dt><dd class="num t-pace">${mmss(r.pace)}<small>/กม.</small></dd></div>
 <div class="tile rise" style="--i:4"><dt>HR เฉลี่ย / สูงสุด</dt><dd class="num t-hr">${r.hr}<small>/ ${r.hrmax}</small></dd></div>
 <div class="tile rise" style="--i:5"><dt>กำลังเฉลี่ย</dt><dd class="num t-pw">${r.pw}<small>W</small></dd></div>
 <div class="tile rise" style="--i:6"><dt>จังหวะก้าว</dt><dd class="num t-cad">${r.cad}<small>spm</small></dd></div>
</dl>
<div class="charts">
 <section class="card c-multi rise" style="--i:7"><h2>เส้นข้อมูลตามระยะ</h2><p class="note readout" data-readout>เลื่อนเมาส์หรือแตะบนกราฟ เส้นแนวตั้งจะตามทุกกราฟพร้อมกัน</p>${multiples(r, s)}</section>
 <section class="card c-laps rise" style="--i:8"><h2>เพซรายรอบ</h2>${lapBars(r, s)}</section>
 <section class="card c-zones rise" style="--i:9"><h2>เวลาในโซนหัวใจ</h2>${zoneBars(r, s)}<p class="note">โซนจาก HR สูงสุด 190 bpm</p></section>
</div></div>`;
};

const weekdays = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'];
const planOn = (d) => PLAN.filter((p) => p.d === d.d && p.m === d.m && (S.kind === 'all' || p.kind === S.kind));
const chip = (p) => `<button class="wk k-${p.kind} ${p.match}" data-act="pick" data-id="${p.id}" aria-pressed="${S.sel === p.id}">
 <span class="wk-t"><span class="wk-ic">${A.icons[p.kind]}</span><span>${p.title}</span></span>
 <span class="wk-m"><span class="slot">${p.slot}</span><span class="by by-${p.by}">${BY[p.by]}</span><span class="st st-${p.match}" title="${MATCH[p.match]}"><span class="sr">${MATCH[p.match]}</span><span aria-hidden="true">${p.match === 'matched' ? '✓' : '○'}</span></span></span></button>`;

const phaseBand = (days) => {
  const segs = PHASES.map((ph) => {
    const idx = days.map((d, i) => (d.m === 12 && d.d >= ph.from && d.d <= ph.to ? i : -1)).filter((i) => i >= 0);
    return idx.length ? `<span class="phase ph-${ph.hue}" style="grid-column:${idx[0] + 1}/${idx.at(-1) + 2}"><b>${ph.name}</b> <span class="nt">${ph.range}</span></span>` : '';
  }).join('');
  return `<div class="cal-band">${segs}</div>`;
};

const calScreen = () => {
  const sel = PLAN.find((p) => p.id === S.sel);
  const act = sel && sel.match === 'matched' ? runOf('r1') : null;
  const maxMin = Math.max(...WEEKS.map((w) => Math.max(w.plan, w.act)));
  return `<header class="ph rise" style="--i:0"><h1>ปฏิทินซ้อม <span class="nt">ธ.ค. 2026</span></h1><p>Planned Workout และ Training Phase แต่ละช่วง</p></header>
<div class="filters rise" style="--i:1" role="group" aria-label="กรองชนิดการฝึก">${[['all', 'ทั้งหมด'], ['run', 'Run'], ['strength', 'Strength'], ['rest', 'Rest']].map(([k, n]) => `<button class="chip" data-act="kind" data-v="${k}" aria-pressed="${S.kind === k}">${n}</button>`).join('')}
 <span class="legend"><span class="by by-user">ผู้ใช้</span> ผู้สร้าง <span class="by by-ai">AI</span> ผู้สร้าง <span class="st st-matched">✓</span> จับคู่แล้ว <span class="st st-open">○</span> ยังไม่จับคู่</span></div>
<div class="cal rise" style="--i:2"><div class="cal-head" aria-hidden="true">${weekdays.map((w) => `<span>${w}</span>`).join('')}</div>
${[0, 1, 2, 3, 4].map((w) => { const days = CAL_DAYS.slice(w * 7, w * 7 + 7); return `<div class="cal-week">${phaseBand(days)}<div class="cal-days">${days.map((d) => `<div class="day${d.out ? ' out' : ''}${d.d === 30 && d.m === 11 ? ' today' : ''}"><span class="dn nt">${d.d}${d.d === 1 || (d.d === 30 && d.m === 11) ? ' ' + TH_MONTH[d.m] : ''}${d.d === 30 && d.m === 11 ? ' · วันนี้' : ''}</span>${planOn(d).map(chip).join('')}</div>`).join('')}</div></div>`; }).join('')}</div>
<div class="below">
 <section class="card sel rise" style="--i:3" aria-live="polite"><h2>รายการที่เลือก</h2>${sel ? `<p class="sel-t"><span class="wk-ic">${A.icons[sel.kind]}</span>${sel.title}</p>
 <dl class="kv"><div><dt>วันที่</dt><dd class="nt">${sel.d} ${TH_MONTH[sel.m]}</dd></div><div><dt>ช่วงเวลา</dt><dd>${sel.slot}</dd></div><div><dt>ชนิด</dt><dd>${KIND[sel.kind]}</dd></div><div><dt>ผู้สร้าง</dt><dd><span class="by by-${sel.by}">${BY[sel.by]}</span></dd></div><div><dt>เวลาแผน</dt><dd class="nt">${sel.min || '-'} นาที</dd></div><div><dt>สถานะ</dt><dd>${MATCH[sel.match]}</dd></div></dl>
 ${act ? `<p class="note">จับคู่กับ Easy run ${num(act.km, 2)} กม. ${hms(act.sec)} (จริง ${sel.act} นาที จากแผน ${sel.min})</p><button class="btn" data-act="open" data-run="r1">เปิดกิจกรรมที่จับคู่</button>` : `<p class="note">ยังไม่มี Run Activity ในวันนี้ให้จับคู่</p>`}` : '<p class="note">เลือกรายการจากปฏิทิน</p>'}</section>
 <section class="card weeks rise" style="--i:4"><h2>แผน เทียบ จริง รายสัปดาห์</h2><ul>${WEEKS.map((w) => `<li><span class="wl nt">${w.label}</span><span class="wbars"><span class="wb plan" style="--w:${(w.plan / maxMin * 100).toFixed(1)}%"></span><span class="wb real" style="--w:${(w.act / maxMin * 100).toFixed(1)}%"></span></span><span class="wv nt">${w.act}/${w.plan} นาที</span></li>`).join('')}</ul><p class="note"><span class="key plan"></span> แผน <span class="key real"></span> จริง · สัปดาห์ปัจจุบันยังไม่จบ</p></section>
</div>`;
};

const FAVS = [
  ['runner', 'นักวิ่งตัดกระดาษ', 'ท่วงท่าวิ่งเดียว ตัวหนา อ่านออกที่ 16 px'],
  ['fuji', 'ฟูจิกับดวงอาทิตย์', 'ภูเขา ยอดหิมะ ดวงอาทิตย์แดง'],
  ['hanko', 'ตราประทับ RG', 'ตราแดงกรอบเดียว ตัวอักษร RG'],
];
const iconsScreen = () => `<header class="ph rise" style="--i:0"><h1>เลือกไอคอนแท็บ</h1><p>ทุกแบบดูที่ 16 / 32 / 180 px ทั้งธีมสว่างและมืด กด “ใช้ไอคอนนี้” เพื่อเปลี่ยน favicon ของแท็บนี้จริง</p></header>
<div class="favs">${FAVS.map(([k, n, d], i) => `<section class="card fav rise" style="--i:${i + 1}" ${S.fav === k ? 'data-on' : ''}><h2>${n}</h2><p class="note">${d}</p>
${['light', 'dark'].map((th) => `<div class="fav-row ${th}"><span class="fav-th">${th === 'light' ? 'Latte' : 'Mocha'}</span><span class="fav-tab"><i>${A.favicon(k, th, 16)}</i><span>Runner’s Garage</span></span>${[16, 32, 180].map((z) => `<figure class="fav-fig"><span class="fav-box">${A.favicon(k, th, z)}</span><figcaption class="num">${z}px</figcaption></figure>`).join('')}</div>`).join('')}
<button class="btn" data-act="fav" data-k="${k}" aria-pressed="${S.fav === k}">${S.fav === k ? 'กำลังใช้ไอคอนนี้' : 'ใช้ไอคอนนี้'}</button></section>`).join('')}</div>`;

const SCREENS = { list: listScreen, detail: detailScreen, cal: calScreen, icons: iconsScreen };
const NAV = [['list', 'กิจกรรม'], ['cal', 'ปฏิทิน']];
const navHtml = () => NAV.map(([k, n]) => `<button class="nav-i" data-act="screen" data-s="${k}" ${(S.s === k || (k === 'list' && S.s === 'detail')) ? 'aria-current="page"' : ''}>${n}</button>`).join('');
const brandHtml = () => `<span class="brand"><span class="brand-ic">${A.favicon(S.fav, S.t === 'latte' ? 'light' : 'dark', 24)}</span><b>Runner’s Garage</b></span>`;

const SHELLS = [
  // Kirigami: thin header strip, one quiet column
  (c) => `<div class="v v-kiri"><header class="k-head"><div class="k-art">${A.strip()}</div><div class="k-bar paper-top"><a class="brand-wrap">${brandHtml()}</a><nav aria-label="หลัก">${navHtml()}</nav></div></header><main class="k-main">${c}</main><footer class="k-foot">Runner’s Garage · ตัวอย่างข้อมูล ไม่ใช่ไฟล์ FIT จริง</footer></div>`,
  // Diorama: hero scene first, content rises over the ground layers
  (c) => `<div class="v v-dio"><header class="d-hero">${A.hero()}<div class="d-title"><span class="d-brand">${brandHtml()}</span><nav aria-label="หลัก">${navHtml()}</nav></div></header><div class="d-ground"><main class="d-main">${c}</main></div></div>`,
  // Washi: side scroll with hanko mark, torn pages
  (c) => `<div class="v v-wa"><aside class="w-side"><div class="w-mark">${brandHtml()}</div><nav aria-label="หลัก">${navHtml()}</nav><div class="w-art">${A.wash()}</div><p class="w-seal">ตัวอย่างข้อมูล<br>ไม่ใช่ไฟล์ FIT จริง</p></aside><main class="w-main">${c}</main></div>`,
];
const renderView = (i) => SHELLS[i](SCREENS[S.s]());

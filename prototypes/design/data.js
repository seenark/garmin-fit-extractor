/* Sample data only. Real-looking, not real FIT files. */
const TH_MONTH = { 1: 'ม.ค.', 11: 'พ.ย.', 12: 'ธ.ค.' };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const hms = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.round(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};

// pace = sec/km, laps = ceil(km)
const RUNS = [
  { id: 'r1', d: 30, m: 11, dow: 'จ.', type: 'Easy run', km: 3.61, sec: 1890, pace: 523, hr: 134, hrmax: 161, pw: 188, cad: 158, seed: 3 },
  { id: 'r2', d: 28, m: 11, dow: 'ส.', type: 'Half marathon', km: 21.49, sec: 8446, pace: 393, hr: 165, hrmax: 184, pw: 241, cad: 168, seed: 7 },
  { id: 'r3', d: 23, m: 11, dow: 'อา.', type: 'Tempo', km: 10.02, sec: 3607, pace: 360, hr: 158, hrmax: 175, pw: 262, cad: 172, seed: 11 },
  { id: 'r4', d: 20, m: 11, dow: 'พฤ.', type: 'Easy run', km: 6.4, sec: 2874, pace: 449, hr: 141, hrmax: 158, pw: 196, cad: 160, seed: 5 },
  { id: 'r5', d: 16, m: 11, dow: 'จ.', type: 'Long run', km: 16.12, sec: 6657, pace: 413, hr: 150, hrmax: 169, pw: 225, cad: 165, seed: 13 },
  { id: 'r6', d: 12, m: 11, dow: 'พ.', type: 'Interval', km: 8.05, sec: 3140, pace: 390, hr: 160, hrmax: 183, pw: 248, cad: 170, seed: 17 },
];
RUNS.forEach((r) => { r.laps = Math.ceil(r.km); r.label = `${r.d} ${TH_MONTH[r.m]}`; });

function rng(seed) {
  let a = seed * 2654435761 >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Deterministic per-run series: 120 samples over distance.
const HR_ZONES = [
  { z: 'Z1', name: 'ฟื้นตัว', lo: 0, hi: 114 },
  { z: 'Z2', name: 'แอโรบิกเบา', lo: 114, hi: 133 },
  { z: 'Z3', name: 'แอโรบิก', lo: 133, hi: 152 },
  { z: 'Z4', name: 'เกณฑ์', lo: 152, hi: 171 },
  { z: 'Z5', name: 'สูงสุด', lo: 171, hi: 999 },
];
function buildSeries(run) {
  const N = 120, R = rng(run.seed);
  const lapPace = Array.from({ length: run.laps }, (_, i) => {
    const frac = i / Math.max(1, run.laps - 1);
    return run.pace + Math.sin(i * 1.7 + run.seed) * 5 + (frac - 0.5) * 6 + (R() - 0.5) * 4;
  });
  const lapKm = Array.from({ length: run.laps }, (_, i) => (i < run.laps - 1 ? 1 : +(run.km - (run.laps - 1)).toFixed(2)));
  const s = { pace: [], hr: [], pw: [], cad: [], elev: [] };
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1), km = f * run.km;
    const li = Math.min(run.laps - 1, Math.floor(km));
    const e = 30 + Math.sin(f * 9 + run.seed) * 9 + Math.sin(f * 23) * 3;
    const slope = Math.cos(f * 9 + run.seed) * 9 * 9 / run.km / 6;
    s.elev.push(e);
    s.pace.push(lapPace[li] + (R() - 0.5) * 10 + slope * 2);
    s.hr.push(Math.min(run.hrmax, Math.max(95, run.hr + (f - 0.5) * 16 - (f < 0.08 ? (0.08 - f) * 800 : 0) + (R() - 0.5) * 5)));
    s.pw.push(run.pw - slope * 6 + (R() - 0.5) * 24);
    s.cad.push(run.cad + (R() - 0.5) * 6 - (f < 0.05 ? 8 : 0));
  }
  const zones = HR_ZONES.map(() => 0);
  s.hr.forEach((h) => { zones[HR_ZONES.findIndex((z) => h >= z.lo && h < z.hi)] += run.sec / N; });
  return { ...s, lapPace, lapKm, zones, N };
}

// Planned Workouts, December 2026. min = planned minutes. by: user|ai. match: matched|open.
const PLAN = [
  { id: 'p0', d: 30, m: 11, kind: 'run', title: 'Easy 30 นาที Z2', slot: 'เช้ามืด', by: 'user', match: 'matched', min: 30, act: 31 },
  { id: 'p1', d: 1, m: 12, kind: 'run', title: 'Easy 30 นาที Z2', slot: 'เช้ามืด', by: 'ai', match: 'open', min: 30 },
  { id: 'p2', d: 2, m: 12, kind: 'strength', title: 'ขาแบบเบา 60%', slot: 'สาย', by: 'user', match: 'open', min: 40 },
  { id: 'p3', d: 3, m: 12, kind: 'run', title: 'Easy 30 นาที + stride 4 ครั้ง (ถ้าขาสด)', slot: 'เช้ามืด', by: 'ai', match: 'open', min: 30 },
  { id: 'p4', d: 4, m: 12, kind: 'rest', title: 'พัก', slot: 'ทั้งวัน', by: 'ai', match: 'open', min: 0 },
  { id: 'p5', d: 5, m: 12, kind: 'run', title: 'Easy 30 นาที Z2', slot: 'สาย', by: 'user', match: 'open', min: 30 },
  { id: 'p6', d: 6, m: 12, kind: 'rest', title: 'พัก', slot: 'ทั้งวัน', by: 'user', match: 'open', min: 0 },
  { id: 'p7', d: 7, m: 12, kind: 'strength', title: 'ขาแบบเบา 60%', slot: 'เย็น', by: 'ai', match: 'open', min: 40 },
  { id: 'p8', d: 8, m: 12, kind: 'run', title: 'Easy 30 นาที Z2', slot: 'เช้ามืด', by: 'ai', match: 'open', min: 30 },
  { id: 'p9', d: 9, m: 12, kind: 'run', title: '30-min time trial', slot: 'เช้ามืด', by: 'ai', match: 'open', min: 50 },
  { id: 'p10', d: 10, m: 12, kind: 'rest', title: 'พัก', slot: 'ทั้งวัน', by: 'user', match: 'open', min: 0 },
  { id: 'p11', d: 11, m: 12, kind: 'run', title: 'Easy 30 นาที Z2', slot: 'สาย', by: 'user', match: 'open', min: 30 },
  { id: 'p12', d: 12, m: 12, kind: 'run', title: 'Long run 75 นาที Z2', slot: 'เช้ามืด', by: 'user', match: 'open', min: 75 },
  { id: 'p13', d: 13, m: 12, kind: 'rest', title: 'พัก', slot: 'ทั้งวัน', by: 'ai', match: 'open', min: 0 },
];
const PHASES = [
  { name: 'ฟื้นตัว', range: '1–6 ธ.ค.', from: 1, to: 6, hue: 'teal' },
  { name: 'ทดสอบ', range: '7–13 ธ.ค.', from: 7, to: 13, hue: 'mauve' },
];
// Calendar days (Mon-first): 30 Nov .. 3 Jan => 5 rows. day = {d,m,key}
const CAL_DAYS = Array.from({ length: 35 }, (_, i) => {
  const n = 30 + i; // 30 Nov = 30
  return n <= 30 ? { d: n, m: 11, out: true } : n <= 61 ? { d: n - 30, m: 12 } : { d: n - 61, m: 1, out: true };
});
// Weekly plan vs actual minutes
const WEEKS = [
  { label: '23–29 พ.ย.', plan: 240, act: 236 },
  { label: '30 พ.ย.–6 ธ.ค.', plan: 160, act: 31 },
  { label: '7–13 ธ.ค.', plan: 225, act: 0 },
  { label: '14–20 ธ.ค.', plan: 0, act: 0 },
];
const KIND = { run: 'Run', strength: 'Strength', rest: 'Rest' };
const BY = { user: 'ผู้ใช้', ai: 'AI' };
const MATCH = { matched: 'จับคู่แล้ว', open: 'ยังไม่จับคู่' };

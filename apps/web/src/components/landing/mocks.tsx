// Schematic screen mocks: shapes only, no invented numbers. Colours come from CSS classes in landing.css.
import type { ReactNode } from "react";

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <svg className="lp-mock" viewBox="0 0 320 200" role="img" aria-label={title}>
      <rect className="lp-paper" x="2" y="2" width="316" height="196" rx="14" />
      {children}
    </svg>
  );
}

export function SyncMock() {
  return (
    <Frame title="ภาพตัวอย่าง: นาฬิกา Garmin ซิงก์เข้ากับรายการ Run">
      <circle className="lp-ink-stroke" cx="62" cy="100" r="34" fill="none" strokeWidth="6" />
      <circle className="lp-accent" cx="62" cy="100" r="18" />
      <path className="lp-ink-stroke" d="M104 100H150M140 90l12 10-12 10" fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      {[44, 84, 124].map((y, i) => (
        <g key={y}>
          <rect className="lp-sheet" x="166" y={y} width="130" height="32" rx="8" />
          <circle className={i === 0 ? "lp-accent" : "lp-muted"} cx="182" cy={y + 16} r="6" />
          <rect className="lp-muted" x="196" y={y + 9} width={70 - i * 10} height="6" rx="3" />
          <rect className="lp-rule" x="196" y={y + 19} width="48" height="5" rx="2.5" />
        </g>
      ))}
    </Frame>
  );
}

export function RunDetailMock() {
  return (
    <Frame title="ภาพตัวอย่าง: กราฟ Pace, HR และ cadence พร้อมรอบ">
      <path className="lp-rule" d="M20 60H300M20 100H300M20 140H300" fill="none" strokeWidth="1.5" />
      <path className="lp-pace" d="M20 110 C60 90 80 125 120 85 S180 50 220 80 S270 100 300 55" fill="none" strokeWidth="4" strokeLinecap="round" />
      <path className="lp-hr" d="M20 135 C60 128 90 112 130 118 S190 90 230 100 S280 82 300 88" fill="none" strokeWidth="4" strokeLinecap="round" />
      <path className="lp-cad" d="M20 78 C70 82 90 66 140 72 S200 80 240 66 S280 60 300 70" fill="none" strokeWidth="4" strokeLinecap="round" />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} className={i === 2 ? "lp-accent" : "lp-muted"} x={20 + i * 57} y="160" width="50" height="22" rx="6" />
      ))}
    </Frame>
  );
}

export function PlanMock() {
  const done = new Set([0, 2, 4, 7, 9, 11, 14, 16, 18]);
  return (
    <Frame title="ภาพตัวอย่าง: ปฏิทินแผนซ้อมรายสัปดาห์เทียบกับที่วิ่งจริง">
      {Array.from({ length: 21 }, (_, i) => (
        <rect key={i} className={done.has(i) ? "lp-accent" : "lp-sheet"} x={24 + (i % 7) * 26} y={28 + Math.floor(i / 7) * 26} width="22" height="22" rx="6" />
      ))}
      {[40, 62, 50, 78].map((h, i) => (
        <g key={i}>
          <rect className="lp-rule" x={216 + i * 24} y={180 - h - 20} width="18" height={h + 20} rx="5" />
          <rect className="lp-accent" x={216 + i * 24} y={180 - h} width="18" height={h} rx="5" />
        </g>
      ))}
      <rect className="lp-muted" x="24" y="124" width="150" height="7" rx="3.5" />
      <rect className="lp-rule" x="24" y="142" width="110" height="7" rx="3.5" />
    </Frame>
  );
}

export function ThresholdMock() {
  const zones = ["lp-z1", "lp-z2", "lp-z3", "lp-z4", "lp-z5"];
  return (
    <Frame title="ภาพตัวอย่าง: LT Test Run 30 นาที ได้ LTHR เพซ LT และโซนหัวใจส่วนตัว">
      <rect className="lp-rule" x="24" y="28" width="90" height="14" rx="7" />
      <rect className="lp-accent" x="114" y="28" width="182" height="14" rx="7" />
      <path className="lp-ink-stroke" d="M114 22V48" strokeWidth="3" strokeLinecap="round" />
      {zones.map((z, i) => (
        <rect key={z} className={z} x={24 + i * 55} y="80" width="55" height="56" rx={i === 0 || i === 4 ? 10 : 0} />
      ))}
      <path className="lp-ink-stroke" d="M215 70V146" strokeWidth="4" strokeLinecap="round" />
      <text className="lp-ink-fill" x="215" y="64" textAnchor="middle" fontSize="16" fontWeight="700">LTHR</text>
      <rect className="lp-muted" x="24" y="160" width="130" height="7" rx="3.5" />
    </Frame>
  );
}

export function HandoffMock() {
  return (
    <Frame title="ภาพตัวอย่าง: Coach JSON ส่งต่อให้ AI และ Share Card">
      <rect className="lp-code" x="20" y="30" width="112" height="140" rx="10" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect key={i} className={i % 3 === 0 ? "lp-accent" : "lp-code-line"} x={32 + (i % 2) * 12} y={46 + i * 20} width={60 - (i % 3) * 10} height="6" rx="3" />
      ))}
      <path className="lp-ink-stroke" d="M142 100H172M164 92l10 8-10 8" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <rect className="lp-sheet" x="182" y="22" width="116" height="156" rx="12" />
      <rect className="lp-accent" x="194" y="34" width="92" height="64" rx="8" />
      <path className="lp-sheet" d="M194 84 C214 60 234 90 254 66 S276 72 286 62V98H194Z" />
      <rect className="lp-muted" x="194" y="112" width="70" height="8" rx="4" />
      <rect className="lp-rule" x="194" y="130" width="92" height="6" rx="3" />
      <rect className="lp-rule" x="194" y="146" width="60" height="6" rx="3" />
    </Frame>
  );
}

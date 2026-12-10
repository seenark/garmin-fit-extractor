import { useState } from "react";
import { todayIso } from "../../lib/calendar-model";
import { shortcutRange, type RangeShortcut, type SummaryRangeError } from "../../lib/summary-card/model";

const SHORTCUTS: { id: RangeShortcut; name: string }[] = [
  { id: "thisWeek", name: "สัปดาห์นี้" },
  { id: "lastWeek", name: "สัปดาห์ก่อน" },
  { id: "thisMonth", name: "เดือนนี้" },
  { id: "lastMonth", name: "เดือนก่อน" },
];

export const RANGE_ERROR_TEXT: Record<SummaryRangeError, string> = {
  missing: "เลือกวันเริ่มและวันสิ้นสุดของช่วง",
  reversed: "วันสิ้นสุดต้องไม่ก่อนวันเริ่ม",
  too_long: "ช่วงต้องยาว 1 ถึง 366 วัน",
};

interface Props {
  from: string | undefined;
  to: string | undefined;
  error: SummaryRangeError | null;
  onChange: (from: string, to: string) => void;
}

/** Summary Range: four shortcuts or a custom pair of dates. The range lives in the URL, so what is typed goes there even while invalid. */
export function RangePicker({ from, to, error, onChange }: Props) {
  const today = todayIso();
  const active = SHORTCUTS.find(({ id }) => { const r = shortcutRange(id, today); return r.from === from && r.to === to; })?.id;
  const [custom, setCustom] = useState(active === undefined);
  const showCustom = custom || active === undefined;

  return <div className="summary-range">
    <div className="share-strip" role="radiogroup" aria-label="ช่วงวันที่">
      {SHORTCUTS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={!showCustom && id === active} className="share-chip" onClick={() => {
        setCustom(false);
        const r = shortcutRange(id, today);
        onChange(r.from, r.to);
      }}>{name}</button>)}
      <button type="button" role="radio" aria-checked={showCustom} className="share-chip" onClick={() => setCustom(true)}>กำหนดเอง</button>
    </div>
    {showCustom ? <div className="summary-dates">
      <label><span>เริ่ม</span>
        <input type="date" value={from ?? ""} aria-invalid={error !== null} onChange={(event) => onChange(event.currentTarget.value, to ?? "")} />
      </label>
      <label><span>ถึง</span>
        <input type="date" value={to ?? ""} aria-invalid={error !== null} onChange={(event) => onChange(from ?? "", event.currentTarget.value)} />
      </label>
    </div> : null}
  </div>;
}

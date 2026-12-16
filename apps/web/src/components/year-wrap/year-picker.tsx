import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "../../year-wrap.css";
import { listRunYears } from "../../lib/year-wrap/years";
import { Sheet } from "../sheet";

type Years = { state: "loading" } | { state: "error" } | { state: "ready"; years: number[] };

/** Calendar entry for the Year Wrap: an icon button that lists only the years that have runs. */
export function YearPicker() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="cal-icon-btn" aria-label="สรุปทั้งปี" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4M8 15l2.5 2.5L16 13" />
      </svg>
    </button>
    {open ? <YearSheet onClose={() => setOpen(false)} /> : null}
  </>;
}

function YearSheet({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [years, setYears] = useState<Years>({ state: "loading" });
  useEffect(() => {
    let live = true;
    listRunYears().then((found) => live && setYears({ state: "ready", years: found }), () => live && setYears({ state: "error" }));
    return () => { live = false; };
  }, []);
  return <Sheet title="สรุปทั้งปี" testId="year-wrap-picker" onClose={onClose}>
    {(close) => years.state === "loading" ? <p role="status">กำลังหาปีที่มีการวิ่ง…</p>
      : years.state === "error" ? <p role="alert">โหลดรายการปีไม่สำเร็จ ลองอีกครั้ง</p>
      : years.years.length === 0 ? <p role="status">ยังไม่มีการวิ่งให้สรุป</p>
      : <div className="wrap-years" role="group" aria-label="เลือกปี">
        {years.years.map((year) => <button key={year} type="button" className="quiet wrap-year" onClick={() => { close(); void navigate({ to: "/wrap/$year", params: { year: String(year) } }); }}>{year}</button>)}
      </div>}
  </Sheet>;
}

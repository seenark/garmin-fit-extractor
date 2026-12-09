import { Link } from "@tanstack/react-router";
import { formatPaceTick } from "../lib/formatters";
import { ltSourceLabel, type LtCurrentValue } from "../lib/lt-api";
import { Chevron } from "./chevron";
import { Emblem } from "./emblem";
import { retestDue } from "./lt-protocol";

/** Home's Field-test Threshold summary: one row to LT, an invite when never tested, a nudge when the test is old. */
export function LtSummary({ current }: { current: LtCurrentValue | null }) {
  const due = retestDue(current?.testedAt);
  return <ul className="dash-rows" data-testid="lt-card">
    <li><Link to="/lt" className="dash-row">
      <Emblem kind="lt" />
      <span className="dash-row-body">
        <span className="dash-row-text">
          {current ? <>
            <strong className="dash-row-title dash-num">{current.lthrBpm === null ? "—" : Math.round(current.lthrBpm)} bpm · {formatPaceTick(current.ltPaceSecondsPerKm)} /กม.</strong>
            <span className="dash-row-sub">{ltSourceLabel(current)}</span>
            {current.note ? <span className="dash-row-sub">{current.note}</span> : null}
            {due ? <span className="dash-row-sub dash-due">ถึงเวลาเทสต์ใหม่ ผ่านมาเกิน 6 สัปดาห์แล้ว</span> : null}
          </> : <>
            <strong className="dash-row-title">รู้โซนของคุณใน 1 ชั่วโมง</strong>
            <span className="dash-row-sub">เทสต์วิ่งบนถนนครั้งเดียว ได้โซนหัวใจและเพซของตัวเอง</span>
          </>}
        </span>
        <Chevron />
      </span>
    </Link></li>
  </ul>;
}

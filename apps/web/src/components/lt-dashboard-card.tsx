import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "../lt-protocol.css";
import { formatHeartRate, formatPace } from "../lib/formatters";
import { getLtCurrent, ltSourceLabel, type LtCurrentValue } from "../lib/lt-api";
import { retestDue } from "./lt-protocol";

/** Dashboard card: current LT, an invite when never tested, a nudge when the test is old. */
export function LtDashboardCard() {
  const [state, setState] = useState<{ current: LtCurrentValue | null } | null>(null);
  useEffect(() => {
    let live = true;
    getLtCurrent()
      .then(({ current }) => { if (live) setState({ current }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (!state) return null;
  const { current } = state;
  const due = retestDue(current?.testedAt);
  return <section className="card lt-card" aria-labelledby="lt-card-title" data-testid="lt-card">
    {!current ? <>
      <h2 id="lt-card-title">รู้โซนของคุณใน 1 ชั่วโมง</h2>
      <p className="muted">เทสต์วิ่งบนถนนครั้งเดียว ได้โซนหัวใจและเพซของตัวเอง</p>
      <Link to="/lt" className="button">ดูวิธีเทสต์</Link>
    </> : <>
      <h2 id="lt-card-title">{due ? "ถึงเวลาเทสต์ใหม่" : "LT ของคุณ"}</h2>
      <dl className="lt-metrics">
        <div><dt>LTHR</dt><dd>{formatHeartRate(current.lthrBpm === null ? null : Math.round(current.lthrBpm))}</dd></div>
        <div><dt>เพซ LT</dt><dd>{formatPace(current.ltPaceSecondsPerKm)}</dd></div>
      </dl>
      <p className="muted">{ltSourceLabel(current)}</p>
      {current.note ? <p className="muted">{current.note}</p> : null}
      {due ? <p className="muted">เทสต์ครั้งล่าสุดผ่านมาเกิน 6 สัปดาห์แล้ว</p> : null}
      <Link to="/lt" className="button">{due ? "เทสต์ใหม่" : "ดูรายละเอียด"}</Link>
    </>}
  </section>;
}

import { useEffect, useState } from "react";
import "../lt-zones.css";
import "../run-detail.css";
import { ApiError } from "../lib/api";
import { formatDuration } from "../lib/formatters";
import { getLtZoneTime, type LtZoneTime } from "../lib/hr-zones-api";
import { zoneShade } from "../lib/run-detail";
import { LtSection } from "./lt-section";

const range = (lower: number | null, upper: number | null) => lower === null ? `ต่ำกว่า ${upper}` : upper === null ? `${lower} ขึ้นไป` : `${lower}–${upper - 1}`;

/** Percent of LTHR for a bpm edge, so the table follows whatever edges the API returned. */
const percent = (bpm: number, lthr: number) => Math.round((bpm / lthr) * 100);
const percentRange = (lower: number | null, upper: number | null, lthr: number) =>
  lower === null ? `ต่ำกว่า ${percent(upper ?? 0, lthr)}%` : upper === null ? `${percent(lower, lthr)}% ขึ้นไป` : `${percent(lower, lthr)}–${percent(upper, lthr) - 1}%`;

/** Zones from the current Field-test Threshold LTHR, plain guidance and the last 4 weeks' time share. */
export function LtZones() {
  const [data, setData] = useState<LtZoneTime | null>(null);
  const [state, setState] = useState<"loading" | "none" | "failed" | "ready">("loading");
  useEffect(() => {
    getLtZoneTime().then((result) => { setData(result); setState("ready"); }, (cause) => setState(cause instanceof ApiError && cause.status === 409 ? "none" : "failed"));
  }, []);

  if (state === "loading") return <LtSection id="lt-zones" title="โซนหัวใจจาก LTHR" className="lt-zones" busy><div className="lt-zones-pending" /></LtSection>;
  if (state === "failed") return <LtSection id="lt-zones" title="โซนหัวใจจาก LTHR" className="lt-zones"><p className="error" role="alert">โหลดโซนหัวใจไม่สำเร็จ ลองใหม่อีกครั้ง</p></LtSection>;
  if (state === "none" || !data) return <LtSection id="lt-zones" title="โซนหัวใจจาก LTHR" className="lt-zones"><p className="muted">ยังไม่มี LTHR จากเทสต์ LT จึงยังคำนวณโซนไม่ได้ ทำเทสต์แล้วบันทึกผลก่อน แล้วโซนจะแสดงที่นี่</p></LtSection>;

  const total = data.zones.reduce((sum, zone) => sum + zone.seconds, 0);
  return <LtSection id="lt-zones" title="โซนหัวใจจาก LTHR" className="lt-zones">
    <p className="muted">คำนวณจาก LTHR {Math.round(data.lthrBpm)} bpm ด้วยสูตรเปอร์เซ็นต์ จึงเป็นค่าประมาณจากสูตร ไม่ใช่ผลวัดจริง</p>
    <div className="lt-zones-scroll"><table className="lt-zones-table">
      <thead><tr><th scope="col">โซน</th><th scope="col">% ของ LTHR</th><th scope="col">ช่วงหัวใจ (bpm)</th></tr></thead>
      <tbody>{data.zones.map((zone) => <tr key={zone.zone}>
        <th scope="row">Z{zone.zone}</th><td>{percentRange(zone.lowerBpm, zone.upperBpmExclusive, data.lthrBpm)}</td><td>{range(zone.lowerBpm, zone.upperBpmExclusive)}</td>
      </tr>)}</tbody>
    </table></div>
    <h3>คำแนะนำเบื้องต้น</h3>
    <ul className="lt-zones-guidance">
      <li>วิ่งประมาณ 80% ของเวลาทั้งหมดใน Z1–Z2 ให้พูดคุยได้สบาย</li>
      <li>สัปดาห์ละครั้ง วิ่ง tempo ที่เพซ LT ต่อเนื่อง 10–15 นาที</li>
      <li>ทำเทสต์ LT ใหม่ทุก 6–8 สัปดาห์ เพื่ออัปเดตค่า</li>
    </ul>
    <h3>สัดส่วนเวลาในแต่ละโซน {data.windowDays} วันที่ผ่านมา</h3>
    {total > 0 ? <>
      <div className="zone-bar" role="img" aria-label={data.zones.filter((z) => z.seconds > 0).map((z) => `Z${z.zone} ${Math.round((z.seconds / total) * 100)}%`).join(", ")}>
        {data.zones.filter((zone) => zone.seconds > 0).map((zone) => <span key={zone.zone} className="zone-bar-segment" style={{ ...zoneShade(zone.zone - 1, data.zones.length), flexGrow: zone.seconds }} />)}
      </div>
      <ul className="lt-zones-share">{data.zones.map((zone) => <li key={zone.zone}>
        <span className="zone-swatch" style={zoneShade(zone.zone - 1, data.zones.length)} aria-hidden="true" />
        <span>Z{zone.zone}</span><span>{Math.round((zone.seconds / total) * 100)}%</span><span className="muted">{formatDuration(zone.seconds)}</span>
      </li>)}</ul>
    </> : <p className="muted">ยังไม่มีเวลาในโซนจาก run ช่วง {data.windowDays} วันที่ผ่านมา</p>}
  </LtSection>;
}

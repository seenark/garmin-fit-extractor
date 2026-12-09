import "../lt-zones.css";
import "../run-detail.css";
import { formatDuration } from "../lib/formatters";
import type { LtZonesLoad } from "../lib/lt-zones";
import { LtSection } from "./lt-section";

const ZONE_COLORS = ["var(--color-zone-gray)", "var(--color-zone-blue)", "var(--color-zone-green)", "var(--color-zone-orange)", "var(--color-zone-red)"];
const zoneColor = (zone: number) => ZONE_COLORS[Math.min(zone, ZONE_COLORS.length) - 1];

const range = (lower: number | null, upper: number | null) => lower === null ? `ต่ำกว่า ${upper}` : upper === null ? `${lower} ขึ้นไป` : `${lower}–${upper - 1}`;

/** Percent of LTHR for a bpm edge, so the rows follow whatever edges the API returned. */
const percent = (bpm: number, lthr: number) => Math.round((bpm / lthr) * 100);
const percentRange = (lower: number | null, upper: number | null, lthr: number) =>
  lower === null ? `ต่ำกว่า ${percent(upper ?? 0, lthr)}%` : upper === null ? `${percent(lower, lthr)}% ขึ้นไป` : `${percent(lower, lthr)}–${percent(upper, lthr) - 1}%`;

const TITLE = "โซนของคุณ";

/** Zones from the current Field-test Threshold LTHR: a coloured chip and heart-rate range per zone, plain guidance and the last 4 weeks' time share. */
export function LtZones({ zones }: { zones: LtZonesLoad }) {
  if (zones.state === "failed") return <LtSection id="lt-zones" title={TITLE} className="lt-zones"><p className="error" role="alert">โหลดโซนหัวใจไม่สำเร็จ ลองใหม่อีกครั้ง</p></LtSection>;
  if (zones.state === "none") return <LtSection id="lt-zones" title={TITLE} className="lt-zones"><p className="muted">ยังไม่มี LTHR จากเทสต์ LT จึงยังคำนวณโซนไม่ได้ ทำเทสต์แล้วบันทึกผลก่อน แล้วโซนจะแสดงที่นี่</p></LtSection>;

  const { data } = zones;
  const total = data.zones.reduce((sum, zone) => sum + zone.seconds, 0);
  return <LtSection id="lt-zones" title={TITLE} className="lt-zones">
    <div className="lt-rows lt-zone-rows" role="list">{data.zones.map((zone) => {
      return <div className="list-row" role="listitem" key={zone.zone}>
        <span className="lt-zone-chip" style={{ background: zoneColor(zone.zone) }}>Z{zone.zone}</span>
        <span className="list-row-main">
          <span className="list-row-title">{percentRange(zone.lowerBpm, zone.upperBpmExclusive, data.lthrBpm)}</span>
          <span className="list-row-sub">{range(zone.lowerBpm, zone.upperBpmExclusive)} bpm</span>
        </span>
      </div>;
    })}</div>
    <p className="muted lt-zones-note">คำนวณจาก LTHR {Math.round(data.lthrBpm)} bpm ด้วยสูตรเปอร์เซ็นต์ จึงเป็นค่าประมาณจากสูตร ไม่ใช่ผลวัดจริง</p>
    <h3>คำแนะนำเบื้องต้น</h3>
    <ul className="lt-zones-guidance">
      <li>วิ่งประมาณ 80% ของเวลาทั้งหมดใน Z1–Z2 ให้พูดคุยได้สบาย</li>
      <li>สัปดาห์ละครั้ง วิ่ง tempo ที่เพซ LT ต่อเนื่อง 10–15 นาที</li>
      <li>ทำเทสต์ LT ใหม่ทุก 6–8 สัปดาห์ เพื่ออัปเดตค่า</li>
    </ul>
    <h3>สัดส่วนเวลาในแต่ละโซน {data.windowDays} วันที่ผ่านมา</h3>
    {total > 0 ? <>
      <div className="zone-bar" role="img" aria-label={data.zones.filter((z) => z.seconds > 0).map((z) => `Z${z.zone} ${Math.round((z.seconds / total) * 100)}%`).join(", ")}>
        {data.zones.filter((zone) => zone.seconds > 0).map((zone) => <span key={zone.zone} className="zone-bar-segment" style={{ background: zoneColor(zone.zone), flexGrow: zone.seconds }} />)}
      </div>
      <ul className="lt-zones-share">{data.zones.map((zone) => <li key={zone.zone}>
        <span className="zone-swatch" style={{ background: zoneColor(zone.zone) }} aria-hidden="true" />
        <span>Z{zone.zone}</span><span>{Math.round((zone.seconds / total) * 100)}%</span><span className="muted">{formatDuration(zone.seconds)}</span>
      </li>)}</ul>
    </> : <p className="muted">ยังไม่มีเวลาในโซนจาก run ช่วง {data.windowDays} วันที่ผ่านมา</p>}
  </LtSection>;
}

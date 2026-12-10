import { Link } from "@tanstack/react-router";
import { zoneLabel, zoneSegments, zoneColor } from "../lib/run-detail";
import { formatDuration } from "../lib/formatters";
import type { RunHrZones } from "../lib/runs-types";

const SOURCE = { device: "ขอบเขตจากนาฬิกา (บันทึกในไฟล์ FIT)", user: "ขอบเขตที่คุณกำหนดเองในหน้าตั้งค่า", lthr: "โซนจาก LTHR ของเทสต์ LT (ค่าประมาณจากสูตร)" } as const;

/** Time in HR zones as one paper strip, then a legend with each zone's range and time. */
export function HrZoneBar({ zones }: { zones: RunHrZones | null | undefined }) {
  const segments = zones?.buckets ? zoneSegments(zones.buckets) : [];
  const total = segments.reduce((sum, segment) => sum + segment.seconds, 0);
  return <section className="rd-section runs-hr-zones" aria-labelledby="rd-zones-title">
    <header className="rd-head"><h2 id="rd-zones-title">เวลาใน HR Zone</h2></header>
    {!zones ? <p className="rd-note">ยังไม่มีผลวิเคราะห์สำหรับ HR Zone</p>
      : zones.source === "unknown" ? <p className="rd-note" data-testid="hr-zones-unknown">ไม่ทราบ — ไฟล์นี้ไม่มีขอบเขต HR Zone จากนาฬิกา และยังไม่ได้ตั้งค่าเอง จึงไม่แสดงตัวเลข (ตั้งค่าได้ที่หน้า <Link to="/settings">ตั้งค่า</Link>)</p>
      : <>
        <p className="rd-note">{SOURCE[zones.source]} · นับเวลาจากบันทึกที่ต่อเนื่อง ไม่รวมช่วง timer หยุดและช่องว่างข้อมูล</p>
        {total > 0 ? <div className="zone-bar" role="img" aria-label={segments.filter((s) => s.seconds > 0).map((s) => `${s.label} ${formatDuration(s.seconds)}`).join(", ")}>
          {segments.filter((segment) => segment.seconds > 0).map((segment) => <span key={segment.index} className="zone-bar-segment" style={{ background: zoneColor(segment.index, zones.buckets.length), flexGrow: segment.seconds }} />)}
        </div> : <p className="rd-note">ยังไม่มีเวลาใน zone ให้แสดง</p>}
        <ul className="zone-legend">{zones.buckets.map((bucket) => <li key={bucket.index}>
          <span className="zone-swatch" style={{ background: zoneColor(bucket.index, zones.buckets.length) }} aria-hidden="true" />
          <span className="zone-name">{bucket.label ?? zoneLabel(bucket.index, zones.buckets.length)}<span className="zone-range">{bucket.lowerBpm === null ? "<" : bucket.lowerBpm}{bucket.upperBpmExclusive === null ? "+" : `–${bucket.upperBpmExclusive}`} bpm</span></span>
          <span className="zone-time">{bucket.seconds === null ? "ไม่มีข้อมูล" : formatDuration(bucket.seconds)}</span>
        </li>)}</ul>
      </>}
  </section>;
}

import { createFileRoute } from "@tanstack/react-router";
import { GarminConnectionSettings } from "../components/garmin-connection";
import { GarminSyncPanel } from "../components/garmin-sync";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { getUserHrZones, parseHrEdges, saveUserHrZones } from "../lib/hr-zones-api";

export const Route = createFileRoute("/_authenticated/settings")({ component: SettingsPage });

function SettingsPage() {
  const [text, setText] = useState("");
  const { offline, reason } = useOffline();
  const [saved, setSaved] = useState<number[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void getUserHrZones().then(({ boundariesBpm }) => { setSaved(boundariesBpm); setText(boundariesBpm?.join(", ") ?? ""); }, () => setError("โหลดการตั้งค่าไม่สำเร็จ")); }, []);
  async function save(edges: number[] | null) {
    setError(null); setMessage(null);
    try { const result = await saveUserHrZones(edges); setSaved(result.boundariesBpm); setText(result.boundariesBpm?.join(", ") ?? ""); setMessage(edges ? "บันทึกแล้ว" : "ล้างแล้ว กลับไปใช้ขอบเขตจากนาฬิกา"); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ"); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const edges = parseHrEdges(text);
    if (!edges) { setError("ใส่ขอบเขต 2–8 ค่า เป็น bpm จำนวนเต็ม 30–240 เรียงจากน้อยไปมาก"); setMessage(null); return; }
    void save(edges);
  }
  return <div className="page-stack">
    <header className="page-intro"><div><h1>ตั้งค่า</h1></div></header>
    <GarminConnectionSettings />
    <GarminSyncPanel />
    <section className="card" aria-labelledby="hr-zones-title">
      <h2 id="hr-zones-title">ขอบเขต HR Zone</h2>
      <p className="muted">ถ้ากำหนดเอง จะใช้แทนค่าที่นาฬิกาบันทึกในไฟล์ FIT ทุกกิจกรรม ถ้าไม่ใส่ จะใช้ค่าจากนาฬิกา และถ้าไฟล์ไม่มี จะแสดงว่าไม่ทราบ</p>
      <form className="actions" onSubmit={submit}>
        <label>ขอบเขต (bpm คั่นด้วยจุลภาค) <input name="hr-edges" value={text} onChange={(event) => setText(event.target.value)} placeholder="120, 136, 151, 166, 181, 202" inputMode="numeric" /></label>
        <button type="submit" disabled={offline} title={reason}>บันทึก</button>
        <button type="button" className="secondary" disabled={offline || saved === null} title={reason} onClick={() => { void save(null); }}>ล้างค่าที่กำหนดเอง</button>
      </form>
      <p className="section-note">N ค่า = N−1 zone: zone k คือ ≥ ค่าที่ k และ &lt; ค่าถัดไป · ต่ำกว่าค่าแรกคือ “ต่ำกว่า Z1”</p>
      {message ? <p role="status">{message}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </section>
  </div>;
}

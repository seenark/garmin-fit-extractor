import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import "../lt.css";
import "../lt-current.css";
import { formatDate, formatPaceTick } from "../lib/formatters";
import { chooseLtCurrent, deleteLtTest, getLtCurrent, listLtTests, ltSourceLabel, type LtChoice } from "../lib/lt-api";
import { loadLtZones } from "../lib/lt-zones";
import { useOffline } from "../lib/offline";
import { Chevron } from "../components/chevron";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LargeTitle } from "../components/large-title";
import { LtManualSheet } from "../components/lt-manual-sheet";
import { LtPlanSheet } from "../components/lt-plan-sheet";
import { LtRetest } from "../components/lt-protocol";
import { LtPair, LtSection } from "../components/lt-section";
import { LtZones } from "../components/lt-zones";
import { NavBar } from "../components/nav-bar";

export const Route = createFileRoute("/_authenticated/lt")({
  loader: async () => {
    const [{ current, average }, { items }, zones] = await Promise.all([getLtCurrent(), listLtTests(), loadLtZones()]);
    return { current, average: average ?? null, items, zones };
  },
  component: LtPage,
});

const bpm = (value: number | null) => (value === null ? "—" : `${Math.round(value)} bpm`);

function LtPage() {
  const { current, average, items, zones } = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"plan" | "manual" | null>(null);

  async function act(action: () => Promise<unknown>, failure: string): Promise<boolean> {
    setBusy(true); setError(null);
    try { await action(); await router.invalidate(); return true; }
    catch { setError(failure); return false; }
    finally { setBusy(false); }
  }
  const choose = (choice: LtChoice) => act(() => chooseLtCurrent(choice), "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");

  async function confirmDelete() {
    if (!deleting) return;
    if (await act(() => deleteLtTest(deleting), "ลบไม่สำเร็จ ลองใหม่อีกครั้ง")) setDeleting(null);
  }

  return <div className="page-stack lt-page">
    <NavBar title="LT" />
    <LargeTitle title="LT" eyebrow={current?.testedAt ? `เทสต์ล่าสุด ${formatDate(current.testedAt)}` : undefined} subtitle="เกณฑ์ความเหนื่อย ใช้คำนวณโซนหัวใจและเพซของคุณ" />
    <LtRetest latestTestedAt={items[0]?.testedAt ?? null} />
    {current ? <section className="lt-current" aria-label="ค่าปัจจุบัน">
      <LtPair pace={current.ltPaceSecondsPerKm} lthr={current.lthrBpm} testId="lt-current" />
      <p className="muted" data-testid="lt-source">{ltSourceLabel(current)}</p>
      {current.reason ? <p className="muted">เหตุผล: {current.reason}</p> : null}
      {current.note ? <p className="muted" data-testid="lt-note">หมายเหตุ: {current.note}</p> : null}
      {average && current.source !== "average-of-two" ? <div className="lt-average" data-testid="lt-average">
        <p>เทสต์ 2 ครั้งล่าสุดห่างกันไม่เกิน 14 วัน ค่าเฉลี่ย: LTHR {bpm(average.lthrBpm)} · เพซ {formatPaceTick(average.ltPaceSecondsPerKm)} /กม.</p>
        <button type="button" className="quiet" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => { void choose({ source: "average" }); }}>ใช้ค่าเฉลี่ยนี้</button>
      </div> : null}
    </section> : <section className="lt-empty" aria-labelledby="lt-empty-title">
      <h2 id="lt-empty-title">ยังไม่มีผลเทสต์</h2>
      <p>เทสต์วิ่งบนถนนครั้งเดียว ประมาณ 1 ชั่วโมง ได้โซนหัวใจและเพซของตัวเอง ไม่ต้องไปห้องแล็บ หลังวิ่งเสร็จ เปิด run ที่คุณวิ่งเทสต์ไว้ แล้วเลือก “ใช้ run นี้คำนวณ LT” จากเมนู ⋯</p>
      <Link to="/lt/protocol" className="button">ดูวิธีเทสต์</Link>
    </section>}
    {error ? <p className="error" role="alert">{error}</p> : null}
    <LtZones zones={zones} />
    <LtSection id="lt-actions" title="เทสต์และค่า LT">
      <div className="lt-rows">
        <Link to="/lt/protocol" className="list-row"><span className="list-row-main"><span className="list-row-title">วิธีเทสต์</span><span className="list-row-sub">เช็กลิสต์ ตารางเวลา และข้อควรระวัง</span></span><Chevron /></Link>
        <button type="button" className="list-row" onClick={() => setSheet("plan")}><span className="list-row-main"><span className="list-row-title">เพิ่ม LT Test Run ลงแผน</span><span className="list-row-sub">เลือกวัน พร้อมขั้นตอนในโน้ต</span></span><Chevron /></button>
        <button type="button" className="list-row" onClick={() => setSheet("manual")}><span className="list-row-main"><span className="list-row-title">กรอกค่าเอง</span><span className="list-row-sub">จากห้องแล็บหรือโค้ช</span></span><Chevron /></button>
      </div>
    </LtSection>
    <LtSection id="lt-history" title="ประวัติเทสต์">
      {items.length ? <ul className="lt-history">{items.map((test, index) => <li key={test.id}>
        <Link to="/extractions/$id" params={{ id: test.activityId }} search={{ order: "desc" }} className="lt-history-main">
          <span className="lt-history-date">{formatDate(test.testedAt)}</span>
          <span className="lt-history-values">LTHR {bpm(test.lthrBpm)} · เพซ {formatPaceTick(test.ltPaceSecondsPerKm)} /กม.</span>
          {test.note ? <span className="muted lt-history-note">{test.note}</span> : null}
        </Link>
        <span className="lt-history-actions">
          {index === 0 && current && current.source !== "latest-test"
            ? <button type="button" className="quiet" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => { void choose({ source: "latest" }); }}>ใช้ค่านี้</button>
            : null}
          <button type="button" className="danger" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => setDeleting(test.activityId)}>ลบเทสต์</button>
        </span>
      </li>)}</ul> : <p className="muted">ยังไม่มีประวัติ</p>}
    </LtSection>
    {sheet === "plan" ? <LtPlanSheet onClose={() => setSheet(null)} /> : null}
    {sheet === "manual" ? <LtManualSheet onSaved={() => router.invalidate()} onClose={() => setSheet(null)} /> : null}
    {deleting ? <ConfirmDeleteDialog title="ลบเทสต์นี้?" description="run ของคุณจะไม่ถูกลบ ลบเฉพาะผลเทสต์ LT" confirmLabel="ลบเทสต์" busy={busy} onConfirm={() => { void confirmDelete(); }} onCancel={() => setDeleting(null)} /> : null}
  </div>;
}

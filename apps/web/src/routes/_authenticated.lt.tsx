import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import "../lt.css";
import "../lt-current.css";
import { formatDate, formatHeartRate, formatPace } from "../lib/formatters";
import { chooseLtCurrent, deleteLtTest, getLtCurrent, listLtTests, ltSourceLabel, type LtChoice } from "../lib/lt-api";
import { useOffline } from "../lib/offline";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LtZones } from "../components/lt-zones";
import { LtProtocol } from "../components/lt-protocol";
import { LtSection } from "../components/lt-section";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";

export const Route = createFileRoute("/_authenticated/lt")({
  loader: async () => {
    const [{ current, average }, { items }] = await Promise.all([getLtCurrent(), listLtTests()]);
    return { current, average: average ?? null, items };
  },
  component: LtPage,
});

const bpm = (value: number | null) => formatHeartRate(value === null ? null : Math.round(value));

/** "5:30" -> 330 seconds per km; null when it is not minutes:seconds. */
function parsePace(text: string): number | null {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function LtPage() {
  const { current, average, items } = Route.useLoaderData();
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lthr, setLthr] = useState("");
  const [pace, setPace] = useState("");
  const [note, setNote] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);

  async function act(action: () => Promise<unknown>, failure: string): Promise<boolean> {
    setBusy(true); setError(null);
    try { await action(); await router.invalidate(); return true; }
    catch { setError(failure); return false; }
    finally { setBusy(false); }
  }
  const choose = (choice: LtChoice) => act(() => chooseLtCurrent(choice), "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");

  async function submit(event: FormEvent) {
    event.preventDefault();
    const lthrBpm = lthr.trim() ? Number(lthr) : undefined;
    const ltPaceSecondsPerKm = pace.trim() ? parsePace(pace) ?? NaN : undefined;
    if ((lthrBpm === undefined && ltPaceSecondsPerKm === undefined)
      || (lthrBpm !== undefined && !(lthrBpm >= 80 && lthrBpm <= 230))
      || (ltPaceSecondsPerKm !== undefined && !(ltPaceSecondsPerKm >= 120 && ltPaceSecondsPerKm <= 900))) {
      setError("กรอก LTHR เป็นตัวเลข 80–230 และ/หรือเพซเป็นนาที:วินาที เช่น 5:30 (ช่วง 2:00–15:00)");
      return;
    }
    const saved = await choose({ source: "manual", lthrBpm, ltPaceSecondsPerKm, reason: note.trim() || undefined });
    if (saved) { setLthr(""); setPace(""); setNote(""); }
  }

  async function confirmDelete() {
    if (!deleting) return;
    if (await act(() => deleteLtTest(deleting), "ลบไม่สำเร็จ ลองใหม่อีกครั้ง")) setDeleting(null);
  }

  return <div className="page-stack lt-page">
    <NavBar title="LT" />
    <LargeTitle title="LT" subtitle="เกณฑ์ความเหนื่อย ใช้คำนวณโซนหัวใจและเพซของคุณ" />
    <LtProtocol latestTestedAt={items[0]?.testedAt ?? null} />
    <LtSection id="lt-current" title="ค่าปัจจุบัน">
      {current ? <>
        <dl className="lt-metrics" data-testid="lt-current">
          <div><dt>LTHR</dt><dd>{bpm(current.lthrBpm)}</dd></div>
          <div><dt>เพซ LT</dt><dd>{formatPace(current.ltPaceSecondsPerKm)}</dd></div>
        </dl>
        <p className="muted" data-testid="lt-source">{ltSourceLabel(current)}</p>
        {current.reason ? <p className="muted">เหตุผล: {current.reason}</p> : null}
        {current.note ? <p className="muted" data-testid="lt-note">หมายเหตุ: {current.note}</p> : null}
      </> : <p className="muted">ยังไม่มีผลเทสต์ เปิด run ที่คุณวิ่งเทสต์ไว้ แล้วเลือก “ใช้ run นี้คำนวณ LT” จากเมนู ⋯</p>}
      {average && current?.source !== "average-of-two" ? <div className="lt-average" data-testid="lt-average">
        <p>เทสต์ 2 ครั้งล่าสุดห่างกันไม่เกิน 14 วัน ค่าเฉลี่ย: LTHR {bpm(average.lthrBpm)} · เพซ {formatPace(average.ltPaceSecondsPerKm)}</p>
        <button type="button" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => { void choose({ source: "average" }); }}>ใช้ค่าเฉลี่ยนี้</button>
      </div> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </LtSection>
    <LtSection id="lt-manual" title="กรอกค่าเอง">
      <p className="muted">ใช้เมื่อคุณรู้ค่าอยู่แล้ว เช่น จากห้องแล็บหรือโค้ช จะแสดงเป็น “กรอกเอง” กรอกอย่างใดอย่างหนึ่งหรือทั้งสองอย่างก็ได้</p>
      <form className="lt-manual" onSubmit={(event) => { void submit(event); }}>
        <div className="lt-fields">
          <label>LTHR (ครั้งต่อนาที) <input name="lthr" value={lthr} onChange={(event) => setLthr(event.target.value)} inputMode="numeric" placeholder="เช่น 165" /></label>
          <label>เพซ LT (นาที:วินาที ต่อ กม.) <input name="pace" value={pace} onChange={(event) => setPace(event.target.value)} placeholder="เช่น 5:30" /></label>
          <label>หมายเหตุ (ไม่บังคับ) <input name="note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
        </div>
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึกค่าที่กรอก</button>
      </form>
    </LtSection>
    <LtZones />
    <LtSection id="lt-history" title="ประวัติเทสต์" list={items.length > 0}>
      {items.length ? <ul className="lt-history">{items.map((test, index) => <li key={test.id}>
        <Link to="/extractions/$id" params={{ id: test.activityId }} search={{ offset: 0, order: "desc" }}>{formatDate(test.testedAt)}</Link>
        <span>LTHR {bpm(test.lthrBpm)}</span>
        <span>เพซ {formatPace(test.ltPaceSecondsPerKm)}</span>
        {test.note ? <span className="muted lt-history-note">{test.note}</span> : null}
        <span className="lt-history-actions">
          {index === 0 && current && current.source !== "latest-test"
            ? <button type="button" className="secondary" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => { void choose({ source: "latest" }); }}>ใช้ค่านี้</button>
            : null}
          <button type="button" className="secondary" disabled={busy || offline} title={reason} aria-busy={busy} onClick={() => setDeleting(test.activityId)}>ลบเทสต์</button>
        </span>
      </li>)}</ul> : <p className="muted">ยังไม่มีประวัติ</p>}
    </LtSection>
    {deleting ? <ConfirmDeleteDialog title="ลบเทสต์นี้?" description="run ของคุณจะไม่ถูกลบ ลบเฉพาะผลเทสต์ LT" confirmLabel="ลบเทสต์" busy={busy} onConfirm={() => { void confirmDelete(); }} onCancel={() => setDeleting(null)} /> : null}
  </div>;
}

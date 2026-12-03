import { useEffect, useState } from "react";
import "../lt-protocol.css";
import { datePlus } from "../lib/garmin-api";
import { formatDate } from "../lib/formatters";
import { useOffline } from "../lib/offline";
import { getPlan, saveWorkout } from "../lib/plan-api";

const RETEST_AFTER_MS = 6 * 7 * 24 * 3600 * 1000;
/** True when the latest test is more than 6 weeks old. */
export const retestDue = (testedAt: string | null | undefined) =>
  !!testedAt && Date.now() - new Date(testedAt).getTime() > RETEST_AFTER_MS;

const BENEFITS = [
  "โซนหัวใจของคุณเอง ใช้ในทุกหน้าของแอปแทนสูตรกลาง ๆ",
  "รู้ว่าวิ่งเบาต้องเบาแค่ไหน จะได้ไม่เผลอวิ่งหนักเกินไปในวันที่ควรพัก",
  "ได้เพซ tempo ที่เหมาะกับตัวคุณ",
  "เห็นพัฒนาการเมื่อเทสต์ซ้ำทุก 6–8 สัปดาห์",
  "AI coach วางแผนซ้อมผ่าน MCP ได้ตรงกับร่างกายคุณมากขึ้น",
  "เป็นค่าประมาณจากการวิ่งจริง ไม่ใช่ผลจากห้องแล็บ แต่แม่นพอสำหรับใช้วางแผนซ้อม",
];

const CHECKLIST = [
  "พักผ่อนเพียงพอ 1–2 วันก่อนเทสต์ ไม่วิ่งหนักมาก่อน",
  "ร่างกายสบายดี ไม่ป่วย ไม่เจ็บ และนอนหลับเต็มอิ่มเมื่อคืน",
  "เลือกถนนราบเรียบที่ไม่มีไฟแดงหรือรถติด วิ่งต่อเนื่องได้ 45 นาที",
  "เทสต์บนถนนเท่านั้น ไม่ใช้ลู่วิ่ง เพราะเพซจากนาฬิกาบนลู่วิ่งไม่แม่นและต่างจากการวิ่งบนถนนจริง",
  "ทานอาหารเบา ๆ ก่อนวิ่ง 1.5–2 ชั่วโมง",
  "สายรัดหน้าอกวัดหัวใจมีก็ดี ไม่มีก็ได้",
];

interface Step { time: string; title: string; detail: string }
const STEPS: Step[] = [
  { time: "0:00", title: "เริ่มวิ่ง (Start) และวอร์มอัพเบา ๆ", detail: "วิ่งสบาย พูดเป็นประโยคได้ ใช้ activity แบบ Run เพียงอันเดียวตลอดเทสต์" },
  { time: "12:00–15:00", title: "เร่งขึ้นเล็กน้อย", detail: "ค่อย ๆ เพิ่มจังหวะ ยังพูดได้เป็นประโยคสั้น ๆ" },
  { time: "15:00", title: "กด Lap ครั้งที่ 1", detail: "เริ่มวิ่งหนักแต่คุมได้ 30 นาที พูดได้แค่คำสั้น ๆ ค่อย ๆ เข้าเพซ อย่าสปรินต์" },
  { time: "25:00", title: "กด Lap ครั้งที่ 2", detail: "20 นาทีที่ใช้วัดผลเริ่มตรงนี้ วิ่งให้สม่ำเสมอ และห้ามหยุดวิ่งเด็ดขาด" },
  { time: "45:00", title: "กด Lap ครั้งที่ 3 เทสต์เสร็จแล้ว", detail: "ถ้ายังมีแรง ค่อยเร่งในนาทีสุดท้ายได้" },
  { time: "45:00–55:00", title: "คูลดาวน์ 10 นาที", detail: "วิ่งเบา ๆ หรือเดิน จำเป็นต่อการฟื้นตัว ไม่ถูกนำมาคำนวณ" },
  { time: "55:00", title: "กด Stop แล้ว Save", detail: "ซิงก์ run เข้าแอป แล้วเลือก “ใช้ run นี้คำนวณ LT” จากเมนู ⋯ ของ run นั้น (Auto Lap เปิดไว้ได้)" },
];

const NOTES = [
  "อย่าออกตัวเร็วเกินไป ช่วงแรกให้รู้สึกว่ายังเหลือแรงอีก",
  "หยุดทันทีถ้ารู้สึกไม่สบายหรือเจ็บ สุขภาพสำคัญกว่าผลเทสต์",
  "ถ้ามีโรคหัวใจหรือโรคประจำตัว ควรปรึกษาแพทย์ก่อนทำเทสต์",
  "ถ้ารู้สึกว่าเพซไม่สม่ำเสมอ ให้เทสต์ซ้ำสัปดาห์หน้า แล้วใช้ค่าเฉลี่ยของสองครั้ง",
];

const WORKOUT_NOTE = [
  "LT Test Run บนถนน (ไม่ใช้ลู่วิ่ง) บันทึกเป็น activity Run เดียว รวมประมาณ 55–60 นาที",
  ...STEPS.map((s) => `${s.time} ${s.title} — ${s.detail}`),
  "กด Lap ให้ครบ 3 ครั้ง และห้ามหยุดวิ่งในช่วง 20 นาทีที่วัดผล",
].join("\n");

function AddToPlan() {
  const { offline, reason } = useOffline();
  const [date, setDate] = useState(datePlus(1));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Default to the next day with nothing planned; keep tomorrow if the plan cannot be read.
  useEffect(() => {
    let live = true;
    getPlan(datePlus(1), datePlus(30)).then((plan) => {
      const taken = new Set(plan.workouts.map((w) => w.date));
      for (let i = 1; i <= 30; i++) if (!taken.has(datePlus(i))) { if (live) setDate((d) => (d === datePlus(1) ? datePlus(i) : d)); return; }
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  async function add() {
    setBusy(true); setMessage(null);
    try {
      await saveWorkout({
        date, kind: "Run", slot: null, title: "LT Test Run", purpose: null, targetDurationSeconds: 55 * 60, targetDistanceMeters: null,
        intensity: "หนักแต่คุมได้", notes: WORKOUT_NOTE, completedManually: false,
      });
      setMessage({ ok: true, text: `เพิ่มลงแผนซ้อมวันที่ ${formatDate(date)} แล้ว` });
    } catch {
      setMessage({ ok: false, text: "เพิ่มลงแผนซ้อมไม่สำเร็จ ลองใหม่อีกครั้ง" });
    } finally { setBusy(false); }
  }

  return <div className="lt-protocol-plan">
    <label>วันที่จะเทสต์ <input type="date" value={date} min={datePlus(0)} onChange={(event) => setDate(event.target.value)} /></label>
    <button type="button" disabled={busy || offline || !date} title={reason} aria-busy={busy} onClick={() => { void add(); }}>เพิ่มลงแผนซ้อม</button>
    {message ? <p className={message.ok ? "muted" : "error"} role={message.ok ? "status" : "alert"}>{message.text}</p> : null}
  </div>;
}

/** Why take the test, how to run it minute by minute, and a button to plan it. */
export function LtProtocol({ latestTestedAt }: { latestTestedAt: string | null }) {
  return <div className="lt-protocol">
    {retestDue(latestTestedAt) ? <section className="card lt-retest" role="status" data-testid="lt-retest">
      <h2>ถึงเวลาเทสต์ใหม่</h2>
      <p>เทสต์ครั้งล่าสุดคือ {formatDate(latestTestedAt)} ผ่านมาเกิน 6 สัปดาห์แล้ว เทสต์ซ้ำจะช่วยให้โซนและเพซของคุณทันกับร่างกายตอนนี้</p>
    </section> : null}
    <section className="card" aria-labelledby="lt-benefits-title">
      <h2 id="lt-benefits-title">คุณจะได้อะไรจากเทสต์นี้</h2>
      <ul className="lt-protocol-list">{BENEFITS.map((text) => <li key={text}>{text}</li>)}</ul>
    </section>
    <section className="card" aria-labelledby="lt-background-title">
      <h2 id="lt-background-title">ที่มาที่ไป</h2>
      <p>ร่างกายเรามีจังหวะหนึ่งที่วิ่งหนักขึ้นอีกนิดแล้วจะเหนื่อยเร็วขึ้นมาก จังหวะนี้เรียกว่า “เกณฑ์ความเหนื่อย” (Lactate Threshold หรือ LT) ถ้าวิ่งต่ำกว่าจังหวะนี้จะวิ่งได้นาน ถ้าเกินจะเริ่มล้าเร็ว</p>
      <p>เทสต์นี้ให้คุณวิ่งหนักแต่คุมได้ต่อเนื่อง 30 นาที แล้วใช้หัวใจและเพซของ 20 นาทีหลังเป็นตัวแทนของจังหวะนั้น ได้ค่า LTHR (อัตราการเต้นของหัวใจที่ LT) และเพซ LT ของคุณ โดยไม่ต้องไปห้องแล็บ</p>
    </section>
    <section className="card" aria-labelledby="lt-checklist-title">
      <h2 id="lt-checklist-title">เช็กลิสต์ก่อนวิ่ง</h2>
      <ul className="lt-protocol-list">{CHECKLIST.map((text) => <li key={text}>{text}</li>)}</ul>
    </section>
    <section className="card" aria-labelledby="lt-timeline-title">
      <h2 id="lt-timeline-title">ตารางเวลาเทสต์ (ประมาณ 55–60 นาที)</h2>
      <p className="lt-protocol-key"><strong>กด Lap ให้ครบ 3 ครั้ง</strong> และ <strong>ห้ามหยุดวิ่งใน 20 นาทีหลัง</strong></p>
      <div className="lt-protocol-scroll">
        <table className="lt-protocol-table">
          <thead><tr><th scope="col">เวลา</th><th scope="col">ทำอะไร</th><th scope="col">รายละเอียด</th></tr></thead>
          <tbody>{STEPS.map((s) => <tr key={s.time}><th scope="row">{s.time}</th><td>{s.title}</td><td>{s.detail}</td></tr>)}</tbody>
        </table>
      </div>
    </section>
    <section className="card" aria-labelledby="lt-notes-title">
      <h2 id="lt-notes-title">ข้อควรระวัง</h2>
      <ul className="lt-protocol-list">{NOTES.map((text) => <li key={text}>{text}</li>)}</ul>
    </section>
    <section className="card" aria-labelledby="lt-plan-title">
      <h2 id="lt-plan-title">เพิ่มเข้าแผนซ้อม</h2>
      <p className="muted">เพิ่ม LT Test Run พร้อมขั้นตอนทั้งหมดไว้ในโน้ตของแผนซ้อม</p>
      <AddToPlan />
    </section>
  </div>;
}

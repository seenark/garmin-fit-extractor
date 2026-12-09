import { useState } from "react";
import "../lt-protocol.css";
import { formatDate } from "../lib/formatters";
import { Chevron } from "./chevron";
import { STEPS } from "../lib/lt-protocol";
import { LtPlanSheet } from "./lt-plan-sheet";
import { LtSection } from "./lt-section";

const RETEST_AFTER_MS = 6 * 7 * 24 * 3600 * 1000;
/** True when the latest test is more than 6 weeks old. */
export const retestDue = (testedAt: string | null | undefined) =>
  !!testedAt && Date.now() - new Date(testedAt).getTime() > RETEST_AFTER_MS;

export const BENEFITS = [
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

const NOTES = [
  "อย่าออกตัวเร็วเกินไป ช่วงแรกให้รู้สึกว่ายังเหลือแรงอีก",
  "หยุดทันทีถ้ารู้สึกไม่สบายหรือเจ็บ สุขภาพสำคัญกว่าผลเทสต์",
  "ถ้ามีโรคหัวใจหรือโรคประจำตัว ควรปรึกษาแพทย์ก่อนทำเทสต์",
  "ถ้ารู้สึกว่าเพซไม่สม่ำเสมอ ให้เทสต์ซ้ำสัปดาห์หน้า แล้วใช้ค่าเฉลี่ยของสองครั้ง",
];

/** Shown on the LT page when the latest test is more than 6 weeks old. */
export function LtRetest({ latestTestedAt }: { latestTestedAt: string | null }) {
  if (!retestDue(latestTestedAt)) return null;
  return <div className="lt-retest" role="status" data-testid="lt-retest">
    <strong>ถึงเวลาเทสต์ใหม่</strong>
    <p>เทสต์ครั้งล่าสุดคือ {formatDate(latestTestedAt)} ผ่านมาเกิน 6 สัปดาห์แล้ว เทสต์ซ้ำจะช่วยให้โซนและเพซของคุณทันกับร่างกายตอนนี้</p>
  </div>;
}

function Tick() {
  return <svg className="lt-tick-mark" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>;
}

function Checklist() {
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const toggle = (text: string) => setDone((previous) => {
    const next = new Set(previous);
    if (!next.delete(text)) next.add(text);
    return next;
  });
  return <div className="lt-rows lt-checklist" role="group" aria-label="เช็กลิสต์ก่อนวิ่ง">
    {CHECKLIST.map((text) => <button key={text} type="button" role="checkbox" aria-checked={done.has(text)} className="list-row lt-check" onClick={() => toggle(text)}>
      <span className="lt-tick"><Tick /></span>
      <span className="list-row-main"><span className="list-row-title">{text}</span></span>
    </button>)}
  </div>;
}

/** The test page: why take it, a tickable checklist, the Lap timeline, safety notes and a way to plan it. */
export function LtProtocol() {
  const [planning, setPlanning] = useState(false);
  return <>
    <LtSection id="lt-benefits" title="คุณจะได้อะไรจากเทสต์นี้">
      <ul className="lt-protocol-list">{BENEFITS.map((text) => <li key={text}>{text}</li>)}</ul>
    </LtSection>
    <LtSection id="lt-background" title="ที่มาที่ไป">
      <div className="lt-prose">
        <p>ร่างกายเรามีจังหวะหนึ่งที่วิ่งหนักขึ้นอีกนิดแล้วจะเหนื่อยเร็วขึ้นมาก จังหวะนี้เรียกว่า “เกณฑ์ความเหนื่อย” (Lactate Threshold หรือ LT) ถ้าวิ่งต่ำกว่าจังหวะนี้จะวิ่งได้นาน ถ้าเกินจะเริ่มล้าเร็ว</p>
        <p>เทสต์นี้ให้คุณวิ่งหนักแต่คุมได้ต่อเนื่อง 30 นาที แล้วใช้หัวใจและเพซของ 20 นาทีหลังเป็นตัวแทนของจังหวะนั้น ได้ค่า LTHR (อัตราการเต้นของหัวใจที่ LT) และเพซ LT ของคุณ โดยไม่ต้องไปห้องแล็บ</p>
      </div>
    </LtSection>
    <LtSection id="lt-checklist" title="เช็กลิสต์ก่อนวิ่ง"><Checklist /></LtSection>
    <LtSection id="lt-timeline" title="ตารางเวลาเทสต์ (ประมาณ 55–60 นาที)">
      <p className="lt-protocol-key"><strong>กด Lap ให้ครบ 3 ครั้ง</strong> และ <strong>ห้ามหยุดวิ่งใน 20 นาทีหลัง</strong></p>
      <ol className="lt-timeline">{STEPS.map((step) => <li key={step.time}>
        <span className="lt-time">{step.time}</span>
        <span className="list-row-main"><span className="list-row-title">{step.title}</span><span className="list-row-sub">{step.detail}</span></span>
      </li>)}</ol>
    </LtSection>
    <LtSection id="lt-notes" title="ข้อควรระวัง">
      <ul className="lt-protocol-list" data-mark="warn">{NOTES.map((text) => <li key={text}>{text}</li>)}</ul>
    </LtSection>
    <LtSection id="lt-plan" title="เพิ่มเข้าแผนซ้อม">
      <div className="lt-rows">
        <button type="button" className="list-row" onClick={() => setPlanning(true)}>
          <span className="list-row-main"><span className="list-row-title">เพิ่ม LT Test Run ลงแผน</span><span className="list-row-sub">พร้อมขั้นตอนทั้งหมดไว้ในโน้ตของแผนซ้อม</span></span>
          <Chevron />
        </button>
      </div>
    </LtSection>
    {planning ? <LtPlanSheet onClose={() => setPlanning(false)} /> : null}
  </>;
}

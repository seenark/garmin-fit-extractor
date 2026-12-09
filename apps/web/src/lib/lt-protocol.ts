/** The 30-minute field test, minute by minute. */
export interface Step { time: string; title: string; detail: string }
export const STEPS: Step[] = [
  { time: "0:00", title: "เริ่มวิ่ง (Start) และวอร์มอัพเบา ๆ", detail: "วิ่งสบาย พูดเป็นประโยคได้ ใช้ activity แบบ Run เพียงอันเดียวตลอดเทสต์" },
  { time: "12:00–15:00", title: "เร่งขึ้นเล็กน้อย", detail: "ค่อย ๆ เพิ่มจังหวะ ยังพูดได้เป็นประโยคสั้น ๆ" },
  { time: "15:00", title: "กด Lap ครั้งที่ 1", detail: "เริ่มวิ่งหนักแต่คุมได้ 30 นาที พูดได้แค่คำสั้น ๆ ค่อย ๆ เข้าเพซ อย่าสปรินต์" },
  { time: "25:00", title: "กด Lap ครั้งที่ 2", detail: "20 นาทีที่ใช้วัดผลเริ่มตรงนี้ วิ่งให้สม่ำเสมอ และห้ามหยุดวิ่งเด็ดขาด" },
  { time: "45:00", title: "กด Lap ครั้งที่ 3 เทสต์เสร็จแล้ว", detail: "ถ้ายังมีแรง ค่อยเร่งในนาทีสุดท้ายได้" },
  { time: "45:00–55:00", title: "คูลดาวน์ 10 นาที", detail: "วิ่งเบา ๆ หรือเดิน จำเป็นต่อการฟื้นตัว ไม่ถูกนำมาคำนวณ" },
  { time: "55:00", title: "กด Stop แล้ว Save", detail: "ซิงก์ run เข้าแอป แล้วเลือก “ใช้ run นี้คำนวณ LT” จากเมนู ⋯ ของ run นั้น (Auto Lap เปิดไว้ได้)" },
];

/** The planned workout's notes: every step, so the test can be run from the calendar alone. */
export const WORKOUT_NOTE = [
  "LT Test Run บนถนน (ไม่ใช้ลู่วิ่ง) บันทึกเป็น activity Run เดียว รวมประมาณ 55–60 นาที",
  ...STEPS.map((s) => `${s.time} ${s.title} — ${s.detail}`),
  "กด Lap ให้ครบ 3 ครั้ง และห้ามหยุดวิ่งในช่วง 20 นาทีที่วัดผล",
].join("\n");


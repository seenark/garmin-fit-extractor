import { useRouter } from "@tanstack/react-router";
import { LargeTitle } from "./large-title";
import { NavBar } from "./nav-bar";
import { HandoffMock, PlanMock, RunDetailMock, SyncMock, ThresholdMock } from "./landing/mocks";
import "../landing.css";

const FEATURES = [
  { id: "sync", Mock: SyncMock, title: "ซิงก์ Garmin อัตโนมัติ", body: "เชื่อมบัญชี Garmin ครั้งเดียว กิจกรรมวิ่งใหม่จะเข้ามาเองโดยไม่ต้องอัปโหลดไฟล์" },
  { id: "detail", Mock: RunDetailMock, title: "ดู run แบบละเอียด", body: "Pace, HR, cadence และรอบที่นาฬิกาบันทึกไว้ ในกราฟที่เลื่อนอ่านพร้อมกันได้" },
  { id: "plan", Mock: PlanMock, title: "แผนซ้อมและปฏิทิน", body: "วางแผนรายสัปดาห์ แล้วเทียบกับที่วิ่งจริงบนปฏิทินเดียวกัน" },
  { id: "lt", Mock: ThresholdMock, title: "LT Test Run — รู้โซนของคุณจากการวิ่ง 30 นาที", body: "วอร์มอัป 15 นาที แล้วกด Lap ที่นาทีที่ 15 เริ่มวิ่งหนักสม่ำเสมอ 30 นาที กด Lap อีกครั้งที่นาทีที่ 25 และ 45 ระบบหา LTHR และเพซ LT จาก 20 นาทีระหว่าง Lap ที่ 2 กับ Lap ที่ 3 แล้วแบ่งโซนหัวใจส่วนตัวให้ จากนั้นวิ่งคูลดาวน์ 10 นาที" },
  { id: "handoff", Mock: HandoffMock, title: "ส่งข้อมูลให้ AI coach และ Share Card", body: "คัดลอก Coach JSON ไปถามผู้ช่วยที่คุณเลือกเอง และทำการ์ดภาพ PNG ไว้แชร์ ไม่มีการส่งไป AI ให้อัตโนมัติ" },
];

const STEPS = ["เข้าสู่ระบบ", "เชื่อม Garmin", "ดูข้อมูล"];

// Leads to the sign-in screen, where the Privacy Policy checkbox gates Google login.
function Cta({ id }: { id: string }) {
  const router = useRouter();
  return (
    <button type="button" className="lp-cta" data-testid={id} onClick={() => void router.navigate({ to: "/sign-in", search: {} })}>
      Continue with Google
    </button>
  );
}

/** Pre-login home: the first screen is the paper landscape (drawn by the shell), the title, one sentence and the CTA; the features follow below. Renders no authenticated API call. */
export function Landing() {
  return (
    <div className="lp">
      <NavBar title="Runner’s Garage" />
      <section className="lp-hero" aria-label="Runner’s Garage">
        <LargeTitle title="Runner’s Garage" trailing={null} subtitle="ซิงก์วิ่งจาก Garmin แล้วดูกราฟ วางแผนซ้อม และหาโซนหัวใจของคุณได้ในที่เดียว" />
        <Cta id="landing-cta-top" />
      </section>

      <section className="lp-features" aria-label="ฟีเจอร์">
        {FEATURES.map(({ id, Mock, title, body }) => (
          <article key={id} className="lp-feature" data-testid="landing-feature">
            <div className="lp-feature-copy">
              <h2>{title}</h2>
              <p>{body}</p>
            </div>
            <Mock />
          </article>
        ))}
      </section>

      <section className="lp-steps" aria-labelledby="lp-steps-title">
        <h2 id="lp-steps-title">เริ่มใน 3 ขั้น</h2>
        <ol>
          {STEPS.map((s) => <li key={s} data-testid="landing-step">{s}</li>)}
        </ol>
      </section>

      <section className="lp-final" aria-label="เริ่มใช้งาน">
        <Cta id="landing-cta-bottom" />
      </section>
    </div>
  );
}

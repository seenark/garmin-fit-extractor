import { Link, createFileRoute } from "@tanstack/react-router";
import { OverviewPlanWeeks } from "../components/overview-plan-weeks";

export const Route = createFileRoute("/_authenticated/")({ component: HomePage });

function HomePage() {
  return (
    <div className="home-page garage-page">
      <section className="garage-hero" aria-labelledby="home-title">
        <div className="garage-hero-copy">
          <p className="garage-wordmark">Runner’s Garage</p>
          <h1 id="home-title">เรื่องวิ่งของคุณ มีอะไรให้ดูมากกว่าที่คิด</h1>
          <p className="garage-hero-lede">
            พื้นที่รวมของเล่นสำหรับคนวิ่ง แกะข้อมูลจากนาฬิกาและดูตัวเลขที่ซ่อนอยู่
          </p>
          <div className="garage-actions" aria-label="เลือกพื้นที่ทำงาน">
            <Link className="button" data-testid="home-runs-cta" to="/history" search={{ offset: 0, order: "desc" }}>
              ดู Runs
            </Link>
          </div>
        </div>

        <div className="garage-hero-workbench" aria-label="Run data">
          <section className="garage-readout garage-readout--runs" aria-labelledby="hero-runs-title">
            <div className="garage-readout-topline">
              <span id="hero-runs-title">RUN DATA</span>
              <code>inspect</code>
            </div>
            <div className="garage-chart" data-testid="home-run-visualization">
              <svg viewBox="0 0 440 150" role="img" aria-labelledby="home-chart-title home-chart-description">
                <title id="home-chart-title">ตัวอย่างเส้นข้อมูลจากกิจกรรมวิ่ง</title>
                <desc id="home-chart-description">
                  เส้นภาพประกอบของข้อมูล pace, heart rate และ cadence โดยไม่แสดงค่าผลลัพธ์แทนข้อมูลจริง
                </desc>
                <path className="garage-chart-grid" d="M0 30H440M0 75H440M0 120H440" />
                <path className="garage-chart-line garage-chart-line--pace" d="M0 101 C34 91 42 112 70 84 S112 49 139 73 S180 97 208 55 S249 28 281 63 S321 109 348 72 S395 46 440 22" />
                <path className="garage-chart-line garage-chart-line--heart" d="M0 120 C32 115 48 118 73 103 S112 97 137 109 S175 82 204 91 S244 120 272 101 S314 89 344 99 S390 79 440 86" />
                <path className="garage-chart-line garage-chart-line--cadence" d="M0 56 C40 60 55 44 84 55 S124 72 151 50 S195 42 221 52 S264 74 290 48 S328 38 356 47 S404 64 440 45" />
              </svg>
              <div className="garage-chart-labels" aria-label="ชนิดข้อมูลในภาพประกอบ">
                <span><i className="garage-chart-dot garage-chart-dot--pace" />pace</span>
                <span><i className="garage-chart-dot garage-chart-dot--heart" />heart rate</span>
                <span><i className="garage-chart-dot garage-chart-dot--cadence" />cadence</span>
              </div>
            </div>
            <p className="garage-readout-note">ดูสิ่งที่ Garmin FIT เก็บไว้ ก่อนค่อยถามคำถามต่อ</p>
          </section>
        </div>
      </section>

      <OverviewPlanWeeks />

      <section className="garage-section garage-inventory" aria-labelledby="inventory-title">
        <div className="garage-section-heading">
          <p className="garage-section-kicker">WHAT’S IN THE GARAGE?</p>
          <h2 id="inventory-title">หยิบใช้ทีละเรื่อง ไม่ต้องเปิดทุกอย่างพร้อมกัน</h2>
        </div>
        <div className="garage-inventory-grid">
          <article className="garage-area garage-area--runs" aria-labelledby="runs-area-title">
            <div className="garage-area-header">
              <span className="garage-area-index">01</span>
              <span className="garage-area-type">RUN DATA</span>
            </div>
            <div className="garage-area-copy">
              <h3 id="runs-area-title">เก็บข้อมูลของเราเอง ดูให้ลึกขึ้น</h3>
              <p className="garage-area-product">Garmin FIT Extractor</p>
              <p>
                นำ Original FIT หรือ ZIP จาก Garmin Connect มาอ่านกราฟและรายละเอียดกิจกรรม
                แล้วเก็บกิจกรรมพร้อม revisions ไว้กลับมาดูใน Runs
              </p>
              <ul className="garage-list">
                <li>กราฟ Pace, HR, Power และ Garmin laps</li>
                <li>เลือกกิจกรรมเพื่อส่งออก Coach JSON หรือ Full JSON</li>
                <li>ดาวน์โหลด JSON หรือ PNG ไปใช้ต่อเอง</li>
              </ul>
            </div>
            <Link className="garage-arrow-link" to="/history" search={{ offset: 0, order: "desc" }}>
              ดู Runs <span aria-hidden="true">↗</span>
            </Link>
          </article>
        </div>
      </section>

      <section className="garage-note" aria-labelledby="garage-note-title">
        <p className="garage-note-mark" aria-hidden="true">✳</p>
        <div>
          <h2 id="garage-note-title">Built from curiosity, mileage, and a lot of watch data.</h2>
          <p>
            ที่นี่ไม่ต้องรีบสรุปทุกอย่างให้เป็นคำตอบเดียว แกะข้อมูลจาก Run
            แล้วค่อยตัดสินใจด้วยข้อมูลที่มี
          </p>
        </div>
      </section>

      <section className="garage-section garage-run-detail" aria-labelledby="run-detail-title">
        <div className="garage-section-heading garage-section-heading--split">
          <div>
            <p className="garage-section-kicker">RUN DATA</p>
            <h2 id="run-detail-title">นาฬิกาเก็บอะไรไว้บ้าง?</h2>
          </div>
          <p>
            เริ่มจากสรุปที่อ่านง่าย แล้วเปิดรายละเอียดเมื่ออยากรู้ว่ากิจกรรมหนึ่งครั้งประกอบด้วยอะไรบ้าง
          </p>
        </div>
        <div className="garage-run-detail-grid">
          <div className="garage-data-register" aria-label="ตัวอย่างกลุ่มข้อมูลจาก Garmin FIT">
            <div className="garage-register-line"><span>activity</span><strong>เวลารวม · ระยะทาง · ชนิดกิจกรรม</strong></div>
            <div className="garage-register-line"><span>laps</span><strong>รายละเอียดแยกตามรอบ</strong></div>
            <div className="garage-register-line"><span>heart rate</span><strong>ค่าเฉลี่ย · ค่าสูงสุด · โซน</strong></div>
            <div className="garage-register-line"><span>running dynamics</span><strong>cadence · stride length</strong></div>
            <div className="garage-register-line"><span>environment</span><strong>elevation · temperature · calories</strong></div>
          </div>
          <div className="garage-run-detail-copy">
            <p>
              กราฟช่วยอ่าน normalized streams ส่วน Full JSON เก็บส่วนที่ decoder รองรับ
              การส่งออกเลือกกิจกรรมอย่างชัดเจนและปิดข้อมูลตำแหน่งกับตัวระบุอุปกรณ์ไว้เริ่มต้น
            </p>
            <Link className="button" to="/upload">เพิ่มข้อมูลวิ่ง</Link>
          </div>
        </div>
      </section>

      <section className="garage-section garage-ai" aria-labelledby="ai-title">
        <div className="garage-ai-copy">
          <p className="garage-section-kicker">OPTIONAL HANDOFF</p>
          <h2 id="ai-title">AI เป็นผู้ช่วยอ่านข้อมูลต่อ ไม่ใช่เจ้าของข้อมูล</h2>
          <p>
            คัดลอกหรือดาวน์โหลด Coach JSON หรือ Full JSON เฉพาะกิจกรรมที่เลือกไปใช้กับ AI ที่คุณเลือกเอง
            ไม่มีการส่งไป LLM ให้อัตโนมัติ
          </p>
        </div>
        <div className="garage-ai-register" aria-label="เครื่องมือที่ใช้ต่อจากข้อมูล Run">
          <span>YOUR RUN</span>
          <div className="garage-ai-tools">
            <span>Coach JSON</span>
            <span>Full JSON</span>
          </div>
          <Link to="/history" search={{ offset: 0, order: "desc" }}>ดู Runs ↗</Link>
        </div>
      </section>

      <footer className="garage-footer">
        <div>
          <strong>Runner’s Garage</strong>
          <span>by น้ำเน่ารันคลับ</span>
        </div>
        <p>พื้นที่ทำงานสำหรับเรื่องวิ่งที่อยากเก็บไว้ใช้จริง</p>
      </footer>
    </div>
  );
}

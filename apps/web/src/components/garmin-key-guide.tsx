import { GARMIN_KEY_URL } from "../lib/garmin-api";
import "../guides.css";
import "../forms.css";

export const GARMIN_OFFICIAL_URL = "https://developer.garmin.com/gc-developer-program/personal/personal-api";

/** How to get a Garmin Personal API key: Garmin's seven steps, the warnings beginners miss, and recovery. */
export function GarminKeyGuide() {
  return <div className="garmin-guide" data-testid="garmin-key-guide">
    <ol className="garmin-steps" data-testid="garmin-key-steps">
      <li>เปิด <a href={GARMIN_KEY_URL} target="_blank" rel="noreferrer">หน้า Personal API Key</a> บนเว็บ Garmin Connect ขณะ login อยู่</li>
      <li>กด Create Key</li>
      <li>ยอมรับเงื่อนไขของ Garmin</li>
      <li>เลือกวันหมดอายุของ key</li>
      <li>กด Create</li>
      <li>คัดลอก key ที่แสดงขึ้นมา</li>
      <li>กด Done แล้วกลับมาวางที่นี่ในช่อง Personal API key ด้านล่าง</li>
    </ol>
    <ul className="garmin-guide-warnings">
      <li><strong>key สร้างบนเว็บ Garmin Connect เท่านั้น ไม่ใช่ในแอป</strong> เปิดด้วยเบราว์เซอร์บนมือถือก็ได้</li>
      <li><strong>key แสดงครั้งเดียว</strong> คัดลอกไว้ก่อนกด Done</li>
      <li><strong>วันหมดอายุที่เลือกที่ Garmin ควรตรงกับที่เลือกในแอป</strong> เพื่อให้เราเตือนก่อน key หมดอายุได้ถูกต้อง</li>
    </ul>
    <div className="garmin-guide-help">
      <h4>ถ้าใช้ไม่ได้</h4>
      <ul>
        <li>key ถูกปฏิเสธ: ตรวจว่าคัดลอกครบและไม่มีช่องว่างเกิน</li>
        <li>key หมดอายุ: สร้าง key ใหม่ แล้วเปลี่ยน key ที่นี่</li>
        <li>ลืมคัดลอก: Garmin ไม่แสดง key ซ้ำ ให้สร้าง key ใหม่</li>
      </ul>
      <p><a className="tap-row" href={GARMIN_OFFICIAL_URL} target="_blank" rel="noreferrer">หน้าทางการของ Garmin (Personal API)</a></p>
    </div>
  </div>;
}

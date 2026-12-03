import { Link } from "@tanstack/react-router";
import { startGoogleLogin } from "../lib/api";
import { Scene } from "./scene";
import "../auth.css";

interface SignInScreenProps {
  authError?: boolean;
  eyebrow?: string;
  title?: string;
  description?: string;
}

export function SignInScreen({
  authError = false,
  eyebrow = "RUNS / ข้อมูลการวิ่ง",
  title = "เปิดข้อมูลวิ่งของคุณ",
  description = "เข้าสู่ระบบเพื่อเพิ่มข้อมูลวิ่งและกลับไปดูข้อมูลที่บันทึกไว้",
}: SignInScreenProps) {
  return (
    <div className="auth-shell">
      <Scene kind="landing" />
      <div className="auth-gate">
        <div className="auth-context">
          <p className="auth-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <section className="card auth-card" data-tone="pink" aria-labelledby="auth-card-title">
          <div className="auth-card-brand">
            <img className="brand-mark" src="/favicon.png" alt="" width="32" height="32" />
            <div>
              <p className="auth-brand-byline">by น้ำเน่ารันคลับ</p>
              <span className="auth-card-product">Runner’s Garage</span>
            </div>
          </div>
          <h2 id="auth-card-title">เข้าสู่ระบบเพื่อไปต่อ</h2>
          <p className="auth-card-description">ใช้ Google เพื่อเข้าถึงข้อมูล Runs ของคุณ</p>
          {authError ? (
            <p className="error" role="alert">
              <span>เข้าสู่ระบบด้วย Google ไม่สำเร็จ ลองใหม่อีกครั้ง</span>
            </p>
          ) : null}
          <div className="auth-actions">
            <button type="button" onClick={startGoogleLogin}>
              เข้าสู่ระบบด้วย Google
            </button>
            <Link className="button quiet" to="/">
              กลับหน้าหลัก
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}

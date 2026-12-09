import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { startGoogleLogin } from "../lib/api";
import { ConsentCheckbox } from "./consent-checkbox";
import { Landscape } from "./landscape";
import { LargeTitle } from "./large-title";
import { NavBar } from "./nav-bar";
import "../auth.css";

interface SignInScreenProps {
  authError?: boolean;
  /** OAuth login handoff token: the callback resumes the client authorization with it. */
  continueToken?: string;
  eyebrow?: string;
  title?: string;
  description?: string;
}

export function SignInScreen({
  authError = false,
  continueToken,
  eyebrow = "RUNS / ข้อมูลการวิ่ง",
  title = "เปิดข้อมูลวิ่งของคุณ",
  description = "เข้าสู่ระบบเพื่อเพิ่มข้อมูลวิ่งและกลับไปดูข้อมูลที่บันทึกไว้",
}: SignInScreenProps) {
  const [consented, setConsented] = useState(false);
  return (
    <div className="auth-shell">
      <NavBar title="เข้าสู่ระบบ" />
      <Landscape />
      <div className="auth-body">
        <LargeTitle title={title} eyebrow={eyebrow} subtitle={description} trailing={null} />
        {authError ? (
          <p className="error" role="alert">
            <span>เข้าสู่ระบบด้วย Google ไม่สำเร็จ ลองใหม่อีกครั้ง</span>
          </p>
        ) : null}
        <ConsentCheckbox checked={consented} onChange={setConsented} />
        <div className="auth-actions">
          <button type="button" disabled={!consented} onClick={() => startGoogleLogin(continueToken)}>
            เข้าสู่ระบบด้วย Google
          </button>
          <Link className="button quiet" to="/">
            กลับหน้าหลัก
          </Link>
        </div>
      </div>
    </div>
  );
}

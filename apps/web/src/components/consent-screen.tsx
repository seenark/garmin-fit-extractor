import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { acceptPrivacy, ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { ConsentCheckbox } from "./consent-checkbox";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { Landscape } from "./landscape";
import { LargeTitle } from "./large-title";
import { NavBar } from "./nav-bar";
import "../auth.css";

/** Shown instead of the app while the account has not accepted the current Privacy Policy. Sign out is the nav bar's trailing action. */
export function ConsentScreen({ email }: { email: string }) {
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  async function accept() {
    setAccepting(true);
    setError(null);
    try {
      await acceptPrivacy();
      await router.invalidate();
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกการยอมรับไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setAccepting(false);
    }
  }
  return (
    <div className="auth-shell">
      <NavBar title="นโยบายความเป็นส่วนตัว" />
      <Landscape />
      <div className="auth-body" data-testid="privacy-consent">
        <LargeTitle
          title="นโยบายความเป็นส่วนตัว"
          subtitle="การใช้บริการต้องยอมรับนโยบายความเป็นส่วนตัวทั้งฉบับ หากไม่ยอมรับ คุณสามารถออกจากระบบหรือลบบัญชีได้"
          trailing={null}
        />
        {error ? <p className="error" role="alert"><span>{error}</span></p> : null}
        <ConsentCheckbox checked={checked} onChange={setChecked} />
        <div className="auth-actions">
          <button type="button" disabled={!checked || accepting} aria-busy={accepting} onClick={() => void accept()}>
            ยอมรับและใช้งานต่อ
          </button>
          <button className="button danger" type="button" onClick={() => setDeleting(true)}>
            ลบบัญชี
          </button>
        </div>
      </div>
      {deleting ? <DeleteAccountDialog email={email} onCancel={() => setDeleting(false)} /> : null}
    </div>
  );
}

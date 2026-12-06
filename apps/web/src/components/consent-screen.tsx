import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { acceptPrivacy, ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useSignOut } from "../lib/sign-out";
import { ConsentCheckbox } from "./consent-checkbox";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { Scene } from "./scene";
import "../auth.css";

/** Shown instead of the app while the account has not accepted the current Privacy Policy. */
export function ConsentScreen({ email }: { email: string }) {
  const router = useRouter();
  const { busy: signingOut, signOut } = useSignOut();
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
    <div className="auth-shell" data-account-status>
      <Scene kind="landing" />
      <section className="card auth-card" data-tone="pink" aria-labelledby="consent-title" data-testid="privacy-consent">
        <h1 id="consent-title">นโยบายความเป็นส่วนตัว</h1>
        <p className="auth-card-description">
          การใช้บริการต้องยอมรับนโยบายความเป็นส่วนตัวทั้งฉบับ หากไม่ยอมรับ คุณสามารถออกจากระบบหรือลบบัญชีได้
        </p>
        {error ? <p className="error" role="alert"><span>{error}</span></p> : null}
        <ConsentCheckbox checked={checked} onChange={setChecked} />
        <div className="auth-actions">
          <button type="button" disabled={!checked || accepting} aria-busy={accepting} onClick={() => void accept()}>
            ยอมรับและใช้งานต่อ
          </button>
          <button className="button quiet" type="button" disabled={signingOut} onClick={() => void signOut()}>
            ออกจากระบบ
          </button>
          <button className="button quiet" type="button" onClick={() => setDeleting(true)}>
            ลบบัญชี
          </button>
        </div>
      </section>
      {deleting ? <DeleteAccountDialog email={email} onCancel={() => setDeleting(false)} /> : null}
    </div>
  );
}

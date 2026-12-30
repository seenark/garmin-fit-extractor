import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError, deleteAccount } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { clearApiCache } from "../lib/offline";
import { ConfirmDeleteDialog } from "./confirm-delete-dialog";

/** Asks for the account email, deletes the account and all its data, then returns to sign-in. */
export function DeleteAccountDialog({ email, onCancel }: { email: string; onCancel: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(email);
      await clearApiCache();
      await router.invalidate();
      await router.navigate({ to: "/sign-in", search: {} });
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "ลบบัญชีไม่สำเร็จ ลองใหม่อีกครั้ง");
      setBusy(false);
    }
  }
  return (
    <ConfirmDeleteDialog
      title="ลบบัญชี"
      description={`ข้อมูลทั้งหมดของคุณ (การวิ่ง แผนซ้อม การแข่งและไฟล์ที่อัปโหลด ตู้เหรียญ คีย์ Garmin และการเชื่อมต่อ AI) จะถูกลบถาวรและกู้คืนไม่ได้ การลบบัญชีคือการถอนความยินยอม เราจะเก็บบันทึกการลบ (อีเมลและเวลา) ไว้เป็นหลักฐานว่าลบแล้ว${error ? ` — ${error}` : ""}`}
      confirmLabel="ลบบัญชีถาวร"
      confirmationPhrase={email}
      confirmationPrompt={`พิมพ์อีเมล ${email} เพื่อยืนยัน`}
      busy={busy}
      onConfirm={() => void confirm()}
      onCancel={onCancel}
    />
  );
}

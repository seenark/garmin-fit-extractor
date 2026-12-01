import { useEffect, useState } from "react";
import "../guides.css";

type State = "idle" | "copied" | "failed";

/** Text in a box with a Copy button; says "คัดลอกแล้ว" only after the clipboard accepted it. */
export function CopyBlock({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<State>("idle");
  const [copies, setCopies] = useState(0);
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(timer);
  }, [state, copies]);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setState("copied"); }
    catch { setState("failed"); }
    finally { setCopies((n) => n + 1); }
  }
  return <div className="copy-block" data-copy-block>
    <p className="copy-block-label">{label}</p>
    <pre className="copy-block-text" tabIndex={0}>{text}</pre>
    <div className="copy-block-actions">
      <button type="button" className="secondary" aria-label={`คัดลอก${label}`} onClick={() => void copy()}>คัดลอก</button>
      <span aria-live="polite" className={state === "failed" ? "error" : "muted"}>
        {state === "copied" ? "คัดลอกแล้ว" : state === "failed" ? "คัดลอกไม่สำเร็จ ลองเลือกข้อความด้านบนแล้วคัดลอกเอง" : ""}
      </span>
    </div>
  </div>;
}

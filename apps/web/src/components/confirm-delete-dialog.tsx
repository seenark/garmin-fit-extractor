import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useOffline } from "../lib/offline";
import "../alert.css";

interface ConfirmDeleteDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  confirmationPhrase?: string;
  confirmationPrompt?: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDeleteDialog({
  title,
  description,
  confirmLabel,
  confirmationPhrase,
  confirmationPrompt,
  busy,
  onConfirm,
  onCancel,
}: ConfirmDeleteDialogProps) {
  const [confirmation, setConfirmation] = useState("");
  const { offline, reason } = useOffline();
  const requiresConfirmation = Boolean(confirmationPhrase);

  useEffect(() => {
    setConfirmation("");
  }, [confirmationPhrase, title]);

  const canConfirm = !confirmationPhrase || confirmation.trim().toLowerCase() === confirmationPhrase.trim().toLowerCase();

  // In the body, like Sheet, so it stays usable when it opens over a sheet that made the app inert.
  // An iOS alert: centred title and message, then full-width rows split by hairlines, the destructive one in red.
  return createPortal(
    <div className="alert-backdrop" data-testid="confirm-delete" onKeyDown={event => { if (event.key === "Escape" && !busy) onCancel(); }}>
      <section
        className="alert"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        aria-describedby="confirm-delete-description"
      >
        <div className="alert-text">
          <h2 id="confirm-delete-title">{title}</h2>
          <p id="confirm-delete-description">{description}</p>
          {confirmationPhrase ? (
            <label className="alert-confirmation" htmlFor="delete-confirmation">
              {confirmationPrompt ?? `พิมพ์ ${confirmationPhrase} เพื่อยืนยัน`}
              <input
                id="delete-confirmation"
                autoComplete="off"
                autoFocus
                disabled={busy}
                onChange={(event) => setConfirmation(event.target.value)}
                value={confirmation}
              />
            </label>
          ) : null}
        </div>
        <div className="alert-actions">
          <button
            className="danger"
            type="button"
            disabled={busy || offline || (requiresConfirmation && !canConfirm)}
            title={reason}
            aria-busy={busy}
            onClick={onConfirm}
          >
            {busy ? "กำลังลบ…" : confirmLabel}
          </button>
          <button
            autoFocus={!requiresConfirmation}
            className="cancel"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            ยกเลิก
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

import { useEffect, useReducer, useState, type ReactNode } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { datePlus, openGarminSheet, startGarminSync } from "../lib/garmin-api";
import { useOffline } from "../lib/offline";
import { cooldownEnd, deriveSyncState, syncButtonView, type SyncButtonState } from "../lib/sync-state";
import { openBackfillSheet } from "./backfill-sheet";
import { useGarminConnection, useLatestSync } from "./garmin-sync";
import "../garmin.css";

const TICK_MS = 30_000;
const MAX_TIMEOUT = 2 ** 31 - 1;

/** Re-renders every 30 s (the "ล่าสุด x นาทีที่แล้ว" hint) and exactly when a cooldown ends. */
function useClock(deadline: number | null) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { const id = window.setInterval(tick, TICK_MS); return () => window.clearInterval(id); }, []);
  const waiting = deadline !== null && Date.now() < deadline;
  useEffect(() => {
    if (deadline === null || !waiting) return;
    const id = window.setTimeout(tick, Math.min(deadline - Date.now() + 1, MAX_TIMEOUT));
    return () => window.clearTimeout(id);
  }, [waiting, deadline]);
  return Date.now();
}

/** The one way to start an incremental sync (the button and pull-to-refresh): posts it and publishes the job to the shared store. */
export async function startIncrementalSync(setLatest: ReturnType<typeof useLatestSync>["setLatest"]) {
  const job = await startGarminSync("incremental");
  setLatest(current => ({ lastSuccessSyncAt: current?.lastSuccessSyncAt ?? null, nextIncrementalAt: current?.nextIncrementalAt ?? null, job }));
}

const GLYPHS: Record<"sync" | "connect" | "backfill", ReactNode> = {
  sync: <><path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9" /><path d="M18.5 3v4.2h-4.2M5.5 21v-4.2h4.2" /></>,
  connect: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  backfill: <><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5" /><path d="M3.5 3.8v4.7h4.7" /><path d="M12 8v4.5l3 1.8" /></>,
};
const glyphOf = (state: SyncButtonState) => state.kind === "connect" ? "connect" : state.kind === "cooldown" ? "backfill" : "sync";

/**
 * The one Garmin sync button (Runs and Home): connect, sync now, running, or backfill during the 5-minute cooldown.
 * `testId` names the button; the hint line is `${testId}-last`. `icon` draws it as a nav-bar icon: the state shows as a glyph
 * (spinning while it runs) and the label and hint stay in the button for screen readers.
 */
export function GarminSyncButton({ testId, icon = false }: { testId: string; icon?: boolean }) {
  const connection = useGarminConnection();
  const { latest, setLatest, active } = useLatestSync();
  const { offline, reason } = useOffline();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useClock(cooldownEnd(latest));
  const state = deriveSyncState(connection, latest, now);
  const { label, hint } = syncButtonView(state, now);
  const busy = state.kind === "running" || starting;
  const needsNetwork = state.kind === "ready" || state.kind === "cooldown";

  async function press() {
    if (state.kind === "connect" || state.kind === "manage-key") { openGarminSheet(); return; }
    if (state.kind === "cooldown") { openBackfillSheet({ day: datePlus(0) }); return; }
    setError(null); setStarting(true);
    try {
      await startIncrementalSync(setLatest);
    } catch (cause) {
      setError(cause instanceof ApiError ? formatApiError(cause) : "เริ่มซิงก์ไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally { setStarting(false); }
  }

  if (icon) return <div className="garmin-sync-control" data-form="icon">
    <button type="button" className="quiet garmin-sync-icon" data-testid={testId} data-state={state.kind}
      disabled={busy || state.kind === "loading" || (needsNetwork && offline)} title={needsNetwork ? reason : undefined} aria-busy={busy || active} onClick={() => void press()}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{GLYPHS[glyphOf(state)]}</svg>
      <span className="sr-text">{label}</span>
      <small className="sr-text" data-testid={`${testId}-last`}>{hint}</small>
    </button>
    {error ? <p className="error garmin-sync-toast" role="alert">{error}</p> : null}
  </div>;

  return <div className="garmin-sync-control">
    <button type="button" className="secondary garmin-sync-button" data-testid={testId} data-state={state.kind}
      disabled={busy || state.kind === "loading" || (needsNetwork && offline)} title={needsNetwork ? reason : undefined} aria-busy={busy || active} onClick={() => void press()}>
      <span>{label}</span>
      <small data-testid={`${testId}-last`}>{hint}</small>
    </button>
    {error ? <p className="error" role="alert">{error}</p> : null}
  </div>;
}

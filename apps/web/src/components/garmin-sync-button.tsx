import { useEffect, useReducer, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { datePlus, openGarminSheet, startGarminSync } from "../lib/garmin-api";
import { useOffline } from "../lib/offline";
import { cooldownEnd, deriveSyncState, syncButtonView } from "../lib/sync-state";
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

/**
 * The one Garmin sync button (Runs and Home): connect, sync now, running, or backfill during the 5-minute cooldown.
 * `testId` names the button; the hint line is `${testId}-last`.
 */
export function GarminSyncButton({ testId }: { testId: string }) {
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

  return <div className="garmin-sync-control">
    <button type="button" className="secondary garmin-sync-button" data-testid={testId} data-state={state.kind}
      disabled={busy || state.kind === "loading" || (needsNetwork && offline)} title={needsNetwork ? reason : undefined} aria-busy={busy || active} onClick={() => void press()}>
      <span>{label}</span>
      <small data-testid={`${testId}-last`}>{hint}</small>
    </button>
    {error ? <p className="error" role="alert">{error}</p> : null}
  </div>;
}

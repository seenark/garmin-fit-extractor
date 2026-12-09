//! Auto-matching of Run Planned Workouts to Run Activities of the same local date.
//!
//! Idempotent: safe to call after any import, delete, or workout write.
//! Manual matches (including a manual "no match") are never touched by auto-matching.
use sqlx::PgConnection;

pub async fn reconcile(conn: &mut PgConnection, owner: &str) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('plan-match:'||$1,0))")
        .bind(owner)
        .execute(&mut *conn)
        .await?;
    // Drop matches that no longer hold: non-Run workouts, and Auto matches whose activity
    // vanished or whose date moved.
    sqlx::query("UPDATE planned_workouts SET matched_run_activity_id=NULL,match_source='None',updated_at=now() WHERE owner_id=$1 AND ((kind<>'Run' AND match_source<>'None') OR (match_source='Auto' AND NOT EXISTS(SELECT 1 FROM runs_activities a WHERE a.id=matched_run_activity_id AND a.owner_id=planned_workouts.owner_id AND a.local_date=planned_workouts.date)))")
        .bind(owner).execute(&mut *conn).await?;
    // Per date, pair unmatched workouts (creation order) with free activities (start order).
    sqlx::query("WITH w AS (SELECT id,date,row_number() OVER (PARTITION BY date ORDER BY created_at,id) rn FROM planned_workouts WHERE owner_id=$1 AND kind='Run' AND match_source='None'),
        a AS (SELECT id,local_date,row_number() OVER (PARTITION BY local_date ORDER BY start_order,id) rn FROM runs_activities r WHERE owner_id=$1 AND NOT EXISTS(SELECT 1 FROM planned_workouts p WHERE p.matched_run_activity_id=r.id) AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=r.id))
        UPDATE planned_workouts p SET matched_run_activity_id=a.id,match_source='Auto',updated_at=now() FROM w JOIN a ON a.local_date=w.date AND a.rn=w.rn WHERE p.id=w.id")
        .bind(owner).execute(&mut *conn).await?;
    crate::shoe_auto::on_match_changed(conn, owner).await
}

//! Auto Shoe Usage: a whole-activity usage from the Default Shoe (the effective Run Type, else general).
//! Only activities imported by a Garmin Sync are eligible (`auto_shoe_match` set); Manual usages are never touched.
use sqlx::PgConnection;

/// The effective Run Type of activity `a`: its own, else the matched Planned Workout's.
pub const EFFECTIVE_TYPE: &str = "COALESCE(a.run_type_id,(SELECT p.run_type_id FROM planned_workouts p WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1))";

/// The state Auto Shoe Usage was chosen for as a comparable key: matched workout id and the effective Run Type ('' = neither).
const MATCH_KEY: &str = "CASE WHEN NOT EXISTS(SELECT 1 FROM planned_workouts p WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id) AND a.run_type_id IS NULL THEN '' ELSE COALESCE((SELECT p.id FROM planned_workouts p WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1),'')||':'||COALESCE(EFFECTIVE_TYPE,'') END";

fn match_key() -> String {
    MATCH_KEY.replace("EFFECTIVE_TYPE", EFFECTIVE_TYPE)
}

/// Marks a freshly synced activity eligible and gives it a default shoe if it has no usage yet.
pub async fn on_sync_import(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE runs_activities a SET auto_shoe_match={} WHERE id=$1 AND owner_id=$2",
        match_key()
    )))
    .bind(activity)
    .bind(owner)
    .execute(&mut *conn)
    .await?;
    let has_usage: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM shoe_usages WHERE activity_id=$1)")
            .bind(activity)
            .fetch_one(&mut *conn)
            .await?;
    if has_usage {
        return Ok(());
    }
    assign(conn, owner, activity).await
}

/// After plan matching or a Run Type change: eligible activities whose key changed get their Auto usage recomputed,
/// unless the runner wrote usages (any Manual write, even clearing, sets auto_shoe_match NULL).
pub async fn on_match_changed(conn: &mut PgConnection, owner: &str) -> Result<(), sqlx::Error> {
    let changed: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT a.id, {key} AS key FROM runs_activities a WHERE a.owner_id=$1 AND a.auto_shoe_match IS NOT NULL AND a.auto_shoe_match <> {key}",
        key = match_key()
    )))
    .bind(owner)
    .fetch_all(&mut *conn)
    .await?;
    for (activity, key) in changed {
        sqlx::query("UPDATE runs_activities SET auto_shoe_match=$2 WHERE id=$1")
            .bind(&activity)
            .bind(&key)
            .execute(&mut *conn)
            .await?;
        let manual: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM shoe_usages WHERE activity_id=$1 AND source='Manual')",
        )
        .bind(&activity)
        .fetch_one(&mut *conn)
        .await?;
        if !manual {
            sqlx::query("DELETE FROM shoe_usages WHERE activity_id=$1")
                .bind(&activity)
                .execute(&mut *conn)
                .await?;
            assign(conn, owner, &activity).await?;
        }
    }
    Ok(())
}

async fn assign(conn: &mut PgConnection, owner: &str, activity: &str) -> Result<(), sqlx::Error> {
    // Retiring a shoe deletes its default rows, so any default row is usable.
    sqlx::query(
        "INSERT INTO shoe_usages(owner_id,activity_id,shoe_id,distance_meters,source) \
         SELECT $1,$2,d.shoe_id,NULL,'Auto' FROM default_shoes d \
         WHERE d.owner_id=$1 AND (d.run_type_id IS NULL OR d.run_type_id = \
           (SELECT COALESCE(a.run_type_id,(SELECT p.run_type_id FROM planned_workouts p WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1)) FROM runs_activities a WHERE a.owner_id=$1 AND a.id=$2)) \
         ORDER BY d.run_type_id IS NULL LIMIT 1 ON CONFLICT DO NOTHING",
    )
    .bind(owner)
    .bind(activity)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

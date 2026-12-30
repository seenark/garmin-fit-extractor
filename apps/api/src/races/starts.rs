//! Where a Race Distance starts, learned from the runs their owners confirmed. Never part of any answer.
use super::database;
use crate::{
    auth::{PRIVACY_VERSION, TEST_ACCOUNT_ID},
    error::ApiError,
    routes::race_name::stored_start,
};
use sqlx::Row;
use std::collections::HashMap;

/// The median latitude and longitude of the confirmed runs of each distance; distances without one are absent.
pub async fn known(
    conn: &mut sqlx::PgConnection,
    distance_ids: &[String],
) -> Result<HashMap<String, (f64, f64)>, ApiError> {
    let rows = sqlx::query(
        "SELECT e.distance_id, (a.summary_projection->'routeShape'->'points'->0)::text AS point, (a.summary_projection->'frame')::text AS frame \
         FROM race_entries e \
         JOIN users u ON u.id=e.owner_id AND u.status='Approved' AND u.privacy_version=$2 AND u.id<>$3 \
         JOIN runs_activities a ON a.id=e.activity_id AND a.owner_id=e.owner_id \
         WHERE e.distance_id = ANY($1) AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id)",
    )
    .bind(distance_ids)
    .bind(PRIVACY_VERSION)
    .bind(TEST_ACCOUNT_ID.to_string())
    .fetch_all(conn)
    .await
    .map_err(database)?;
    let mut points: HashMap<String, (Vec<f64>, Vec<f64>)> = HashMap::new();
    for row in &rows {
        let start = stored_start(
            row.try_get("point").map_err(database)?,
            row.try_get("frame").map_err(database)?,
        );
        if let Some((lat, lon)) = start {
            let of = points
                .entry(row.try_get("distance_id").map_err(database)?)
                .or_default();
            of.0.push(lat);
            of.1.push(lon);
        }
    }
    Ok(points
        .into_iter()
        .map(|(id, (lat, lon))| (id, (median(lat), median(lon))))
        .collect())
}

/// Of at least one value.
fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len() % 2 == 1 {
        values[middle]
    } else {
        (values[middle - 1] + values[middle]) / 2.0
    }
}

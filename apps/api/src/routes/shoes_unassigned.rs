use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{Json, Router, extract::State, http::Uri, routing::get};
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/shoes/unassigned", get(list))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

fn pagination(uri: &Uri) -> Result<(i64, i64), ApiError> {
    let (mut limit, mut offset) = (50, 0);
    for (key, value) in url::form_urlencoded::parse(uri.query().unwrap_or("").as_bytes()) {
        match key.as_ref() {
            "limit" => limit = value.parse().map_err(|_| ApiError::invalid_pagination())?,
            "offset" => offset = value.parse().map_err(|_| ApiError::invalid_pagination())?,
            _ => return Err(ApiError::invalid_pagination()),
        }
    }
    if !(1..=100).contains(&limit) || offset < 0 {
        return Err(ApiError::invalid_pagination());
    }
    Ok((limit, offset))
}

/// Shoe Usages (shoeId, displayName, distanceMeters, source) of the given activities, keyed by activity id.
pub async fn usages_by_activity(
    pool: &sqlx::PgPool,
    owner: &str,
    ids: &[String],
) -> Result<HashMap<String, Vec<Value>>, ApiError> {
    let rows = sqlx::query("SELECT u.activity_id, s.id, COALESCE(s.nickname, s.brand||' '||s.model) AS name, u.distance_meters, u.source FROM shoe_usages u JOIN shoes s ON s.id=u.shoe_id WHERE u.owner_id=$1 AND u.activity_id=ANY($2) ORDER BY u.created_at, s.id")
        .bind(owner).bind(ids).fetch_all(pool).await.map_err(database)?;
    let mut map: HashMap<String, Vec<Value>> = HashMap::new();
    for r in &rows {
        map.entry(r.get("activity_id")).or_default().push(json!({
            "shoeId": r.get::<String, _>("id"),
            "displayName": r.get::<String, _>("name"),
            "distanceMeters": r.get::<Option<f64>, _>("distance_meters"),
            "source": r.get::<String, _>("source"),
        }));
    }
    Ok(map)
}

/// Activities with no Shoe Usage at all (partial usages are excluded), newest first.
async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    uri: Uri,
) -> Result<Json<Value>, ApiError> {
    let (limit, offset) = pagination(&uri)?;
    let owner = user_id.to_string();
    let unassigned = "FROM runs_activities a WHERE a.owner_id=$1 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) AND NOT EXISTS(SELECT 1 FROM shoe_usages u WHERE u.owner_id=a.owner_id AND u.activity_id=a.id)";
    let total: i64 =
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) {unassigned}")))
            .bind(&owner)
            .fetch_one(&state.db)
            .await
            .map_err(database)?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT a.id, a.start_time, a.summary::text {unassigned} ORDER BY a.start_order DESC NULLS LAST, a.id DESC LIMIT $2 OFFSET $3"
    )))
    .bind(&owner)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(database)?;
    let items = rows
        .iter()
        .map(|r| {
            let summary: String = r.try_get("summary").map_err(database)?;
            let summary =
                serde_json::from_str::<Value>(&summary).map_err(|_| ApiError::database_error())?;
            Ok(json!({
                "id": r.try_get::<String, _>("id").map_err(database)?,
                "startTime": r.try_get::<Option<String>, _>("start_time").map_err(database)?,
                "summary": crate::runs::view::without_references(summary),
                "shoeUsages": [],
            }))
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok(Json(
        json!({"items": items, "total": total, "limit": limit, "offset": offset}),
    ))
}

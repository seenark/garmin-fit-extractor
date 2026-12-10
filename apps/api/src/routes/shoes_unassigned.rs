use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{Json, Router, extract::State, http::Uri, routing::get};
use serde_json::{Value, json};
use sqlx::Row;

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

/// Activities with no Shoe Usage at all (partial usages are excluded), newest first.
async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    uri: Uri,
) -> Result<Json<Value>, ApiError> {
    let (limit, offset) = super::runs::parse_pagination(&uri, |_, _| false)?;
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
    let mut items = rows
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
    super::runs::add_run_icons(&state.db, &owner, &mut items).await?;
    Ok(Json(
        json!({"items": items, "total": total, "limit": limit, "offset": offset}),
    ))
}

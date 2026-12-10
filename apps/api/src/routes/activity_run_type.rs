//! A Run Activity's own Run Type: the runner (source user) or an AI on the runner's behalf (source ai) sets it.
//! The effective Run Type is the own one, else the matched Planned Workout's, else none.
use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::put,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::HashMap;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/runs/{id}/run-type", put(set))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}
fn invalid() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "INVALID_RUN_TYPE",
        "Request body must be {\"runTypeId\": string | null}.",
    )
}
fn type_not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Run Type was not found.",
    )
}

/// Who set an activity's own Run Type.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Source {
    User,
    Ai,
}
impl Source {
    fn key(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Ai => "ai",
        }
    }
}

/// The effective Run Type of an activity: id, name and where it came from (user, ai or plan).
pub struct Effective {
    pub id: String,
    pub name: String,
    pub pattern: String,
    pub color: String,
    pub source: String,
}
impl Effective {
    /// Writes runType, runTypeId, runTypePattern, runTypeColor and runTypeSource (null when none) onto a JSON object.
    pub fn write(target: &mut Value, found: Option<&Self>) {
        target["runType"] = json!(found.map(|e| &e.name));
        target["runTypeId"] = json!(found.map(|e| &e.id));
        target["runTypePattern"] = json!(found.map(|e| &e.pattern));
        target["runTypeColor"] = json!(found.map(|e| &e.color));
        target["runTypeSource"] = json!(found.map(|e| &e.source));
    }
}

/// Effective Run Types of the owner's activities `ids`; activities with none are absent.
pub async fn effective_for(
    pool: &sqlx::PgPool,
    owner: &str,
    ids: &[String],
) -> Result<HashMap<String, Effective>, ApiError> {
    let rows = sqlx::query("SELECT a.id, COALESCE(own.id,pt.id) AS type_id, COALESCE(own.name,pt.name) AS name, COALESCE(own.pattern,pt.pattern) AS pattern, COALESCE(own.color,pt.color) AS color, CASE WHEN own.id IS NOT NULL THEN a.run_type_source ELSE 'plan' END AS source FROM runs_activities a LEFT JOIN run_types own ON own.id=a.run_type_id AND own.owner_id=a.owner_id LEFT JOIN LATERAL (SELECT rt.id,rt.name,rt.pattern,rt.color FROM planned_workouts p JOIN run_types rt ON rt.id=p.run_type_id AND rt.owner_id=p.owner_id WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1) pt ON true WHERE a.owner_id=$1 AND a.id = ANY($2) AND COALESCE(own.id,pt.id) IS NOT NULL")
        .bind(owner).bind(ids).fetch_all(pool).await.map_err(database)?;
    rows.iter()
        .map(|row| {
            Ok((
                row.try_get("id").map_err(database)?,
                Effective {
                    id: row.try_get("type_id").map_err(database)?,
                    name: row.try_get("name").map_err(database)?,
                    pattern: row.try_get("pattern").map_err(database)?,
                    color: row.try_get("color").map_err(database)?,
                    source: row.try_get("source").map_err(database)?,
                },
            ))
        })
        .collect()
}

/// Sets (`Some`) or clears (`None`) the activity's own Run Type and re-derives Auto Shoe Usage under its
/// usual rules (Manual Shoe Usage is never touched). Both ids must belong to `owner`. The caller owns the transaction.
pub async fn set_in(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    activity: &str,
    run_type_id: Option<&str>,
    source: Source,
) -> Result<(), ApiError> {
    if let Some(run_type) = run_type_id {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM run_types WHERE owner_id=$1 AND id=$2)",
        )
        .bind(owner)
        .bind(run_type)
        .fetch_one(&mut *conn)
        .await
        .map_err(database)?;
        if !exists {
            return Err(type_not_found());
        }
    }
    let updated = sqlx::query("UPDATE runs_activities SET run_type_id=$3, run_type_source=$4 WHERE owner_id=$1 AND id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=runs_activities.id)")
        .bind(owner)
        .bind(activity)
        .bind(run_type_id)
        .bind(run_type_id.map(|_| source.key()))
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::not_found());
    }
    crate::shoe_auto::on_match_changed(conn, owner)
        .await
        .map_err(database)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Body {
    run_type_id: Option<String>,
}

async fn set(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
    payload: Result<Json<Body>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let activity = Uuid::parse_str(&activity)
        .map_err(|_| ApiError::not_found())?
        .to_string();
    let Json(Body { run_type_id }) = payload.map_err(|_| invalid())?;
    let run_type_id = run_type_id
        .map(|id| Uuid::parse_str(&id).map(|u| u.to_string()))
        .transpose()
        .map_err(|_| type_not_found())?;
    let owner = user_id.to_string();
    let mut tx = state.db.begin().await.map_err(database)?;
    set_in(
        &mut tx,
        &owner,
        &activity,
        run_type_id.as_deref(),
        Source::User,
    )
    .await?;
    tx.commit().await.map_err(database)?;
    let effective = effective_for(&state.db, &owner, std::slice::from_ref(&activity)).await?;
    let mut result = json!({});
    Effective::write(&mut result, effective.get(&activity));
    Ok(Json(result))
}

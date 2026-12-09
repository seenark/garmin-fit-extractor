use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/shoe-defaults", get(list).put(set))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

/// `{ "general": shoeId|null, "runTypes": { runTypeId: shoeId } }`.
pub async fn list_in(pool: &sqlx::PgPool, owner: &str) -> Result<Value, ApiError> {
    let rows = sqlx::query("SELECT run_type_id, shoe_id FROM default_shoes WHERE owner_id=$1")
        .bind(owner)
        .fetch_all(pool)
        .await
        .map_err(database)?;
    let mut general = Value::Null;
    let mut run_types = serde_json::Map::new();
    for row in rows {
        let shoe: String = row.get("shoe_id");
        match row.get::<Option<String>, _>("run_type_id") {
            Some(run_type) => {
                run_types.insert(run_type, json!(shoe));
            }
            None => general = json!(shoe),
        }
    }
    Ok(json!({ "general": general, "runTypes": run_types }))
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(list_in(&state.db, &user_id.to_string()).await?))
}

/// runTypeId null = the general default; shoeId null clears it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct SetBody {
    run_type_id: Option<String>,
    shoe_id: Option<String>,
}

async fn set(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<SetBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(b) = payload.map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_SHOE_DEFAULT",
            "Request body is not valid for a default shoe.",
        )
    })?;
    let mut tx = state.db.begin().await.map_err(database)?;
    write_default(
        &mut tx,
        &user_id.to_string(),
        b.run_type_id.as_deref(),
        b.shoe_id.as_deref(),
    )
    .await?;
    tx.commit().await.map_err(database)?;
    Ok(Json(
        json!({ "runTypeId": b.run_type_id, "shoeId": b.shoe_id }),
    ))
}

/// Sets (or with `shoe_id` None clears) the default for one Run Type id, or the general default when
/// `run_type_id` is None. A Retired Shoe cannot be a default. The caller owns the transaction.
pub async fn write_default(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    run_type_id: Option<&str>,
    shoe_id: Option<&str>,
) -> Result<(), ApiError> {
    if let Some(run_type) = run_type_id {
        let known: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM run_types WHERE id=$1 AND owner_id=$2)",
        )
        .bind(run_type)
        .bind(owner)
        .fetch_one(&mut *conn)
        .await
        .map_err(database)?;
        if !known {
            return Err(ApiError::new(
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
                "Run Type was not found.",
            ));
        }
    }
    sqlx::query(
        "DELETE FROM default_shoes WHERE owner_id=$1 AND run_type_id IS NOT DISTINCT FROM $2",
    )
    .bind(owner)
    .bind(run_type_id)
    .execute(&mut *conn)
    .await
    .map_err(database)?;
    if let Some(shoe) = shoe_id {
        // A Retired Shoe cannot be a default; an unknown or foreign shoe is simply not found.
        let state_of: Option<bool> = sqlx::query_scalar(
            "SELECT retired_at IS NOT NULL FROM shoes WHERE id=$1 AND owner_id=$2",
        )
        .bind(shoe)
        .bind(owner)
        .fetch_optional(&mut *conn)
        .await
        .map_err(database)?;
        match state_of {
            None => {
                return Err(ApiError::new(
                    StatusCode::NOT_FOUND,
                    "NOT_FOUND",
                    "Shoe was not found.",
                ));
            }
            Some(true) => {
                return Err(ApiError::new(
                    StatusCode::CONFLICT,
                    "SHOE_RETIRED",
                    "A retired shoe cannot be a default shoe.",
                ));
            }
            Some(false) => {}
        }
        sqlx::query("INSERT INTO default_shoes(owner_id,run_type_id,shoe_id) VALUES($1,$2,$3)")
            .bind(owner)
            .bind(run_type_id)
            .bind(shoe)
            .execute(conn)
            .await
            .map_err(database)?;
    }
    Ok(())
}

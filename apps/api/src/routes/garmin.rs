#![warn(clippy::map_err_ignore)]
use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    garmin::{self, ConnectionStatus, GarminError, status},
    garmin_sync::{self, Kind, Latest, SyncError, SyncJob},
};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v2/garmin/connection",
            get(show).put(save).delete(remove),
        )
        .route("/api/v2/garmin/sync", post(start_sync))
        .route("/api/v2/garmin/sync/latest", get(latest_sync))
        .route("/api/v2/garmin/sync/{id}", get(sync_status))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_GARMIN_REQUEST", message)
}

impl From<GarminError> for ApiError {
    fn from(error: GarminError) -> Self {
        match error {
            GarminError::NotConfigured => ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "GARMIN_NOT_CONFIGURED",
                "Garmin connection is not configured on this server.",
            ),
            GarminError::KeyRejected => ApiError::new(
                StatusCode::BAD_REQUEST,
                "GARMIN_KEY_REJECTED",
                "Garmin rejected this API key.",
            ),
            GarminError::NotConnected => ApiError::new(
                StatusCode::CONFLICT,
                "GARMIN_NOT_CONNECTED",
                "ยังไม่ได้เชื่อมต่อ Garmin: ไปที่ตั้งค่า แล้วใส่ Garmin API key ก่อนดึงข้อมูล",
            ),
            GarminError::KeyUnreadable => ApiError::new(
                StatusCode::CONFLICT,
                "GARMIN_KEY_UNREADABLE",
                "อ่าน Garmin API key ที่บันทึกไว้ไม่ได้ (ค่าลับของเซิร์ฟเวอร์เปลี่ยน): ไปที่ตั้งค่า แล้วใส่ key ใหม่",
            ),
            GarminError::Unavailable => ApiError::new(
                StatusCode::BAD_GATEWAY,
                "GARMIN_UNAVAILABLE",
                "Garmin could not be reached.",
            ),
            GarminError::Database => ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DATABASE_ERROR",
                "The Garmin connection could not be saved.",
            ),
        }
    }
}

fn require_configured(state: &AppState) -> Result<(), ApiError> {
    if state.auth.garmin.encryption_key.is_none() {
        return Err(GarminError::NotConfigured.into());
    }
    Ok(())
}

async fn show(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    require_configured(&state)?;
    connection_json(&state, &user_id.to_string())
        .await
        .map(Json)
}

async fn connection_json(state: &AppState, owner: &str) -> Result<Value, ApiError> {
    let row = sqlx::query(
        "SELECT key_expires_on::text AS key_expires_on, key_ciphertext, key_nonce FROM garmin_connections WHERE owner_id=$1",
    )
    .bind(owner)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| ApiError::from(GarminError::from(error)))?;
    let Some(row) = row else {
        return Ok(json!({ "status": "none", "keyExpiresOn": null, "daysLeft": null }));
    };
    let expires: NaiveDate =
        row.get::<String, _>("key_expires_on")
            .parse()
            .map_err(|error: chrono::ParseError| {
                tracing::error!(cause = %error, "stored Garmin key expiry date is unreadable");
                GarminError::Database
            })?;
    let (status, days_left) = status(expires, Utc::now().date_naive());
    // A key that no longer decrypts (server secret changed) cannot sync; the owner must enter it again.
    match garmin::decrypt(
        state,
        owner,
        &row.get::<Vec<u8>, _>("key_ciphertext"),
        &row.get::<Vec<u8>, _>("key_nonce"),
    ) {
        Err(GarminError::KeyUnreadable) => Ok(
            json!({ "status": ConnectionStatus::NeedsReentry, "error": "GARMIN_KEY_UNREADABLE", "keyExpiresOn": expires.to_string(), "daysLeft": days_left }),
        ),
        Err(error) => Err(error.into()),
        Ok(_) => Ok(
            json!({ "status": status, "keyExpiresOn": expires.to_string(), "daysLeft": days_left }),
        ),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveBody {
    api_key: String,
    key_expires_on: String,
}

async fn save(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    body: Result<Json<SaveBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    require_configured(&state)?;
    // Hidden here and below: these are rejections of client input, and their text can quote it.
    let Json(body) = body.map_err(|_rejection| invalid("apiKey and keyExpiresOn are required."))?;
    let api_key = body.api_key.trim();
    if api_key.is_empty() || api_key.len() > 512 || !api_key.is_ascii() {
        return Err(invalid("apiKey is not valid."));
    }
    let expires = NaiveDate::parse_from_str(&body.key_expires_on, "%Y-%m-%d")
        .map_err(|_error| invalid("keyExpiresOn must be a valid YYYY-MM-DD date."))?;
    let today = Utc::now().date_naive();
    if expires < today || (expires - today).num_days() > 400 {
        return Err(invalid(
            "keyExpiresOn must be between today and 400 days ahead.",
        ));
    }

    // A real exchange proves the key; on failure nothing is stored.
    let (token, token_exp) = garmin::exchange(&state, api_key).await?;
    let owner = user_id.to_string();
    let (ciphertext, nonce) = garmin::encrypt(&state, &owner, api_key)?;
    let now = crate::db::created_at_now();
    sqlx::query(
        "INSERT INTO garmin_connections(owner_id,key_ciphertext,key_nonce,key_expires_on,created_at,updated_at) \
         VALUES($1,$2,$3,$4::date,$5,$5) \
         ON CONFLICT(owner_id) DO UPDATE SET key_ciphertext=$2, key_nonce=$3, key_expires_on=$4::date, \
         token_ciphertext=NULL, token_nonce=NULL, token_expires_at=NULL, updated_at=$5",
    )
    .bind(&owner)
    .bind(ciphertext)
    .bind(nonce)
    .bind(expires.to_string())
    .bind(now)
    .execute(&state.db)
    .await
    .map_err(|error| ApiError::from(GarminError::from(error)))?;
    garmin::cache_token(&state, &owner, &token, token_exp).await?;
    connection_json(&state, &owner).await.map(Json)
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<StatusCode, ApiError> {
    require_configured(&state)?;
    sqlx::query("DELETE FROM garmin_connections WHERE owner_id=$1")
        .bind(user_id.to_string())
        .execute(&state.db)
        .await
        .map_err(|error| ApiError::from(GarminError::from(error)))?;
    Ok(StatusCode::NO_CONTENT)
}

impl From<SyncError> for ApiError {
    fn from(error: SyncError) -> Self {
        match error {
            SyncError::Garmin(error) => error.into(),
            SyncError::Invalid(message) => {
                ApiError::new(StatusCode::BAD_REQUEST, "INVALID_GARMIN_SYNC", message)
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SyncBody {
    kind: Kind,
    from: Option<String>,
    to: Option<String>,
}

fn date(text: Option<String>) -> Result<Option<NaiveDate>, ApiError> {
    text.map(|t| NaiveDate::parse_from_str(&t, "%Y-%m-%d"))
        .transpose()
        .map_err(|_error| invalid("from and to must be valid YYYY-MM-DD dates."))
}

async fn start_sync(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    body: Result<Json<SyncBody>, JsonRejection>,
) -> Result<(StatusCode, Json<SyncJob>), ApiError> {
    let Json(body) = body.map_err(|_rejection| invalid("kind must be incremental or backfill."))?;
    let owner = user_id.to_string();
    let (from, to) = (date(body.from)?, date(body.to)?);
    // Inside the window the latest job is the answer; a range is an explicit request and never limited.
    if matches!(body.kind, Kind::Incremental)
        && from.is_none()
        && to.is_none()
        && garmin_sync::claim_incremental_sync(&state, &owner)
            .await
            .map_err(|error| ApiError::from(GarminError::from(error)))?
            .is_err()
        && let Some(job) = garmin_sync::latest_job(&state, &owner)
            .await
            .map_err(|error| ApiError::from(GarminError::from(error)))?
            .job
    {
        return Ok((StatusCode::ACCEPTED, Json(job)));
    }
    let job = garmin_sync::start_sync(&state, &owner, body.kind, from, to).await?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

async fn sync_status(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<Json<SyncJob>, ApiError> {
    // Hidden: a malformed id is the client's, and reads as not found.
    let id = Uuid::parse_str(&id).map_err(|_error| ApiError::not_found())?;
    garmin_sync::job_status(&state, &user_id.to_string(), id)
        .await
        .map_err(|error| ApiError::from(GarminError::from(error)))?
        .map(Json)
        .ok_or_else(ApiError::not_found)
}

async fn latest_sync(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Latest>, ApiError> {
    Ok(Json(
        garmin_sync::latest_job(&state, &user_id.to_string())
            .await
            .map_err(|error| ApiError::from(GarminError::from(error)))?,
    ))
}

//! Admin identity: one operator configured from the environment, separate from Google users.
use argon2::{
    Argon2,
    password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash},
};
use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::extract::CookieJar;
use sqlx::PgPool;
use subtle::ConstantTimeEq;

use crate::{app::AppState, auth::hash_token, db, error::ApiError};

pub const ADMIN_COOKIE: &str = "garmin_fit_admin";
pub const ADMIN_SESSION_TTL_SECONDS: i64 = 12 * 60 * 60;
pub const MAX_FAILURES: i32 = 5;
pub const LOCK_WINDOW_SECONDS: i64 = 15 * 60;

#[derive(Clone, Debug)]
pub struct AdminConfig {
    pub username: String,
    pub password_hash: String,
}

impl AdminConfig {
    /// Both values are required; a malformed PHC string is rejected up front, not at login.
    pub fn new(
        username: String,
        password_hash: String,
    ) -> Result<Self, argon2::password_hash::Error> {
        PasswordHash::new(&password_hash)?;
        Ok(Self {
            username,
            password_hash,
        })
    }

    /// Always runs the Argon2 verification, so a bad username costs the same as a bad password.
    pub fn verify(&self, username: &str, password: &str) -> bool {
        let user_ok: bool = self.username.as_bytes().ct_eq(username.as_bytes()).into();
        let password_ok = Argon2::default()
            .verify_password(password.as_bytes(), self.password_hash.as_str())
            .is_ok();
        user_ok & password_ok
    }
}

pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
    Ok(Argon2::default()
        .hash_password(password.as_bytes())?
        .to_string())
}

/// Extractor that answers 503 ADMIN_NOT_CONFIGURED before any body parsing when env is unset.
pub struct Configured(pub AdminConfig);

impl FromRequestParts<AppState> for Configured {
    type Rejection = ApiError;

    async fn from_request_parts(_: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        state
            .auth
            .admin
            .clone()
            .map(Self)
            .ok_or_else(ApiError::admin_not_configured)
    }
}

/// Proof of a live admin session. Reads only the admin cookie, never the user session cookie.
#[derive(Clone, Debug)]
pub struct AdminSession {
    pub username: String,
}

impl FromRequestParts<AppState> for AdminSession {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let Some(admin) = &state.auth.admin else {
            return Err(ApiError::admin_not_configured());
        };
        let jar = CookieJar::from_headers(&parts.headers);
        let Some(token) = jar
            .get(ADMIN_COOKIE)
            .map(|cookie| cookie.value().to_owned())
        else {
            return Err(ApiError::admin_auth_required());
        };
        let live = sqlx::query_scalar::<_, i32>(
            "SELECT 1 FROM admin_sessions WHERE token_hash = $1 AND expires_at > $2",
        )
        .bind(hash_token(&token))
        .bind(db::timestamp_now())
        .fetch_optional(&state.db)
        .await
        .map_err(|_| ApiError::service_unavailable())?;
        if live.is_none() {
            return Err(ApiError::admin_auth_required());
        }
        Ok(Self {
            username: admin.username.clone(),
        })
    }
}

pub async fn is_locked(pool: &PgPool, ip: &str) -> Result<bool, sqlx::Error> {
    Ok(sqlx::query_scalar::<_, i32>(
        "SELECT 1 FROM admin_login_attempts WHERE ip = $1 AND locked_until > $2",
    )
    .bind(ip)
    .bind(db::timestamp_now())
    .fetch_optional(pool)
    .await?
    .is_some())
}

/// Counts a failure inside a 15-minute window; the fifth locks the IP for 15 minutes.
pub async fn record_failure(pool: &PgPool, ip: &str) -> Result<(), sqlx::Error> {
    let now = db::timestamp_now();
    let window_cutoff = db::timestamp_after(-LOCK_WINDOW_SECONDS);
    sqlx::query(
        "INSERT INTO admin_login_attempts (ip, failures, window_started_at)
         VALUES ($1, 1, $2)
         ON CONFLICT (ip) DO UPDATE SET
            failures = CASE WHEN admin_login_attempts.window_started_at <= $3
                            THEN 1 ELSE admin_login_attempts.failures + 1 END,
            window_started_at = CASE WHEN admin_login_attempts.window_started_at <= $3
                                     THEN $2 ELSE admin_login_attempts.window_started_at END,
            locked_until = NULL",
    )
    .bind(ip)
    .bind(&now)
    .bind(&window_cutoff)
    .execute(pool)
    .await?;
    sqlx::query(
        "UPDATE admin_login_attempts SET locked_until = $2 WHERE ip = $1 AND failures >= $3",
    )
    .bind(ip)
    .bind(db::timestamp_after(LOCK_WINDOW_SECONDS))
    .bind(MAX_FAILURES)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn clear_failures(pool: &PgPool, ip: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM admin_login_attempts WHERE ip = $1")
        .bind(ip)
        .execute(pool)
        .await?;
    Ok(())
}

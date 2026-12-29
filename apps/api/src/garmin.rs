//! Garmin Personal API credentials: encrypted key storage and the key -> access-token exchange.
//! `garmin_sync` calls `access_token` for data requests. Nothing here may log or return the key or a token.
#![warn(clippy::map_err_ignore)]
use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::NaiveDate;
use serde::Serialize;
use sqlx::Row;

use crate::app::AppState;

/// Tokens are refreshed this long before their `exp`.
const TOKEN_REFRESH_MARGIN_SECONDS: i64 = 5 * 60;
pub const EXPIRING_WITHIN_DAYS: i64 = 14;
const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";

#[derive(Debug)]
pub enum GarminError {
    /// Encryption secret is not configured.
    NotConfigured,
    /// Garmin refused the key (4xx).
    KeyRejected,
    /// No stored connection for this user.
    NotConnected,
    /// Network failure, 5xx or an unreadable token.
    Unavailable,
    /// The stored key does not decrypt with the current secret.
    KeyUnreadable,
    Database,
}

impl From<sqlx::Error> for GarminError {
    #[track_caller]
    fn from(error: sqlx::Error) -> Self {
        tracing::error!(
            site = %std::panic::Location::caller(),
            cause = %database_cause(&error),
            "garmin database error"
        );
        Self::Database
    }
}

/// Category of a database failure; its messages and details can carry row values.
pub(crate) fn database_cause(error: &sqlx::Error) -> String {
    match error {
        sqlx::Error::Database(database) => format!(
            "sqlstate {} constraint {}",
            database.code().as_deref().unwrap_or("none"),
            database.constraint().unwrap_or("none")
        ),
        sqlx::Error::Io(error) => format!("io: {}", error.kind()),
        sqlx::Error::Tls(_) => "tls".into(),
        sqlx::Error::Protocol(_) => "protocol".into(),
        sqlx::Error::PoolTimedOut => "pool timed out".into(),
        sqlx::Error::PoolClosed => "pool closed".into(),
        sqlx::Error::RowNotFound => "row not found".into(),
        sqlx::Error::ColumnNotFound(_)
        | sqlx::Error::ColumnDecode { .. }
        | sqlx::Error::Decode(_) => "decode".into(),
        _ => "other".into(),
    }
}

/// Category of an HTTP failure; the error's own text carries the request URL.
pub(crate) fn transport_cause(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "timeout"
    } else if error.is_connect() {
        "connect failed"
    } else if error.is_body() || error.is_decode() {
        "body read failed"
    } else {
        "request failed"
    }
}

/// `Unavailable` with the reason logged: a category only, never a URL, body or token.
#[track_caller]
pub(crate) fn unavailable(cause: impl std::fmt::Display) -> GarminError {
    tracing::warn!(site = %std::panic::Location::caller(), %cause, "garmin unavailable");
    GarminError::Unavailable
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionStatus {
    Connected,
    Expiring,
    Expired,
    /// The stored key no longer decrypts (the server secret changed): the owner must enter it again.
    #[serde(rename = "needs_reentry")]
    NeedsReentry,
}

/// Key stays usable through its expiry date; `days_left` is negative once it has passed.
pub fn status(key_expires_on: NaiveDate, today: NaiveDate) -> (ConnectionStatus, i64) {
    let days_left = (key_expires_on - today).num_days();
    let status = if days_left < 0 {
        ConnectionStatus::Expired
    } else if days_left < EXPIRING_WITHIN_DAYS {
        ConnectionStatus::Expiring
    } else {
        ConnectionStatus::Connected
    };
    (status, days_left)
}

fn cipher(state: &AppState) -> Result<Aes256Gcm, GarminError> {
    let key = state
        .auth
        .garmin
        .encryption_key
        .ok_or(GarminError::NotConfigured)?;
    Ok(Aes256Gcm::new(&key.into()))
}

/// Returns (ciphertext, nonce). Fresh random nonce per call; AAD binds the value to its owner.
pub fn encrypt(
    state: &AppState,
    owner: &str,
    plaintext: &str,
) -> Result<(Vec<u8>, Vec<u8>), GarminError> {
    let nonce: [u8; 12] = rand::random();
    let ciphertext = cipher(state)?
        .encrypt(
            &nonce.into(),
            Payload {
                msg: plaintext.as_bytes(),
                aad: owner.as_bytes(),
            },
        )
        .map_err(|_error| unavailable("encryption failed"))?;
    Ok((ciphertext, nonce.to_vec()))
}

pub fn decrypt(
    state: &AppState,
    owner: &str,
    ciphertext: &[u8],
    nonce: &[u8],
) -> Result<String, GarminError> {
    // Hidden: the cipher error is opaque, and the plaintext must never be logged.
    let nonce = <[u8; 12]>::try_from(nonce).map_err(|_error| GarminError::KeyUnreadable)?;
    let plain = cipher(state)?
        .decrypt(
            &nonce.into(),
            Payload {
                msg: ciphertext,
                aad: owner.as_bytes(),
            },
        )
        .map_err(|_error| GarminError::KeyUnreadable)?;
    String::from_utf8(plain).map_err(|_error| GarminError::KeyUnreadable)
}

/// Exchanges a Personal API key for an access token (raw JWT); returns it with its `exp` (epoch seconds).
pub async fn exchange(state: &AppState, api_key: &str) -> Result<(String, i64), GarminError> {
    let response = state
        .auth
        .client
        .post(format!("{}{TOKEN_PATH}", state.auth.garmin.base_url))
        .header(reqwest::header::AUTHORIZATION, format!("ApiKey {api_key}"))
        .send()
        .await
        .map_err(|error| unavailable(transport_cause(&error)))?;
    let code = response.status();
    if code.is_client_error() {
        tracing::warn!(status = code.as_u16(), "garmin refused the API key");
        return Err(GarminError::KeyRejected);
    }
    if !code.is_success() {
        return Err(unavailable(format_args!(
            "token exchange status {}",
            code.as_u16()
        )));
    }
    let token = String::from_utf8(read_capped(response, MAX_TOKEN_BYTES).await?)
        // The error holds the token bytes, so only the category is logged.
        .map_err(|_error| unavailable("token is not UTF-8"))?
        .trim()
        .to_owned();
    let exp = jwt_exp(&token).ok_or_else(|| unavailable("token has no readable expiry"))?;
    Ok((token, exp))
}

const MAX_TOKEN_BYTES: usize = 16 * 1024;

/// Reads a body without trusting Content-Length; a longer body is `Unavailable`.
pub async fn read_capped(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>, GarminError> {
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| unavailable(transport_cause(&error)))?
    {
        if chunk.len() > limit - body.len() {
            return Err(unavailable("response too large"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// Reads `exp` without verifying the signature; Garmin is the only issuer we call.
fn jwt_exp(token: &str) -> Option<i64> {
    let payload = URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?).ok()?;
    serde_json::from_slice::<serde_json::Value>(&payload).ok()?["exp"].as_i64()
}

fn now_epoch() -> i64 {
    chrono::Utc::now().timestamp()
}

/// Stores `token` as the user's cached access token.
pub async fn cache_token(
    state: &AppState,
    owner: &str,
    token: &str,
    exp: i64,
) -> Result<(), GarminError> {
    let (ciphertext, nonce) = encrypt(state, owner, token)?;
    sqlx::query("UPDATE garmin_connections SET token_ciphertext=$2, token_nonce=$3, token_expires_at=$4 WHERE owner_id=$1")
        .bind(owner)
        .bind(ciphertext)
        .bind(nonce)
        .bind(exp)
        .execute(&state.db)
        .await?;
    Ok(())
}

/// A valid access token for the user: the cached one until 5 minutes before its `exp`, else a fresh exchange.
pub async fn access_token(state: &AppState, owner: &str) -> Result<String, GarminError> {
    let row = sqlx::query("SELECT key_ciphertext, key_nonce, token_ciphertext, token_nonce, token_expires_at FROM garmin_connections WHERE owner_id=$1")
        .bind(owner)
        .fetch_optional(&state.db)
        .await?
        .ok_or(GarminError::NotConnected)?;
    if let (Some(ciphertext), Some(nonce), Some(exp)) = (
        row.get::<Option<Vec<u8>>, _>("token_ciphertext"),
        row.get::<Option<Vec<u8>>, _>("token_nonce"),
        row.get::<Option<i64>, _>("token_expires_at"),
    ) && exp - TOKEN_REFRESH_MARGIN_SECONDS > now_epoch()
        && let Ok(token) = decrypt(state, owner, &ciphertext, &nonce)
    {
        return Ok(token);
    }
    renew_token(state, owner).await
}

/// Exchanges the stored key for a fresh token and caches it; used when Garmin answers 401.
pub async fn renew_token(state: &AppState, owner: &str) -> Result<String, GarminError> {
    let row =
        sqlx::query("SELECT key_ciphertext, key_nonce FROM garmin_connections WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(&state.db)
            .await?
            .ok_or(GarminError::NotConnected)?;
    let key = decrypt(
        state,
        owner,
        &row.get::<Vec<u8>, _>("key_ciphertext"),
        &row.get::<Vec<u8>, _>("key_nonce"),
    )?;
    let (token, exp) = exchange(state, &key).await?;
    cache_token(state, owner, &token, exp).await?;
    Ok(token)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn status_boundaries() {
        let today = d("2026-12-01");
        assert_eq!(
            status(d("2026-12-31"), today),
            (ConnectionStatus::Connected, 30)
        );
        assert_eq!(
            status(d("2026-12-15"), today),
            (ConnectionStatus::Connected, 14)
        );
        assert_eq!(
            status(d("2026-12-14"), today),
            (ConnectionStatus::Expiring, 13)
        );
        assert_eq!(
            status(d("2026-12-01"), today),
            (ConnectionStatus::Expiring, 0)
        );
        assert_eq!(
            status(d("2026-11-30"), today),
            (ConnectionStatus::Expired, -1)
        );
    }
}

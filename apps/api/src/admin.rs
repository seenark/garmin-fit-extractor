//! Admin identity: one operator configured from the environment, separate from Google users.
use argon2::{
    Argon2,
    password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash},
};
use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::extract::CookieJar;
use sqlx::PgPool;
use std::{net::IpAddr, str::FromStr, sync::Arc};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;

use crate::{app::AppState, auth::hash_token, db, error::ApiError};

/// `__Host-` needs Secure, so plain-http dev setups (no https origin) keep the bare name.
pub const ADMIN_COOKIE: &str = "garmin_fit_admin";
pub const ADMIN_COOKIE_HOST: &str = "__Host-garmin_fit_admin";
/// Argon2 costs ~19 MiB per check: at most this many run at once, the rest get 429.
const CONCURRENT_CHECKS: usize = 2;
pub const ADMIN_SESSION_TTL_SECONDS: i64 = 12 * 60 * 60;
pub const MAX_FAILURES: i32 = 5;
pub const LOCK_WINDOW_SECONDS: i64 = 15 * 60;

#[derive(Clone, Debug)]
pub struct AdminConfig {
    pub username: String,
    pub password_hash: String,
    /// Peers allowed to name the real client through CF-Connecting-IP.
    pub trusted_proxies: Vec<Cidr>,
    pub checks: Arc<Semaphore>,
}

/// An IP network such as `192.168.0.0/16`; a bare address is a single host.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cidr {
    addr: IpAddr,
    prefix: u8,
}

impl Cidr {
    pub fn contains(&self, ip: IpAddr) -> bool {
        let (a, b, bits) = match (self.addr, ip) {
            (IpAddr::V4(a), IpAddr::V4(b)) => (u32::from(a) as u128, u32::from(b) as u128, 32),
            (IpAddr::V6(a), IpAddr::V6(b)) => (u128::from(a), u128::from(b), 128),
            _ => return false,
        };
        let shift = bits - u32::from(self.prefix);
        shift == 128 || (a >> shift) == (b >> shift)
    }
}

impl FromStr for Cidr {
    type Err = ();

    fn from_str(value: &str) -> Result<Self, ()> {
        let (addr, prefix) = value.split_once('/').unwrap_or((value, ""));
        let addr: IpAddr = addr.trim().parse().map_err(|_| ())?;
        let max = if addr.is_ipv4() { 32 } else { 128 };
        let prefix = if prefix.is_empty() {
            max
        } else {
            prefix.trim().parse().map_err(|_| ())?
        };
        if prefix > max {
            return Err(());
        }
        Ok(Self { addr, prefix })
    }
}

/// Default trusted peers: loopback and private ranges. The container port is published on
/// 127.0.0.1 only, so the only peers are the host (seen as the Docker bridge gateway) and sibling
/// containers.
pub const DEFAULT_TRUSTED_PROXIES: &str =
    "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";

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
            trusted_proxies: parse_cidrs(DEFAULT_TRUSTED_PROXIES).expect("default CIDRs parse"),
            checks: Arc::new(Semaphore::new(CONCURRENT_CHECKS)),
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

pub fn parse_cidrs(list: &str) -> Option<Vec<Cidr>> {
    list.split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(|item| item.parse().ok())
        .collect()
}

/// Secure cookies (and the `__Host-` name) whenever the public origin is https.
pub fn cookie_secure(state: &AppState) -> bool {
    state
        .auth
        .google
        .as_ref()
        .is_some_and(|config| config.redirect_uri.starts_with("https://"))
        || state
            .app_origin
            .as_deref()
            .is_some_and(|origin| origin.starts_with("https://"))
}

pub fn cookie_name(secure: bool) -> &'static str {
    if secure {
        ADMIN_COOKIE_HOST
    } else {
        ADMIN_COOKIE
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
            .get(cookie_name(cookie_secure(state)))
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

/// Counts this attempt before the password is checked, so parallel requests cannot all pass:
/// the window allows `MAX_FAILURES` checks per IP, whatever the outcome. Success clears the row.
pub async fn begin_attempt(pool: &PgPool, ip: &str) -> Result<bool, sqlx::Error> {
    let attempts = sqlx::query_scalar::<_, i32>(
        "INSERT INTO admin_login_attempts (ip, failures, window_started_at)
         VALUES ($1, 1, $2)
         ON CONFLICT (ip) DO UPDATE SET
            failures = CASE WHEN admin_login_attempts.window_started_at <= $3
                            THEN 1 ELSE admin_login_attempts.failures + 1 END,
            window_started_at = CASE WHEN admin_login_attempts.window_started_at <= $3
                                     THEN $2 ELSE admin_login_attempts.window_started_at END
         RETURNING failures",
    )
    .bind(ip)
    .bind(db::timestamp_now())
    .bind(db::timestamp_after(-LOCK_WINDOW_SECONDS))
    .fetch_one(pool)
    .await?;
    Ok(attempts <= MAX_FAILURES)
}

pub async fn clear_failures(pool: &PgPool, ip: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM admin_login_attempts WHERE ip = $1")
        .bind(ip)
        .execute(pool)
        .await?;
    Ok(())
}

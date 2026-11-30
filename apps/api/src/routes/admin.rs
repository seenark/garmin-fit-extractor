use std::net::{IpAddr, SocketAddr};

use axum::{
    Router,
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, StatusCode, request::Parts},
    response::Json,
    routing::{any, delete, get, post},
};
use axum_extra::extract::{
    CookieJar,
    cookie::{Cookie, SameSite},
};
use serde::{Deserialize, Serialize};
use time::Duration;
use uuid::Uuid;

use crate::{
    admin::{
        ADMIN_COOKIE, ADMIN_SESSION_TTL_SECONDS, AdminSession, Configured, clear_failures,
        is_locked, record_failure,
    },
    app::AppState,
    auth::hash_token,
    db,
    error::ApiError,
    model::UserStatus,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/admin/login", post(login))
        .route("/api/admin/logout", post(logout))
        .route("/api/admin/me", get(me))
        .route("/api/admin/users", get(list_users))
        .route("/api/admin/users/{id}/approve", post(approve))
        .route("/api/admin/users/{id}/reject", post(reject))
        .route("/api/admin/users/{id}/suspend", post(suspend))
        .route("/api/admin/users/{id}/reactivate", post(reactivate))
        .route("/api/admin/users/{id}", delete(delete_user))
        .route("/api/admin/audit", get(audit))
        .route("/api/admin/{*path}", any(unknown))
}

/// The app runs behind cloudflared on localhost: only a loopback peer may name the real client
/// through CF-Connecting-IP. Any other peer is keyed by its own address, so the header cannot be
/// used to dodge the lockout.
fn client_ip(headers: &HeaderMap, parts: &Parts) -> String {
    let Some(ConnectInfo(peer)) = parts.extensions.get::<ConnectInfo<SocketAddr>>() else {
        return "unknown".to_owned();
    };
    if peer.ip().is_loopback()
        && let Some(forwarded) = headers
            .get("cf-connecting-ip")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.trim().parse::<IpAddr>().ok())
    {
        return forwarded.to_string();
    }
    peer.ip().to_string()
}

async fn unknown(_configured: Configured) -> ApiError {
    ApiError::api_route_not_found()
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn login(
    Configured(admin): Configured,
    State(state): State<AppState>,
    parts: Parts,
    jar: CookieJar,
    Json(body): Json<LoginBody>,
) -> Result<(CookieJar, StatusCode), ApiError> {
    let ip = client_ip(&parts.headers, &parts);
    let unavailable = |_| ApiError::service_unavailable();
    if is_locked(&state.db, &ip).await.map_err(unavailable)? {
        return Err(ApiError::admin_locked());
    }
    let ok = tokio::task::spawn_blocking(move || admin.verify(&body.username, &body.password))
        .await
        .map_err(|_| ApiError::service_unavailable())?;
    if !ok {
        record_failure(&state.db, &ip).await.map_err(unavailable)?;
        return Err(ApiError::admin_invalid_credentials());
    }
    clear_failures(&state.db, &ip).await.map_err(unavailable)?;

    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query("DELETE FROM admin_sessions WHERE expires_at <= $1")
        .bind(db::timestamp_now())
        .execute(&state.db)
        .await
        .map_err(unavailable)?;
    sqlx::query(
        "INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES ($1, $2, $3)",
    )
    .bind(hash_token(&token))
    .bind(db::timestamp_now())
    .bind(db::timestamp_after(ADMIN_SESSION_TTL_SECONDS))
    .execute(&state.db)
    .await
    .map_err(unavailable)?;
    let mut cookie = admin_cookie(token, &state);
    cookie.set_max_age(Duration::seconds(ADMIN_SESSION_TTL_SECONDS));
    Ok((jar.add(cookie), StatusCode::NO_CONTENT))
}

async fn logout(
    _configured: Configured,
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<(CookieJar, StatusCode), ApiError> {
    if let Some(cookie) = jar.get(ADMIN_COOKIE) {
        sqlx::query("DELETE FROM admin_sessions WHERE token_hash = $1")
            .bind(hash_token(cookie.value()))
            .execute(&state.db)
            .await
            .map_err(|_| ApiError::service_unavailable())?;
    }
    let mut expired = admin_cookie(String::new(), &state);
    expired.set_max_age(Duration::seconds(0));
    Ok((jar.add(expired), StatusCode::NO_CONTENT))
}

/// Path=/api/admin: the browser sends this cookie to admin API calls only, never to the main app's
/// APIs or to the static /admin/ shell (which holds no data). The user cookie is a different name.
fn admin_cookie(value: String, state: &AppState) -> Cookie<'static> {
    let secure = state
        .auth
        .google
        .as_ref()
        .is_some_and(|config| config.redirect_uri.starts_with("https://"));
    let mut cookie = Cookie::new(ADMIN_COOKIE, value);
    cookie.set_http_only(true);
    cookie.set_same_site(SameSite::Strict);
    cookie.set_path("/api/admin");
    cookie.set_secure(secure);
    cookie
}

#[derive(Serialize)]
struct Me {
    username: String,
}

async fn me(session: AdminSession) -> Json<Me> {
    Json(Me {
        username: session.username,
    })
}

/// The only user fields an admin may see. Never add runs, plans or keys here.
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
struct AdminUser {
    id: String,
    email: String,
    display_name: Option<String>,
    status: String,
    created_at: String,
}

#[derive(Serialize)]
struct UserList {
    users: Vec<AdminUser>,
}

#[derive(Deserialize)]
struct ListQuery {
    status: Option<String>,
}

async fn list_users(
    State(state): State<AppState>,
    _session: AdminSession,
    Query(query): Query<ListQuery>,
) -> Result<Json<UserList>, ApiError> {
    let status = match query.status.as_deref() {
        None | Some("") => None,
        Some(value) => Some(UserStatus::parse(value).ok_or(ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_STATUS",
            "status must be Pending, Approved, Rejected or Suspended.",
        ))?),
    };
    let users = sqlx::query_as::<_, AdminUser>(
        "SELECT id, email, display_name, status, created_at FROM users
         WHERE $1::text IS NULL OR status = $1
         ORDER BY created_at DESC, id",
    )
    .bind(status.map(|status| format!("{status:?}")))
    .fetch_all(&state.db)
    .await
    .map_err(|_| ApiError::service_unavailable())?;
    Ok(Json(UserList { users }))
}

async fn approve(
    state: State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
) -> Result<Json<AdminUser>, ApiError> {
    decide(
        state,
        session,
        id,
        UserStatus::Pending,
        UserStatus::Approved,
    )
    .await
}

async fn reject(
    state: State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
) -> Result<Json<AdminUser>, ApiError> {
    decide(
        state,
        session,
        id,
        UserStatus::Pending,
        UserStatus::Rejected,
    )
    .await
}

async fn suspend(
    state: State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
) -> Result<Json<AdminUser>, ApiError> {
    decide(
        state,
        session,
        id,
        UserStatus::Approved,
        UserStatus::Suspended,
    )
    .await
}

async fn reactivate(
    state: State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
) -> Result<Json<AdminUser>, ApiError> {
    decide(
        state,
        session,
        id,
        UserStatus::Suspended,
        UserStatus::Approved,
    )
    .await
}

fn parse_id(id: &str) -> Result<String, ApiError> {
    Ok(Uuid::parse_str(id)
        .map_err(|_| ApiError::user_not_found())?
        .to_string())
}

async fn audit_row(
    tx: &mut sqlx::PgConnection,
    admin: &str,
    user: (&str, &str),
    from: &str,
    to: &str,
    now: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO admin_audit_log
            (id, admin_username, user_id, user_email, from_status, to_status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(admin)
    .bind(user.0)
    .bind(user.1)
    .bind(from)
    .bind(to)
    .bind(now)
    .execute(tx)
    .await?;
    Ok(())
}

/// `from` -> `to` plus its audit row, atomically. Leaving Approved for Suspended revokes every
/// session and OAuth token in the same transaction; the user's data stays.
async fn decide(
    State(state): State<AppState>,
    session: AdminSession,
    id: String,
    from: UserStatus,
    to: UserStatus,
) -> Result<Json<AdminUser>, ApiError> {
    let unavailable = |_| ApiError::service_unavailable();
    let id = parse_id(&id)?;
    let mut tx = state.db.begin().await.map_err(unavailable)?;
    let current =
        sqlx::query_scalar::<_, String>("SELECT status FROM users WHERE id = $1 FOR UPDATE")
            .bind(&id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(unavailable)?
            .ok_or_else(ApiError::user_not_found)?;
    if current != format!("{from:?}") {
        return Err(ApiError::user_wrong_status(from));
    }
    let now = db::timestamp_now();
    let to_status = format!("{to:?}");
    let user = sqlx::query_as::<_, AdminUser>(
        "UPDATE users SET status = $2, updated_at = $3 WHERE id = $1
         RETURNING id, email, display_name, status, created_at",
    )
    .bind(&id)
    .bind(&to_status)
    .bind(&now)
    .fetch_one(&mut *tx)
    .await
    .map_err(unavailable)?;
    if to == UserStatus::Suspended {
        for sql in [
            "DELETE FROM sessions WHERE user_id = $1",
            "DELETE FROM oauth_access_tokens WHERE user_id = $1",
            "DELETE FROM oauth_refresh_tokens WHERE user_id = $1",
            "DELETE FROM oauth_authorization_codes WHERE user_id = $1",
        ] {
            sqlx::query(sql)
                .bind(&id)
                .execute(&mut *tx)
                .await
                .map_err(unavailable)?;
        }
    }
    audit_row(
        &mut tx,
        &session.username,
        (&user.id, &user.email),
        &current,
        &to_status,
        &now,
    )
    .await
    .map_err(unavailable)?;
    tx.commit().await.map_err(unavailable)?;
    Ok(Json(user))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteBody {
    confirm_email: String,
}

/// Removes the user row; every owned row goes with it through ON DELETE CASCADE (a test
/// enumerates the schema so a new table without it fails). Audit rows have no FK and survive.
async fn delete_user(
    State(state): State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
    Json(body): Json<DeleteBody>,
) -> Result<StatusCode, ApiError> {
    let unavailable = |_| ApiError::service_unavailable();
    let id = parse_id(&id)?;
    let mut tx = state.db.begin().await.map_err(unavailable)?;
    let (email, status) = sqlx::query_as::<_, (String, String)>(
        "SELECT email, status FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(unavailable)?
    .ok_or_else(ApiError::user_not_found)?;
    if !email.eq_ignore_ascii_case(&body.confirm_email) {
        return Err(ApiError::confirm_email_mismatch());
    }
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(unavailable)?;
    audit_row(
        &mut tx,
        &session.username,
        (&id, &email),
        &status,
        "Deleted",
        &db::timestamp_now(),
    )
    .await
    .map_err(unavailable)?;
    tx.commit().await.map_err(unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
struct AuditEntry {
    id: String,
    admin_username: String,
    user_id: String,
    user_email: String,
    from_status: String,
    to_status: String,
    created_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuditPage {
    entries: Vec<AuditEntry>,
    /// Pass as `before` for the next page; absent on the last page.
    next_before: Option<String>,
}

#[derive(Deserialize)]
struct AuditQuery {
    limit: Option<i64>,
    before: Option<String>,
}

/// Newest first. Ids are UUIDv7, so id order is time order and a stable cursor.
async fn audit(
    State(state): State<AppState>,
    _session: AdminSession,
    Query(query): Query<AuditQuery>,
) -> Result<Json<AuditPage>, ApiError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let mut entries = sqlx::query_as::<_, AuditEntry>(
        "SELECT id, admin_username, user_id, user_email, from_status, to_status, created_at
         FROM admin_audit_log WHERE $1::text IS NULL OR id < $1
         ORDER BY id DESC LIMIT $2",
    )
    .bind(query.before.filter(|before| !before.is_empty()))
    .bind(limit + 1)
    .fetch_all(&state.db)
    .await
    .map_err(|_| ApiError::service_unavailable())?;
    let next_before = (entries.len() as i64 > limit).then(|| {
        entries.truncate(limit as usize);
        entries[limit as usize - 1].id.clone()
    });
    Ok(Json(AuditPage {
        entries,
        next_before,
    }))
}

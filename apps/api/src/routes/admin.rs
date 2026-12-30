use std::net::{IpAddr, SocketAddr};

use axum::{
    Router,
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, Method, Request, StatusCode, request::Parts},
    middleware::{self, Next},
    response::{Json, Response},
    routing::{any, delete, get, post, put},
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
        ADMIN_SESSION_TTL_SECONDS, AdminConfig, AdminSession, Configured, begin_attempt,
        clear_failures, cookie_name, cookie_secure,
    },
    app::AppState,
    auth::{TEST_ACCOUNT_ID, hash_token},
    db,
    error::ApiError,
    model::UserStatus,
    routes::admin_races,
};

pub fn router(state: AppState) -> Router<AppState> {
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
        .route(
            "/api/admin/races/users/{id}/race-editor",
            put(set_race_editor),
        )
        .merge(admin_races::router())
        .route("/api/admin/{*path}", any(unknown))
        .layer(middleware::from_fn_with_state(state, same_origin_only))
}

/// SameSite is per site, so a sibling subdomain could still post here with the cookie. Browsers
/// always send Sec-Fetch-Site; Origin is the fallback. Safe methods pass.
async fn same_origin_only(
    State(state): State<AppState>,
    request: Request<axum::body::Body>,
    next: Next,
) -> Result<Response, ApiError> {
    let headers = request.headers();
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    let allowed = matches!(
        *request.method(),
        Method::GET | Method::HEAD | Method::OPTIONS
    ) || state.auth.admin.is_none()
        || header("sec-fetch-site") == Some("same-origin")
        || state
            .app_origin
            .as_deref()
            .is_some_and(|origin| header("origin") == Some(origin));
    if allowed {
        Ok(next.run(request).await)
    } else {
        Err(ApiError::admin_cross_site())
    }
}

/// The app runs behind cloudflared on the host: only a trusted-proxy peer (the Docker bridge
/// gateway or loopback by default) may name the real client through CF-Connecting-IP. Any other peer is keyed by its own address, so the header cannot be
/// used to dodge the lockout.
fn client_ip(admin: &AdminConfig, headers: &HeaderMap, parts: &Parts) -> String {
    let Some(ConnectInfo(peer)) = parts.extensions.get::<ConnectInfo<SocketAddr>>() else {
        return "unknown".to_owned();
    };
    if admin
        .trusted_proxies
        .iter()
        .any(|net| net.contains(peer.ip()))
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
    let ip = client_ip(&admin, &parts.headers, &parts);
    let unavailable = |_| ApiError::service_unavailable();
    let permit = admin
        .checks
        .clone()
        .try_acquire_owned()
        .map_err(|_| ApiError::admin_busy())?;
    if !begin_attempt(&state.db, &ip).await.map_err(unavailable)? {
        return Err(ApiError::admin_locked());
    }
    let ok = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        admin.verify(&body.username, &body.password)
    })
    .await
    .map_err(|_| ApiError::service_unavailable())?;
    if !ok {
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
    if let Some(cookie) = jar.get(cookie_name(cookie_secure(&state))) {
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

/// Secure (https origin): `__Host-` name, Path=/ as the prefix requires. Otherwise the bare name
/// scoped to /api/admin, which only plain-http dev setups use. The user cookie is a different name.
fn admin_cookie(value: String, state: &AppState) -> Cookie<'static> {
    let secure = cookie_secure(state);
    let mut cookie = Cookie::new(cookie_name(secure), value);
    cookie.set_http_only(true);
    cookie.set_same_site(SameSite::Strict);
    cookie.set_path(if secure { "/" } else { "/api/admin" });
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
    race_editor: bool,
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
        "SELECT id, email, display_name, status, created_at, race_editor FROM users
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
         RETURNING id, email, display_name, status, created_at, race_editor",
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
            "DELETE FROM race_upload_links WHERE owner_id = $1",
        ] {
            sqlx::query(sql)
                .bind(&id)
                .execute(&mut *tx)
                .await
                .map_err(unavailable)?;
        }
    }
    db::audit_row(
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RaceEditorBody {
    race_editor: bool,
}

/// Grants or removes the Race Editor role. Repeating the current value changes and records nothing.
async fn set_race_editor(
    State(state): State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
    Json(body): Json<RaceEditorBody>,
) -> Result<Json<AdminUser>, ApiError> {
    let unavailable = |_| ApiError::service_unavailable();
    let id = parse_id(&id)?;
    let mut tx = state.db.begin().await.map_err(unavailable)?;
    let mut user = sqlx::query_as::<_, AdminUser>(
        "SELECT id, email, display_name, status, created_at, race_editor FROM users
         WHERE id = $1 FOR UPDATE",
    )
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(unavailable)?
    .ok_or_else(ApiError::user_not_found)?;
    // The Test Account's events are made up; it never looks after the real library.
    if user.status != format!("{:?}", UserStatus::Approved) || id == TEST_ACCOUNT_ID.to_string() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "USER_NOT_APPROVED",
            "Only an Approved user can be a Race Editor.",
        ));
    }
    if user.race_editor != body.race_editor {
        let now = db::timestamp_now();
        sqlx::query("UPDATE users SET race_editor = $2, updated_at = $3 WHERE id = $1")
            .bind(&id)
            .bind(body.race_editor)
            .bind(&now)
            .execute(&mut *tx)
            .await
            .map_err(unavailable)?;
        let label = |editor: bool| {
            if editor {
                "RaceEditor:on"
            } else {
                "RaceEditor:off"
            }
        };
        db::audit_row(
            &mut tx,
            &session.username,
            (&user.id, &user.email),
            label(user.race_editor),
            label(body.race_editor),
            &now,
        )
        .await
        .map_err(unavailable)?;
        user.race_editor = body.race_editor;
    }
    tx.commit().await.map_err(unavailable)?;
    Ok(Json(user))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteBody {
    confirm_email: String,
}

async fn delete_user(
    State(state): State<AppState>,
    session: AdminSession,
    Path(id): Path<String>,
    Json(body): Json<DeleteBody>,
) -> Result<StatusCode, ApiError> {
    db::delete_user_account(
        &state.db,
        &parse_id(&id)?,
        &body.confirm_email,
        &session.username,
    )
    .await?;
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

//! OAuth 2.1 authorization server for MCP clients (Claude): dynamic client registration,
//! PKCE S256, RFC 8707 resource binding, and the discovery documents. Users sign in with Google.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Form, Query, State, rejection::JsonRejection},
    http::{StatusCode, header},
    response::{Html, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use axum_extra::extract::CookieJar;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use url::{Url, form_urlencoded};

use crate::{
    app::AppState,
    auth::{SESSION_COOKIE, session_user},
    db::{self, OAuthAuthorizationCode, OAuthGrant, OAuthLoginRequest},
    model::UserStatus,
};

pub const READ_SCOPE: &str = "activities:read";
pub const PLAN_SCOPE: &str = "plan:write";
pub const SYNC_SCOPE: &str = "garmin:sync";
/// Scopes this server grants, with the Thai text shown on the consent page.
/// `READ_SCOPE` is required on the consent page; the others are optional.
pub const SCOPES: [(&str, &str); 3] = [
    (READ_SCOPE, "อ่านกิจกรรมวิ่ง ค่า threshold และตารางซ้อมของคุณ"),
    (PLAN_SCOPE, "สร้างและแก้ไขตารางซ้อมของคุณ"),
    (SYNC_SCOPE, "สั่งซิงก์กิจกรรมจากบัญชี Garmin ของคุณ"),
];

/// Every supported scope, space separated: what a 401 challenge advertises so a client can ask for all of them.
pub fn supported_scope() -> String {
    SCOPES.map(|(name, _)| name).join(" ")
}
const CLAUDE_CALLBACK: &str = "https://claude.ai/api/mcp/auth_callback";
const CODE_TTL_SECONDS: i64 = 5 * 60;
const LOGIN_TTL_SECONDS: i64 = 10 * 60;
const ACCESS_TTL_SECONDS: i64 = 60 * 60;
const REFRESH_TTL_SECONDS: i64 = 30 * 24 * 60 * 60;
const REGISTER_BODY_LIMIT: usize = 16 * 1024;
const MAX_REDIRECT_URI_BYTES: usize = 512;
const MAX_CLIENT_NAME_CHARS: usize = 200;
/// Free-form authorize parameters (state, resource, ids) that get stored or echoed.
const MAX_PARAM_BYTES: usize = 512;
/// Registration is unauthenticated, so unclaimed clients are capped globally per hour.
const MAX_UNCLAIMED_CLIENTS_PER_HOUR: i64 = 50;

#[derive(Debug)]
pub struct OAuthProtocolError(pub &'static str);

impl IntoResponse for OAuthProtocolError {
    fn into_response(self) -> Response {
        let status = match self.0 {
            "server_error" => StatusCode::INTERNAL_SERVER_ERROR,
            "temporarily_unavailable" => StatusCode::TOO_MANY_REQUESTS,
            _ => StatusCode::BAD_REQUEST,
        };
        (
            status,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({ "error": self.0 })),
        )
            .into_response()
    }
}

#[derive(Debug, Deserialize)]
struct AuthorizeQuery {
    client_id: Option<String>,
    redirect_uri: Option<String>,
    response_type: Option<String>,
    scope: Option<String>,
    state: Option<String>,
    code_challenge: Option<String>,
    code_challenge_method: Option<String>,
    resource: Option<String>,
    resume: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ConsentForm {
    request: String,
    decision: String,
    /// One `scope:<name>` checkbox per optional scope the user left ticked.
    #[serde(flatten)]
    ticked: std::collections::HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct TokenForm {
    grant_type: Option<String>,
    client_id: Option<String>,
    code: Option<String>,
    redirect_uri: Option<String>,
    code_verifier: Option<String>,
    refresh_token: Option<String>,
    resource: Option<String>,
}

#[derive(Debug, Serialize)]
struct TokenResponse {
    access_token: String,
    token_type: &'static str,
    expires_in: i64,
    refresh_token: String,
    scope: String,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/oauth/authorize", get(authorize).post(consent))
        .route("/oauth/token", post(token))
        .route(
            "/oauth/register",
            post(register).layer(DefaultBodyLimit::max(REGISTER_BODY_LIMIT)),
        )
        .route(
            "/.well-known/oauth-protected-resource",
            get(protected_resource),
        )
        .route(
            "/.well-known/oauth-protected-resource/mcp",
            get(protected_resource),
        )
        .route(
            "/.well-known/oauth-authorization-server",
            get(authorization_server),
        )
}

/// The public origin, from GARMIN_FIT_APP_ORIGIN. Without it nothing can be advertised.
pub fn origin(state: &AppState) -> Result<&str, OAuthProtocolError> {
    state
        .app_origin
        .as_deref()
        .ok_or(OAuthProtocolError("server_error"))
}

pub fn mcp_resource(origin: &str) -> String {
    format!("{origin}/mcp")
}

/// RFC 8707 audience comparison on the canonical form (case-normalised host, no trailing slash).
fn is_mcp_resource(origin: &str, candidate: &str) -> bool {
    Url::parse(candidate)
        .is_ok_and(|url| url.as_str().trim_end_matches('/') == mcp_resource(origin))
}

async fn protected_resource(
    State(state): State<AppState>,
) -> Result<Json<Value>, OAuthProtocolError> {
    let origin = origin(&state)?;
    Ok(Json(json!({
        "resource": mcp_resource(origin),
        "authorization_servers": [origin],
        "scopes_supported": SCOPES.map(|(name, _)| name),
        "bearer_methods_supported": ["header"],
        "resource_name": "Runner's Garage",
    })))
}

async fn authorization_server(
    State(state): State<AppState>,
) -> Result<Json<Value>, OAuthProtocolError> {
    let origin = origin(&state)?;
    Ok(Json(json!({
        "issuer": origin,
        "authorization_endpoint": format!("{origin}/oauth/authorize"),
        "token_endpoint": format!("{origin}/oauth/token"),
        "registration_endpoint": format!("{origin}/oauth/register"),
        "scopes_supported": SCOPES.map(|(name, _)| name),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "token_endpoint_auth_methods_supported": ["none"],
        "code_challenge_methods_supported": ["S256"],
    })))
}

fn is_loopback(url: &Url) -> bool {
    url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
}

/// Claude's hosted callback, or a loopback URL (Claude Code picks an ephemeral port).
fn redirect_uri_allowed(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    url.fragment().is_none()
        && url.username().is_empty()
        && (value == CLAUDE_CALLBACK || is_loopback(&url))
}

/// Exact match, except loopback URLs ignore the port (RFC 8252 section 7.3).
fn redirect_uri_registered(registered: &[String], requested: &str) -> bool {
    let Ok(requested_url) = Url::parse(requested) else {
        return false;
    };
    registered.iter().any(|candidate| {
        candidate == requested
            || Url::parse(candidate).is_ok_and(|candidate| {
                is_loopback(&candidate)
                    && is_loopback(&requested_url)
                    && (candidate.host_str(), candidate.path(), candidate.query())
                        == (
                            requested_url.host_str(),
                            requested_url.path(),
                            requested_url.query(),
                        )
            })
    })
}

async fn register(
    State(state): State<AppState>,
    body: Result<Json<Value>, JsonRejection>,
) -> Result<Response, OAuthProtocolError> {
    let metadata_error = OAuthProtocolError("invalid_client_metadata");
    let Json(body) = body.map_err(|_| OAuthProtocolError("invalid_client_metadata"))?;
    let redirect_uris: Vec<String> = body["redirect_uris"]
        .as_array()
        .filter(|uris| !uris.is_empty() && uris.len() <= 10)
        .and_then(|uris| {
            uris.iter()
                .map(|uri| uri.as_str().map(str::to_owned))
                .collect()
        })
        .ok_or(OAuthProtocolError("invalid_redirect_uri"))?;
    if !redirect_uris
        .iter()
        .all(|uri| uri.len() <= MAX_REDIRECT_URI_BYTES && redirect_uri_allowed(uri))
    {
        return Err(OAuthProtocolError("invalid_redirect_uri"));
    }
    // Only public PKCE clients exist here.
    let only = |key: &str, allowed: &[&str]| {
        body[key].is_null()
            || body[key].as_array().is_some_and(|items| {
                items
                    .iter()
                    .all(|i| i.as_str().is_some_and(|i| allowed.contains(&i)))
            })
    };
    if !(body["token_endpoint_auth_method"].is_null()
        || body["token_endpoint_auth_method"] == "none")
        || !only("grant_types", &["authorization_code", "refresh_token"])
        || !only("response_types", &["code"])
    {
        return Err(metadata_error);
    }
    let client_name = body["client_name"].as_str().unwrap_or("MCP client");
    if client_name.chars().count() > MAX_CLIENT_NAME_CHARS {
        return Err(metadata_error);
    }
    let client_name = client_name.to_owned();
    let client_id = format!("rg_{}", &random_token()[..32]);
    if !db::insert_oauth_client(
        &state.db,
        &client_id,
        &client_name,
        &redirect_uris,
        MAX_UNCLAIMED_CLIENTS_PER_HOUR,
    )
    .await
    .map_err(|_| OAuthProtocolError("server_error"))?
    {
        return Err(OAuthProtocolError("temporarily_unavailable"));
    }
    Ok((
        StatusCode::CREATED,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "client_id": client_id,
            "client_id_issued_at": time::OffsetDateTime::now_utc().unix_timestamp(),
            "client_name": client_name,
            "redirect_uris": redirect_uris,
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        })),
    )
        .into_response())
}

/// Known scopes only, in the server's order; an empty result falls back to the read scope.
fn parse_scope(raw: Option<&str>) -> String {
    let requested: Vec<&str> = raw.unwrap_or("").split_whitespace().collect();
    let granted: Vec<&str> = SCOPES
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| requested.contains(name))
        .collect();
    if granted.is_empty() {
        READ_SCOPE.to_owned()
    } else {
        granted.join(" ")
    }
}

fn valid_challenge(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn valid_verifier(value: &str) -> bool {
    (43..=128).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~'))
}

async fn authorize(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<AuthorizeQuery>,
) -> Result<Response, OAuthProtocolError> {
    let origin = origin(&state)?;
    if [
        &query.client_id,
        &query.redirect_uri,
        &query.response_type,
        &query.scope,
        &query.state,
        &query.code_challenge,
        &query.code_challenge_method,
        &query.resource,
        &query.resume,
    ]
    .into_iter()
    .flatten()
    .any(|value| value.len() > MAX_PARAM_BYTES)
    {
        return Err(OAuthProtocolError("invalid_request"));
    }
    if let Some(resume) = query.resume.as_deref() {
        valid_session_user(&state, &jar)
            .await?
            .ok_or(OAuthProtocolError("invalid_grant"))?;
        let pending = db::find_oauth_login_request(&state.db, resume)
            .await
            .map_err(|_| OAuthProtocolError("server_error"))?
            .ok_or(OAuthProtocolError("invalid_grant"))?;
        return consent_page(&state, &pending, resume).await;
    }

    let client = match query.client_id.as_deref() {
        Some(id) => db::find_oauth_client(&state.db, id)
            .await
            .map_err(|_| OAuthProtocolError("server_error"))?,
        None => None,
    }
    .ok_or(OAuthProtocolError("invalid_request"))?;
    let redirect_uri = query
        .redirect_uri
        .as_deref()
        .filter(|uri| redirect_uri_registered(&client.redirect_uris, uri))
        .ok_or(OAuthProtocolError("invalid_request"))?;

    // The redirect URI is trusted from here on, so protocol errors go back to the client.
    let state_value = query.state.as_deref().unwrap_or("");
    let fail = |error: &str| {
        callback_redirect(redirect_uri, &[("error", error), ("state", state_value)])
            .map(IntoResponse::into_response)
    };
    let challenge = query.code_challenge.as_deref().unwrap_or("");
    if query.response_type.as_deref() != Some("code")
        || state_value.is_empty()
        || query.code_challenge_method.as_deref() != Some("S256")
        || !valid_challenge(challenge)
    {
        return fail("invalid_request");
    }
    let resource = match query.resource.as_deref() {
        Some(resource) if !is_mcp_resource(origin, resource) => return fail("invalid_target"),
        _ => mcp_resource(origin),
    };

    let pending = random_token();
    let request = OAuthLoginRequest {
        client_id: client.client_id,
        redirect_uri: redirect_uri.to_owned(),
        state: state_value.to_owned(),
        scope: parse_scope(query.scope.as_deref()),
        code_challenge: challenge.to_owned(),
        resource,
    };
    db::insert_oauth_login_request(
        &state.db,
        &pending,
        &request,
        &db::timestamp_now(),
        &db::timestamp_after(LOGIN_TTL_SECONDS),
    )
    .await
    .map_err(|_| OAuthProtocolError("server_error"))?;
    if valid_session_user(&state, &jar).await?.is_some() {
        consent_page(&state, &request, &pending).await
    } else {
        Ok(login_redirect(&pending))
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

async fn consent_page(
    state: &AppState,
    request: &OAuthLoginRequest,
    request_token: &str,
) -> Result<Response, OAuthProtocolError> {
    let client = db::find_oauth_client(&state.db, &request.client_id)
        .await
        .map_err(|_| OAuthProtocolError("server_error"))?
        .ok_or(OAuthProtocolError("invalid_grant"))?;
    let host = Url::parse(&request.redirect_uri)
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
        .unwrap_or_default();
    let scopes: String = SCOPES
        .iter()
        .filter(|(name, _)| request.scope.split(' ').any(|requested| requested == *name))
        .map(|(name, text)| {
            let state = if *name == READ_SCOPE { "checked disabled" } else { "checked" };
            format!(
                r#"<li><label><input type="checkbox" name="scope:{name}" {state}> {} <code>{name}</code></label></li>"#,
                escape(text)
            )
        })
        .collect();
    let page = format!(
        r#"<!doctype html><html lang="th"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>อนุญาตการเข้าถึง · Runner's Garage</title>
<style>body{{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.6}}
button{{font:inherit;padding:.6rem 1.2rem;margin-right:.5rem;cursor:pointer}}code{{color:#555}}</style></head>
<body><h1>อนุญาตการเข้าถึง</h1>
<p><strong>{name}</strong> (ส่งผลลัพธ์กลับไปที่ <code>{host}</code>) ขอสิทธิ์เข้าถึง Runner's Garage ในนามของคุณ:</p>
<form method="post" action="/oauth/authorize"><input type="hidden" name="request" value="{token}">
<p>เลือกสิทธิ์ที่จะอนุญาต (สิทธิ์อ่านจำเป็นต้องมี ส่วนที่เหลือเลือกได้):</p><ul style="list-style:none;padding:0">{scopes}</ul>
<button type="submit" name="decision" value="approve">อนุญาต</button>
<button type="submit" name="decision" value="deny">ไม่อนุญาต</button></form></body></html>"#,
        name = escape(&client.client_name),
        host = escape(&host),
        token = escape(request_token),
    );
    Ok((
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::X_FRAME_OPTIONS, "DENY"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
            ),
        ],
        Html(page),
    )
        .into_response())
}

/// The consent form post. It needs the signed-in session cookie (SameSite=Lax, so cross-site
/// forms do not carry it) and a request token that only the consent page reveals.
async fn consent(
    State(state): State<AppState>,
    jar: CookieJar,
    Form(form): Form<ConsentForm>,
) -> Result<Response, OAuthProtocolError> {
    let user_id = valid_session_user(&state, &jar)
        .await?
        .ok_or(OAuthProtocolError("invalid_grant"))?;
    let pending = db::consume_oauth_login_request(&state.db, &form.request)
        .await
        .map_err(|_| OAuthProtocolError("server_error"))?
        .ok_or(OAuthProtocolError("invalid_grant"))?;
    let granted = SCOPES
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| {
            pending.scope.split(' ').any(|requested| requested == *name)
                && (*name == READ_SCOPE || form.ticked.contains_key(&format!("scope:{name}")))
        })
        .collect::<Vec<_>>()
        .join(" ");
    if form.decision != "approve" || granted.is_empty() {
        return Ok(callback_redirect(
            &pending.redirect_uri,
            &[("error", "access_denied"), ("state", &pending.state)],
        )?
        .into_response());
    }
    let code = random_token();
    db::insert_authorization_code(
        &state.db,
        &code,
        &OAuthAuthorizationCode {
            grant: OAuthGrant {
                client_id: pending.client_id,
                user_id,
                scope: granted,
                resource: pending.resource,
            },
            redirect_uri: pending.redirect_uri.clone(),
            code_challenge: pending.code_challenge,
        },
        &db::timestamp_now(),
        &db::timestamp_after(CODE_TTL_SECONDS),
    )
    .await
    .map_err(|_| OAuthProtocolError("server_error"))?;
    Ok(callback_redirect(
        &pending.redirect_uri,
        &[("code", &code), ("state", &pending.state)],
    )?
    .into_response())
}

async fn token(
    State(state): State<AppState>,
    Form(form): Form<TokenForm>,
) -> Result<Response, OAuthProtocolError> {
    let origin = origin(&state)?;
    let client_id = form
        .client_id
        .as_deref()
        .ok_or(OAuthProtocolError("invalid_client"))?;
    db::find_oauth_client(&state.db, client_id)
        .await
        .map_err(|_| OAuthProtocolError("server_error"))?
        .ok_or(OAuthProtocolError("invalid_client"))?;
    let missing = || OAuthProtocolError("invalid_request");
    let access_token = random_token();
    let refresh_token = random_token();
    let created_at = db::timestamp_now();
    let (access_expires, refresh_expires) = (
        db::timestamp_after(ACCESS_TTL_SECONDS),
        db::timestamp_after(REFRESH_TTL_SECONDS),
    );
    let grant = match form.grant_type.as_deref().ok_or_else(missing)? {
        "authorization_code" => {
            let code = form.code.as_deref().ok_or_else(missing)?;
            let redirect_uri = form.redirect_uri.as_deref().ok_or_else(missing)?;
            let verifier = form.code_verifier.as_deref().ok_or_else(missing)?;
            let issued = db::consume_authorization_code(&state.db, code, client_id, redirect_uri)
                .await
                .map_err(|_| OAuthProtocolError("server_error"))?
                .ok_or(OAuthProtocolError("invalid_grant"))?;
            let digest = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
            if !valid_verifier(verifier) || digest != issued.code_challenge {
                return Err(OAuthProtocolError("invalid_grant"));
            }
            if form
                .resource
                .as_deref()
                .is_some_and(|resource| !is_mcp_resource(origin, resource))
            {
                return Err(OAuthProtocolError("invalid_target"));
            }
            db::insert_token_pair(
                &state.db,
                &access_token,
                &refresh_token,
                &issued.grant,
                &created_at,
                &access_expires,
                &refresh_expires,
            )
            .await
            .map_err(|_| OAuthProtocolError("server_error"))?;
            issued.grant
        }
        "refresh_token" => db::rotate_refresh_token(
            &state.db,
            form.refresh_token.as_deref().ok_or_else(missing)?,
            client_id,
            &access_token,
            &refresh_token,
            &created_at,
            &access_expires,
            &refresh_expires,
        )
        .await
        .map_err(|_| OAuthProtocolError("server_error"))?
        .ok_or(OAuthProtocolError("invalid_grant"))?,
        _ => return Err(OAuthProtocolError("unsupported_grant_type")),
    };
    Ok((
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::PRAGMA, "no-cache"),
        ],
        Json(TokenResponse {
            access_token,
            token_type: "Bearer",
            expires_in: ACCESS_TTL_SECONDS,
            refresh_token,
            scope: grant.scope,
        }),
    )
        .into_response())
}

fn random_token() -> String {
    let mut bytes = [0_u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

async fn valid_session_user(
    state: &AppState,
    jar: &CookieJar,
) -> Result<Option<uuid::Uuid>, OAuthProtocolError> {
    let Some(token) = jar
        .get(SESSION_COOKIE)
        .map(|cookie| cookie.value().to_owned())
    else {
        return Ok(None);
    };
    let user = session_user(&state.db, &token)
        .await
        .map_err(|_| OAuthProtocolError("server_error"))?;
    match user {
        Some(user) if user.status != UserStatus::Approved => {
            Err(OAuthProtocolError("access_denied"))
        }
        // Needs the policy checkbox: send them through the web sign-in again, which records it.
        Some(user) if user.privacy_consent_required => Ok(None),
        user => Ok(user.map(|user| user.id)),
    }
}

fn login_redirect(token: &str) -> Response {
    let query = form_urlencoded::Serializer::new(String::new())
        .append_pair("continue", token)
        .finish();
    Redirect::to(&format!("/sign-in?{query}")).into_response()
}

fn callback_redirect(base: &str, pairs: &[(&str, &str)]) -> Result<Redirect, OAuthProtocolError> {
    let mut url = Url::parse(base).map_err(|_| OAuthProtocolError("invalid_request"))?;
    {
        let mut query = url.query_pairs_mut();
        for (key, value) in pairs {
            query.append_pair(key, value);
        }
    }
    Ok(Redirect::to(url.as_str()))
}

//! The moderation routes, served to Race Editors here and to the Admin by `admin_races`.

use axum::{
    Json, Router,
    extract::{FromRequestParts, Path, Query, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sqlx::PgConnection;

use crate::{
    admin::AdminSession,
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    races::{
        database,
        events::{self, Actor, Event},
        moderation,
    },
};

/// Who a shared handler is serving.
pub trait Caller: FromRequestParts<AppState, Rejection = ApiError> + Send + 'static {
    /// The signed-in runner; none for the Admin.
    fn user_id(&self) -> Option<String>;
}

impl Caller for AuthenticatedUser {
    fn user_id(&self) -> Option<String> {
        Some(self.user_id.to_string())
    }
}

impl Caller for AdminSession {
    fn user_id(&self) -> Option<String> {
        None
    }
}

/// Reads the role on every request, so removing it takes effect on the next one.
pub async fn actor(conn: &mut PgConnection, user_id: Option<String>) -> Result<Actor, ApiError> {
    match user_id {
        Some(id) => Actor::for_user(conn, &id).await,
        None => Ok(Actor::Admin),
    }
}

/// The Admin has no runner session, so its covers are served by its own image route.
pub fn answer(actor: &Actor, mut value: Value) -> Json<Value> {
    if matches!(actor, Actor::Admin) {
        admin_covers(&mut value);
    }
    Json(value)
}

fn admin_covers(value: &mut Value) {
    match value {
        Value::Object(fields) => {
            for (name, field) in fields {
                if name == "cover"
                    && let Some(id) = field.get("id").and_then(Value::as_str)
                {
                    field["url"] = format!("/api/admin/races/images/{id}").into();
                } else {
                    admin_covers(field);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(admin_covers),
        _ => {}
    }
}

pub fn event_answer(actor: &Actor, event: &Event) -> Json<Value> {
    answer(actor, json!({"event": events::event_json(event)}))
}

pub fn body<T: DeserializeOwned>(result: Result<Json<T>, JsonRejection>) -> Result<T, ApiError> {
    result
        .map(|Json(value)| value)
        .map_err(|_| events::invalid_request())
}

/// The moderation paths under `base`.
pub fn routes<C: Caller>(base: &str) -> Router<AppState> {
    Router::new()
        .route(&format!("{base}/proposals"), get(proposals::<C>))
        .route(&format!("{base}/proposals/{{id}}"), post(decide::<C>))
        .route(&format!("{base}/events/{{id}}/hidden"), post(hide::<C>))
        .route(&format!("{base}/events/{{id}}/merge"), post(merge::<C>))
        .route(&format!("{base}/events/{{id}}/restore"), post(restore::<C>))
}

pub fn router() -> Router<AppState> {
    routes::<AuthenticatedUser>("/api/v2/race-moderation")
        .route(
            "/api/v2/race-moderation/events",
            get(list::<AuthenticatedUser>),
        )
        .route(
            "/api/v2/race-moderation/events/{id}",
            get(review::<AuthenticatedUser>),
        )
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

async fn proposals<C: Caller>(
    caller: C,
    State(state): State<AppState>,
) -> Result<Json<Value>, ApiError> {
    let user = caller.user_id();
    let mut conn = state.db.acquire().await.map_err(database)?;
    let actor = actor(&mut conn, user).await?;
    let proposals = moderation::proposals(&mut conn, &actor).await?;
    Ok(answer(&actor, json!({"proposals": proposals})))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Decision {
    Approve,
    Reject,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DecisionBody {
    decision: Decision,
}

async fn decide<C: Caller>(
    caller: C,
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<DecisionBody>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let user = caller.user_id();
    let approve = matches!(body(payload)?.decision, Decision::Approve);
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = actor(&mut tx, user).await?;
    moderation::decide(&mut tx, &actor, &id, approve).await?;
    tx.commit().await.map_err(database)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HiddenBody {
    hidden: bool,
}

async fn hide<C: Caller>(
    caller: C,
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<HiddenBody>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let user = caller.user_id();
    let hidden = body(payload)?.hidden;
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = actor(&mut tx, user).await?;
    moderation::set_hidden(&mut tx, &actor, &id, hidden).await?;
    tx.commit().await.map_err(database)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MergeBody {
    into: String,
}

async fn merge<C: Caller>(
    caller: C,
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<MergeBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let user = caller.user_id();
    let into = body(payload)?.into;
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = actor(&mut tx, user).await?;
    let (event, conflicts) = moderation::merge(&mut tx, &actor, &id, &into).await?;
    tx.commit().await.map_err(database)?;
    Ok(answer(
        &actor,
        json!({"event": events::event_json(&event), "conflicts": conflicts}),
    ))
}

pub async fn review<C: Caller>(
    caller: C,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let user = caller.user_id();
    let mut conn = state.db.acquire().await.map_err(database)?;
    let actor = actor(&mut conn, user).await?;
    let review = moderation::review(&mut conn, &actor, &id).await?;
    Ok(answer(&actor, review))
}

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    q: String,
    hidden: Option<u8>,
}

pub async fn list<C: Caller>(
    caller: C,
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
) -> Result<Json<Value>, ApiError> {
    let user = caller.user_id();
    let mut conn = state.db.acquire().await.map_err(database)?;
    let actor = actor(&mut conn, user).await?;
    let events = moderation::list(&mut conn, &actor, &query.q, query.hidden == Some(1)).await?;
    Ok(answer(&actor, json!({"events": events})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RestoreBody {
    history_id: String,
}

async fn restore<C: Caller>(
    caller: C,
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<RestoreBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let user = caller.user_id();
    let history_id = body(payload)?.history_id;
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = actor(&mut tx, user).await?;
    let event = moderation::restore(&mut tx, &actor, &id, &history_id).await?;
    tx.commit().await.map_err(database)?;
    Ok(event_answer(&actor, &event))
}

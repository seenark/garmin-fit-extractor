//! The Race Event library as signed-in runners use it (ADR 0022).
use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    races::{
        database,
        events::{self, Actor, Change, Edit, EventBody},
        listing::{self, ListQuery},
        places, today, visibility,
    },
    routes::{race_moderation::body, race_name},
};
use axum::{
    Json, Router,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::StatusCode,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, Row};
use std::collections::{HashMap, HashSet};

/// Longest calendar range one request answers.
const MAX_RANGE_DAYS: i64 = 400;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/race-events", get(calendar).post(add))
        .route("/api/v2/race-events/search", get(search))
        .route("/api/v2/race-events/list", get(list))
        .route("/api/v2/race-events/next", get(next))
        .route("/api/v2/race-events/similar", post(similar))
        .route(
            "/api/v2/race-events/{id}",
            get(detail).patch(update).delete(remove),
        )
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn query<T>(result: Result<Query<T>, QueryRejection>) -> Result<T, ApiError> {
    result
        .map(|Query(value)| value)
        .map_err(|_| events::invalid_request())
}

pub fn change_json(change: Change) -> Json<Value> {
    Json(match change {
        Change::Applied(event) => {
            json!({"result": "applied", "event": events::event_json(&event)})
        }
        Change::Deleted => json!({"result": "deleted"}),
        Change::Proposed(proposal) => json!({"result": "proposed", "proposal": proposal}),
    })
}

fn listed(found: &[events::Event]) -> Json<Value> {
    Json(json!({"events": found.iter().map(events::event_json).collect::<Vec<_>>()}))
}

/// The three provinces where the runner's runs of the last year started most often, most often first.
async fn frequent_provinces(
    conn: &mut PgConnection,
    owner: &str,
) -> Result<Vec<&'static str>, ApiError> {
    let rows = sqlx::query("SELECT (a.summary_projection->'routeShape'->'points'->0)::text AS point, (a.summary_projection->'frame')::text AS frame \
        FROM runs_activities a WHERE a.owner_id=$1 AND a.local_date > $2::date - 365 \
        AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id)")
        .bind(owner)
        .bind(today().to_string())
        .fetch_all(conn)
        .await
        .map_err(database)?;
    let mut runs: HashMap<&'static str, u32> = HashMap::new();
    for row in &rows {
        if let Some((lat, lon)) = race_name::stored_start(row.get("point"), row.get("frame"))
            && let Some(province) = places::province_at(lat, lon)
        {
            *runs.entry(province).or_default() += 1;
        }
    }
    let mut ranked: Vec<_> = runs.into_iter().collect();
    ranked.sort_by_key(|(province, count)| (std::cmp::Reverse(*count), *province));
    Ok(ranked
        .into_iter()
        .take(3)
        .map(|(province, _)| province)
        .collect())
}

#[derive(Deserialize)]
struct Range {
    from: String,
    to: String,
}

async fn calendar(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    range: Result<Query<Range>, QueryRejection>,
) -> Result<Json<Value>, ApiError> {
    let Range { from, to } = query(range)?;
    let days = events::date(&from)
        .zip(events::date(&to))
        .map(|(from, to)| (to - from).num_days());
    if !days.is_some_and(|days| (0..=MAX_RANGE_DAYS).contains(&days)) {
        return Err(events::invalid_request());
    }
    let viewer = user_id.to_string();
    let mut conn = state.db.acquire().await.map_err(database)?;
    let found = events::on_days(&mut conn, &viewer, &from, &to).await?;
    let mine: HashSet<String> =
        sqlx::query_scalar::<_, String>("SELECT event_id FROM race_entries WHERE owner_id=$1")
            .bind(&viewer)
            .fetch_all(&mut *conn)
            .await
            .map_err(database)?
            .into_iter()
            .collect();
    let near = if found.is_empty() {
        Vec::new()
    } else {
        frequent_provinces(&mut conn, &viewer).await?
    };
    let mut found: Vec<_> = found
        .into_iter()
        .map(|event| {
            let mine = mine.contains(&event.id);
            let near = event.province.as_deref().is_some_and(|p| near.contains(&p));
            (mine, near, event)
        })
        .collect();
    // Already in name order, which this stable sort keeps within each group.
    found.sort_by_key(|(mine, near, _)| (!mine, !near));
    let found: Vec<Value> = found
        .into_iter()
        .map(|(mine, near, event)| {
            let mut answer = events::event_json(&event);
            answer["mine"] = mine.into();
            answer["near"] = near.into();
            answer
        })
        .collect();
    Ok(Json(json!({ "events": found })))
}

#[derive(Deserialize)]
struct Listing {
    #[serde(default)]
    q: String,
    #[serde(default)]
    provinces: String,
    #[serde(default)]
    groups: String,
    cursor: Option<String>,
    when: Option<String>,
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    params: Result<Query<Listing>, QueryRejection>,
) -> Result<Json<Value>, ApiError> {
    let Listing {
        q,
        provinces,
        groups,
        cursor,
        when,
    } = query(params)?;
    let asked = ListQuery::parse(&q, &provinces, &groups, cursor.as_deref(), when.as_deref())?;
    let first = asked.first_page();
    let viewer = user_id.to_string();
    let mut conn = state.db.acquire().await.map_err(database)?;
    let page = listing::page(&mut conn, &viewer, asked).await?;
    let frequent = if first {
        Some(frequent_provinces(&mut conn, &viewer).await?)
    } else {
        None
    };
    let events: Vec<Value> = page
        .events
        .into_iter()
        .map(|listed| {
            let mut answer = events::event_json(&listed.event);
            answer["mine"] = listed.mine.into();
            answer["past"] = listed.past.into();
            answer
        })
        .collect();
    Ok(Json(json!({
        "events": events,
        "nextCursor": page.next_cursor,
        "today": page.today,
        "frequentProvinces": frequent,
    })))
}

async fn next(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let viewer = user_id.to_string();
    let mut conn = state.db.acquire().await.map_err(database)?;
    if let Some(mine) = listing::entered(&mut conn, &viewer).await? {
        return Ok(Json(json!({"next": {
            "reason": "entered",
            "event": events::event_json(&mine.event),
            "entry": {"id": mine.entry_id, "raceDate": mine.race_date},
        }})));
    }
    let near = frequent_provinces(&mut conn, &viewer).await?;
    let found = match listing::soonest(&mut conn, &viewer, Some(&near)).await? {
        Some(event) => Some(("near", event)),
        None => listing::soonest(&mut conn, &viewer, None)
            .await?
            .map(|event| ("anywhere", event)),
    };
    let next = found.map(|(reason, event)| {
        json!({"reason": reason, "event": events::event_json(&event), "entry": null})
    });
    Ok(Json(json!({ "next": next })))
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
    around: Option<String>,
    limit: Option<i64>,
}

async fn search(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    params: Result<Query<Search>, QueryRejection>,
) -> Result<Json<Value>, ApiError> {
    let Search { q, around, limit } = query(params)?;
    let mut conn = state.db.acquire().await.map_err(database)?;
    let found = events::search(
        &mut conn,
        &user_id.to_string(),
        &q,
        around.as_deref(),
        limit.unwrap_or(20),
    )
    .await?;
    Ok(listed(&found))
}

async fn similar(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<EventBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let event = body(payload)?;
    let mut conn = state.db.acquire().await.map_err(database)?;
    let found = events::similar(&mut conn, &user_id.to_string(), &event).await?;
    Ok(listed(&found))
}

async fn add(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<EventBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let event = body(payload)?;
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = Actor::for_user(&mut tx, &user_id.to_string()).await?;
    let event = events::add(&mut tx, &actor, event).await?;
    tx.commit().await.map_err(database)?;
    Ok((StatusCode::CREATED, Json(events::event_json(&event))))
}

async fn detail(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        detail_json(&mut conn, &user_id.to_string(), &id).await?,
    ))
}

/// The event page as `viewer` gets it, here and over MCP.
pub async fn detail_json(
    conn: &mut PgConnection,
    viewer: &str,
    id: &str,
) -> Result<Value, ApiError> {
    let event = events::load(conn, viewer, id).await?;
    let actor = Actor::for_user(conn, viewer).await?;
    let entry = events::entry_of(conn, viewer, &event.id).await?;
    let direct = events::can_edit_directly(conn, &actor, &event).await?;
    let proposal = sqlx::query("SELECT id, kind, status, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at \
        FROM race_event_proposals WHERE event_id=$1 AND proposer_id=$2 AND status<>'replaced' ORDER BY race_event_proposals.created_at DESC, id DESC LIMIT 1")
        .bind(&event.id)
        .bind(viewer)
        .fetch_optional(&mut *conn)
        .await
        .map_err(database)?
        .map(|row| {
            json!({
                "id": row.get::<String, _>("id"),
                "kind": row.get::<String, _>("kind"),
                "status": row.get::<String, _>("status"),
                "createdAt": row.get::<String, _>("created_at"),
            })
        });
    let runners = visibility::runners(conn, viewer, &event.id).await?;
    Ok(json!({
        "event": events::event_json(&event),
        "entry": entry.map(|id| json!({"id": id})),
        "canEditDirectly": direct,
        "canModerate": actor.moderates(),
        "proposal": proposal,
        "runners": runners,
    }))
}

async fn update(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
    payload: Result<Json<Map<String, Value>>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let mut fields = body(payload)?;
    let version = events::take_version(&mut fields).ok_or_else(events::invalid_request)?;
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = Actor::for_user(&mut tx, &user_id.to_string()).await?;
    let change = events::change(&mut tx, &actor, &id, Some(version), Edit::Fields(fields)).await?;
    tx.commit().await.map_err(database)?;
    Ok(change_json(change))
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let mut tx = state.db.begin().await.map_err(database)?;
    let actor = Actor::for_user(&mut tx, &user_id.to_string()).await?;
    let change = events::change(&mut tx, &actor, &id, None, Edit::Delete).await?;
    tx.commit().await.map_err(database)?;
    Ok(change_json(change))
}

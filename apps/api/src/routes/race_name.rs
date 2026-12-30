//! Race Name (ADR 0020): the runner's own name for a Race, else the one other runners gave the same event.
use crate::{
    app::AppState,
    auth::{AuthenticatedUser, PRIVACY_VERSION, TEST_ACCOUNT_ID},
    error::ApiError,
};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::put,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Longest Race Name, in `char`s.
const MAX_CHARS: usize = 60;
/// Two Races on one local date that start at most this far apart are the same event.
const SAME_EVENT_METERS: f64 = 1_000.0;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/runs/{id}/race-name", put(set))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}
fn invalid() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "INVALID_RACE_NAME",
        "Request body must be {\"raceName\": string | null}: at most 60 characters, without control characters.",
    )
}
fn not_a_race() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "NOT_A_RACE",
        "Only a Race can have a Race Name.",
    )
}

/// Whether a Run Type name marks a Race. Same rule as the web's `isRaceRunType` (apps/web/src/lib/emblem.ts);
/// both are held to apps/web/src/lib/race-run-type-examples.json.
pub fn is_race(run_type: &str) -> bool {
    let name = run_type.to_lowercase();
    name.contains("race") || name.contains("แข่ง")
}

/// All a client learns about a name: never who gave it, how many, where or when.
#[derive(Serialize)]
pub struct RaceName {
    pub name: String,
    pub source: &'static str,
}

/// One of the viewer's own Races.
pub struct Race {
    pub id: String,
    /// Local date, YYYY-MM-DD.
    pub day: String,
    pub own: Option<String>,
    /// Where it started; without it no name is shared with this Race.
    pub start: Option<(f64, f64)>,
}

/// (latitude, longitude) of a stored Route Shape's first point, placed in its map frame.
pub fn start(point: &Value, frame: &Value) -> Option<(f64, f64)> {
    let (u, v) = (point[0].as_f64()?, point[1].as_f64()?);
    let edge = |side: &str| frame[side].as_f64();
    let (north, south) = (edge("north")?, edge("south")?);
    let (west, east) = (edge("west")?, edge("east")?);
    Some((north - v * (north - south), west + u * (east - west)))
}

/// `start` from the two JSON texts a query selects out of `summary_projection`; NULL or unreadable is no start.
pub fn stored_start(point: Option<String>, frame: Option<String>) -> Option<(f64, f64)> {
    let parse = |text: Option<String>| {
        text.and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .unwrap_or(Value::Null)
    };
    start(&parse(point), &parse(frame))
}

/// Great-circle distance between two (latitude, longitude) points.
fn meters(a: (f64, f64), b: (f64, f64)) -> f64 {
    let (from, to) = (a.0.to_radians(), b.0.to_radians());
    let h = ((to - from) / 2.0).sin().powi(2)
        + from.cos() * to.cos() * ((b.1 - a.1).to_radians() / 2.0).sin().powi(2);
    2.0 * 6_371_008.8 * h.sqrt().asin()
}

/// Another runner's start, moved to the middle of a cell of about 220 m. The true start would let someone find it exactly,
/// by importing runs around it and watching where the name stops appearing. It makes the 1 km limit about 150 m uncertain.
fn blurred((lat, lon): (f64, f64)) -> (f64, f64) {
    let cell = |degrees: f64| ((degrees / 0.002).floor() + 0.5) * 0.002;
    (cell(lat), cell(lon))
}

/// Named runs on the given dates of other Approved owners who accepted the current Privacy Policy. The Test Account's
/// invented names never reach a runner. The Run Type join mirrors `activity_run_type::effective_for`, across owners.
const CANDIDATES: &str = "SELECT c.local_date::text AS day, c.owner_id, c.race_name, \
    (EXTRACT(EPOCH FROM c.race_name_set_at)*1000000)::bigint AS set_at, COALESCE(own.name,pt.name) AS run_type, \
    (c.summary_projection->'routeShape'->'points'->0)::text AS point, (c.summary_projection->'frame')::text AS frame \
    FROM runs_activities c \
    JOIN users u ON u.id=c.owner_id AND u.status='Approved' AND u.privacy_version=$3 AND u.id<>$4 \
    LEFT JOIN run_types own ON own.id=c.run_type_id AND own.owner_id=c.owner_id \
    LEFT JOIN LATERAL (SELECT rt.name FROM planned_workouts p JOIN run_types rt ON rt.id=p.run_type_id AND rt.owner_id=p.owner_id \
    WHERE p.owner_id=c.owner_id AND p.matched_run_activity_id=c.id LIMIT 1) pt ON true \
    WHERE c.race_name IS NOT NULL AND c.local_date = ANY($2::text[]::date[]) AND c.owner_id<>$1 \
    AND c.processing_status='ready' AND c.current_manifest_id IS NOT NULL \
    AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=c.id)";

struct Candidate {
    day: String,
    owner: String,
    name: String,
    set_at: i64,
    start: (f64, f64),
}

/// The effective Race Name of each of the viewer's Races; unnamed ones are absent. Other runners' names
/// are read once for all Races, and only when one of them has no name of its own.
pub async fn names(
    pool: &sqlx::PgPool,
    viewer: &str,
    races: &[Race],
) -> Result<HashMap<String, RaceName>, ApiError> {
    let dates: Vec<&str> = races
        .iter()
        .filter(|race| race.own.is_none() && race.start.is_some())
        .map(|race| race.day.as_str())
        .collect();
    let mut candidates = Vec::new();
    if !dates.is_empty() {
        let rows = sqlx::query(CANDIDATES)
            .bind(viewer)
            .bind(dates)
            .bind(PRIVACY_VERSION)
            .bind(TEST_ACCOUNT_ID.to_string())
            .fetch_all(pool)
            .await
            .map_err(database)?;
        for row in &rows {
            let run_type: Option<String> = row.try_get("run_type").map_err(database)?;
            if !run_type.is_some_and(|name| is_race(&name)) {
                continue;
            }
            let point = row.try_get("point").map_err(database)?;
            let frame = row.try_get("frame").map_err(database)?;
            let Some(start) = stored_start(point, frame) else {
                continue;
            };
            candidates.push(Candidate {
                day: row.try_get("day").map_err(database)?,
                owner: row.try_get("owner_id").map_err(database)?,
                name: row.try_get("race_name").map_err(database)?,
                set_at: row.try_get("set_at").map_err(database)?,
                start: blurred(start),
            });
        }
    }
    Ok(races
        .iter()
        .filter_map(|race| {
            let found = match &race.own {
                Some(name) => RaceName {
                    name: name.clone(),
                    source: "own",
                },
                None => RaceName {
                    name: shared(race, &candidates)?.to_owned(),
                    source: "shared",
                },
            };
            Some((race.id.clone(), found))
        })
        .collect())
}

/// The name most owners gave this Race's event; on a tie the one set earliest, then the lower name.
/// Distance is measured from the viewer's Race only, so matches never chain.
fn shared<'a>(race: &Race, candidates: &'a [Candidate]) -> Option<&'a str> {
    let from = race.start?;
    let mut votes: HashMap<&str, (HashSet<&str>, i64)> = HashMap::new();
    for c in candidates {
        if c.day == race.day && meters(from, c.start) <= SAME_EVENT_METERS {
            let (owners, earliest) = votes
                .entry(&c.name)
                .or_insert_with(|| (HashSet::new(), c.set_at));
            owners.insert(&c.owner);
            *earliest = (*earliest).min(c.set_at);
        }
    }
    votes
        .into_iter()
        .min_by_key(|(name, (owners, earliest))| {
            (std::cmp::Reverse(owners.len()), *earliest, *name)
        })
        .map(|(name, _)| name)
}

/// Trims, collapses whitespace and drops invisible characters, so that no name is blank and none looks like another; `None` clears the name.
fn clean(raw: &str) -> Result<Option<String>, ApiError> {
    let forbidden = |c: char| {
        (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
    };
    if raw.contains(forbidden) {
        return Err(invalid());
    }
    let visible = raw.replace(
        ['\u{200B}', '\u{200E}', '\u{200F}', '\u{2060}', '\u{FEFF}'],
        "",
    );
    let name = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.chars().count() > MAX_CHARS {
        return Err(invalid());
    }
    Ok((!name.is_empty()).then_some(name))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Body {
    race_name: Option<String>,
}

async fn set(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
    payload: Result<Json<Body>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let activity = Uuid::parse_str(&activity)
        .map_err(|_| ApiError::not_found())?
        .to_string();
    let Json(Body { race_name }) = payload.map_err(|_| invalid())?;
    let name = clean(race_name.as_deref().unwrap_or_default())?;
    let owner = user_id.to_string();
    let race =
        super::activity_run_type::effective_for(&state.db, &owner, std::slice::from_ref(&activity))
            .await?
            .get(&activity)
            .is_some_and(|run_type| is_race(&run_type.name));
    if name.is_some() && !race {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM runs_activities a WHERE a.owner_id=$1 AND a.id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id))")
            .bind(&owner)
            .bind(&activity)
            .fetch_one(&state.db)
            .await
            .map_err(database)?;
        return Err(if exists {
            not_a_race()
        } else {
            ApiError::not_found()
        });
    }
    // Saving the same name again keeps when it was first set, which breaks ties between runners.
    let row = sqlx::query("UPDATE runs_activities SET race_name=$3::text, race_name_set_at=CASE WHEN $3::text IS NULL THEN NULL WHEN race_name=$3::text THEN race_name_set_at ELSE now() END \
        WHERE owner_id=$1 AND id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=runs_activities.id) \
        RETURNING local_date::text AS day, (summary_projection->'routeShape'->'points'->0)::text AS point, (summary_projection->'frame')::text AS frame")
        .bind(&owner)
        .bind(&activity)
        .bind(&name)
        .fetch_optional(&state.db)
        .await
        .map_err(database)?
        .ok_or_else(ApiError::not_found)?;
    let found = if race {
        let own = Race {
            id: activity.clone(),
            day: row.try_get("day").map_err(database)?,
            own: name,
            start: stored_start(
                row.try_get("point").map_err(database)?,
                row.try_get("frame").map_err(database)?,
            ),
        };
        names(&state.db, &owner, &[own]).await?.remove(&activity)
    } else {
        None
    };
    Ok(Json(json!({ "raceName": found })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn race_rule_agrees_with_the_shared_examples() {
        let examples: Vec<Value> = serde_json::from_str(include_str!(
            "../../../web/src/lib/race-run-type-examples.json"
        ))
        .unwrap();
        assert!(!examples.is_empty());
        for example in examples {
            let name = example["name"].as_str().unwrap();
            assert_eq!(
                is_race(name),
                example["race"].as_bool().unwrap(),
                "{name:?}"
            );
        }
    }
}

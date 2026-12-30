//! Race Name (ADR 0022): the name of a Race, the runner's own one first. It is shown to nobody else.
use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError, races::matching};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::put,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

/// Longest own Race Name, in `char`s.
const MAX_CHARS: usize = 60;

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

#[derive(Serialize)]
pub struct RaceName {
    pub name: String,
    /// `own` or `event`.
    pub source: &'static str,
}

/// (latitude, longitude) of a stored Route Shape's first point, placed in its map frame.
fn start(point: &Value, frame: &Value) -> Option<(f64, f64)> {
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

/// Trims, collapses whitespace and drops invisible characters, so that no name is blank and none looks like another.
/// `None` for a forbidden character or more than `max` characters; `Some(None)` for a name with nothing in it.
pub fn clean(raw: &str, max: usize) -> Option<Option<String>> {
    let forbidden = |c: char| {
        (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
    };
    if raw.contains(forbidden) {
        return None;
    }
    let visible = raw.replace(
        ['\u{200B}', '\u{200E}', '\u{200F}', '\u{2060}', '\u{FEFF}'],
        "",
    );
    let name = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    (name.chars().count() <= max).then(|| (!name.is_empty()).then_some(name))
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
    let name = clean(race_name.as_deref().unwrap_or_default(), MAX_CHARS).ok_or_else(invalid)?;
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
    let updated = sqlx::query("UPDATE runs_activities SET race_name=$3 WHERE owner_id=$1 AND id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=runs_activities.id)")
        .bind(&owner)
        .bind(&activity)
        .bind(&name)
        .execute(&state.db)
        .await
        .map_err(database)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::not_found());
    }
    let mut conn = state.db.acquire().await.map_err(database)?;
    let found = matching::for_runs(&mut conn, &owner, std::slice::from_ref(&activity))
        .await?
        .remove(&activity)
        .and_then(|race| race.name);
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

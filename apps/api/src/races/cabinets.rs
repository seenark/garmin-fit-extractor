//! Medal Cabinets: the owner's settings, and what others can list, search and open.
use super::{
    database,
    entries::{Outcome, distance_of, event_jsons, personal_bests, sent},
    events::Actor,
    files, today,
    visibility::{self, Of, Seen, cabinet_visible, image_url, seen_from, visible},
};
use crate::{
    auth::{PRIVACY_VERSION, TEST_ACCOUNT_ID},
    error::ApiError,
    routes::race_name,
};
use axum::http::StatusCode;
use chrono::{DateTime, SecondsFormat};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};
use std::collections::HashMap;
use uuid::Uuid;

const MIN_NAME_CHARS: usize = 2;
const MAX_NAME_CHARS: usize = 40;
const PAGE: usize = 20;

pub fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Race cabinet was not found.",
    )
}
pub fn entry_not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Race entry was not found.",
    )
}
pub fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_RACE_CABINET", message)
}
fn invalid_search() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "INVALID_RACE_SEARCH",
        "Search with at least 2 characters and a cursor from the last page.",
    )
}

/// `{id,url,width,height}` of a picture; needs columns picture_id, width, height.
fn picture(row: &PgRow) -> Value {
    row.get::<Option<String>, _>("picture_id")
        .map_or(Value::Null, |id| {
            json!({
                "url": image_url(&id),
                "id": id,
                "width": row.get::<i32, _>("width"),
                "height": row.get::<i32, _>("height"),
            })
        })
}

/// The owner's cabinet id, creating the cabinet on first use.
pub async fn ensure(conn: &mut PgConnection, owner: &str) -> Result<String, ApiError> {
    sqlx::query(
        "INSERT INTO race_cabinets(id,owner_id) VALUES($1,$2) ON CONFLICT (owner_id) DO NOTHING",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(owner)
    .execute(&mut *conn)
    .await
    .map_err(database)?;
    sqlx::query_scalar("SELECT id FROM race_cabinets WHERE owner_id=$1")
        .bind(owner)
        .fetch_one(conn)
        .await
        .map_err(database)
}

/// The owner's own cabinet settings.
pub async fn mine(conn: &mut PgConnection, owner: &str) -> Result<Value, ApiError> {
    ensure(conn, owner).await?;
    let row = sqlx::query("SELECT c.id, c.name, c.is_public, c.picture_id, i.width, i.height FROM race_cabinets c LEFT JOIN race_images i ON i.id=c.picture_id WHERE c.owner_id=$1")
        .bind(owner)
        .fetch_one(conn)
        .await
        .map_err(database)?;
    Ok(json!({
        "id": row.get::<String, _>("id"),
        "name": row.get::<Option<String>, _>("name"),
        "isPublic": row.get::<bool, _>("is_public"),
        "picture": picture(&row),
    }))
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct CabinetBody {
    #[serde(deserialize_with = "sent")]
    pub name: Option<Option<String>>,
    #[serde(deserialize_with = "sent")]
    pub is_public: Option<Option<bool>>,
    #[serde(deserialize_with = "sent")]
    pub picture_id: Option<Option<String>>,
}

fn clean_name(raw: &str) -> Result<String, ApiError> {
    race_name::clean(raw, MAX_NAME_CHARS)
        .flatten()
        .filter(|name| name.chars().count() >= MIN_NAME_CHARS)
        .ok_or_else(|| invalid("name must be 2–40 characters."))
}

/// Changes the owner's cabinet and returns it. The caller owns the transaction.
pub async fn update(
    conn: &mut PgConnection,
    owner: &str,
    body: CabinetBody,
) -> Result<Value, ApiError> {
    ensure(conn, owner).await?;
    let row = sqlx::query(
        "SELECT name, is_public, picture_id FROM race_cabinets WHERE owner_id=$1 FOR UPDATE",
    )
    .bind(owner)
    .fetch_one(&mut *conn)
    .await
    .map_err(database)?;
    let old_name: Option<String> = row.get("name");
    let old_public: bool = row.get("is_public");
    let old_picture: Option<String> = row.get("picture_id");
    let was_listed = old_name.is_some() && old_public;
    let name = match body.name {
        None => old_name,
        Some(raw) => raw.as_deref().map(clean_name).transpose()?,
    };
    let is_public = body.is_public.map_or(old_public, |v| v.unwrap_or(true));
    if let Some(Some(image)) = &body.picture_id {
        let actor = Actor::for_user(conn, owner).await?;
        files::usable_image(conn, &actor, image, old_picture.as_deref()).await?;
    }
    let picture = body.picture_id.unwrap_or(old_picture);
    let listed = name.is_some() && is_public;
    sqlx::query("UPDATE race_cabinets SET name=$2, is_public=$3, picture_id=$4 WHERE owner_id=$1")
        .bind(owner)
        .bind(name)
        .bind(is_public)
        .bind(picture)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    if listed && !was_listed {
        sqlx::query(
            "UPDATE race_entries SET public_changed_at=now() WHERE owner_id=$1 AND is_public",
        )
        .bind(owner)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    }
    mine(conn, owner).await
}

fn outcome(seen: &Seen) -> Outcome<'_> {
    Outcome {
        entry: &seen.id,
        status: &seen.status,
        meters: seen.meters,
        seconds: seen.time_seconds,
        date: &seen.race_date,
    }
}

/// One row of the list. `seen` is that cabinet's visible entries, latest race first, and is not empty.
fn list_row(row: &PgRow, seen: &[&Seen], events: &HashMap<String, Value>) -> Value {
    let event = |s: &Seen| events.get(&s.event_id).cloned().unwrap_or(Value::Null);
    let day = today().to_string();
    let finished = || seen.iter().filter(|s| s.status == "finished");
    let mut bests = personal_bests(seen.iter().map(|s| outcome(s)));
    bests.sort_by_key(|best| std::cmp::Reverse((best.races, best.meters)));
    // Races that happened; an upcoming one shown early stands in only when there is nothing else.
    let mut past: Vec<&Seen> = seen.iter().copied().filter(|s| s.race_date < day).collect();
    if past.is_empty() {
        past = seen.to_vec();
    }
    let updated = DateTime::from_timestamp_micros(row.get("updated"))
        .map(|at| at.to_rfc3339_opts(SecondsFormat::Micros, true));
    json!({
        "id": row.get::<String, _>("id"),
        "name": row.get::<String, _>("name"),
        "picture": picture(row),
        "finishedCount": finished().count(),
        "finishedThisYear": finished().filter(|s| s.race_date.starts_with(&day[..4])).count(),
        "pbs": bests.iter().take(2).map(|b| b.json()).collect::<Vec<_>>(),
        "covers": past.iter().take(3).map(|s| json!({"entryId": s.id, "coverUrl": s.cover_url(), "event": event(s)})).collect::<Vec<_>>(),
        "latest": {"name": event(past[0])["name"], "date": past[0].race_date},
        "updatedAt": updated,
    })
}

/// The cabinets `viewer` may see that show something, latest public change first. `cursor` continues a page.
pub async fn list(
    conn: &mut PgConnection,
    viewer: &str,
    q: Option<&str>,
    cursor: Option<&str>,
) -> Result<Value, ApiError> {
    let q = q.map(str::trim).unwrap_or_default();
    if q.chars().count() == 1 {
        return Err(invalid_search());
    }
    let pattern = format!(
        "%{}%",
        q.replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    let after = cursor
        .map(|c| {
            c.split_once('_')
                .and_then(|(at, id)| Some((at.parse::<i64>().ok()?, id)))
                .ok_or_else(invalid_search)
        })
        .transpose()?;
    // A race day passing counts as a change on that date, from its Bangkok midnight.
    let mut rows = sqlx::query(concat!(
        "SELECT id, name, picture_id, width, height, updated FROM (SELECT c.id, c.name, c.picture_id, i.width, i.height, \
         (EXTRACT(EPOCH FROM max(GREATEST(COALESCE(e.public_changed_at,e.created_at), CASE WHEN COALESCE(d.start_date,ev.last_date)<$4::date \
         THEN COALESCE(d.start_date,ev.last_date)::timestamp AT TIME ZONE 'Asia/Bangkok' END)))*1000000)::bigint AS updated FROM ",
        seen_from!(),
        " LEFT JOIN race_images i ON i.id=c.picture_id WHERE ",
        visible!(),
        " AND c.name ILIKE $5 GROUP BY c.id, i.id) listed WHERE $6::bigint IS NULL OR (updated,id)<($6,$7::text) \
         ORDER BY updated DESC, id DESC LIMIT $8"
    ))
    .bind(viewer)
    .bind(PRIVACY_VERSION)
    .bind(TEST_ACCOUNT_ID.to_string())
    .bind(today().to_string())
    .bind(pattern)
    .bind(after.map(|a| a.0))
    .bind(after.map(|a| a.1))
    .bind(PAGE as i64 + 1)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let more = rows.len() > PAGE;
    rows.truncate(PAGE);
    let next = rows.last().filter(|_| more).map(|row| {
        format!(
            "{}_{}",
            row.get::<i64, _>("updated"),
            row.get::<String, _>("id")
        )
    });
    let ids: Vec<String> = rows.iter().map(|row| row.get("id")).collect();
    let seen = visibility::entries(conn, viewer, Of::Cabinets(&ids)).await?;
    let event_ids: Vec<String> = seen.iter().map(|s| s.event_id.clone()).collect();
    let events = event_jsons(conn, &event_ids).await?;
    let mut by_cabinet: HashMap<&str, Vec<&Seen>> = HashMap::new();
    for s in &seen {
        by_cabinet.entry(&s.cabinet_id).or_default().push(s);
    }
    // An entry can stop being visible between the two reads; its cabinet then drops off this page.
    let cabinets: Vec<Value> = rows
        .iter()
        .filter_map(|row| {
            let seen = by_cabinet.get(row.get::<&str, _>("id"))?;
            Some(list_row(row, seen, &events))
        })
        .collect();
    Ok(json!({"cabinets": cabinets, "nextCursor": next}))
}

/// A cabinet `viewer` may open: its header and the visible entries as `SeenEntry`, with their PBs.
async fn open(
    conn: &mut PgConnection,
    viewer: &str,
    cabinet_id: &str,
) -> Result<(Value, Vec<Value>, Vec<Value>), ApiError> {
    let row = sqlx::query(concat!(
        "SELECT c.id, c.name, c.picture_id, i.width, i.height FROM race_cabinets c JOIN users u ON u.id=c.owner_id \
         LEFT JOIN race_images i ON i.id=c.picture_id WHERE ",
        cabinet_visible!(),
        " AND c.id=$4"
    ))
    .bind(viewer)
    .bind(PRIVACY_VERSION)
    .bind(TEST_ACCOUNT_ID.to_string())
    .bind(cabinet_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?
    .ok_or_else(not_found)?;
    let header = json!({
        "id": row.get::<String, _>("id"),
        "name": row.get::<String, _>("name"),
        "picture": picture(&row),
    });
    let seen = visibility::entries(conn, viewer, Of::Cabinets(&[cabinet_id.to_owned()])).await?;
    let event_ids: Vec<String> = seen.iter().map(|s| s.event_id.clone()).collect();
    let events = event_jsons(conn, &event_ids).await?;
    let bests = personal_bests(seen.iter().map(outcome));
    let entries = seen
        .iter()
        .map(|s| {
            let event = events.get(&s.event_id).cloned().unwrap_or(Value::Null);
            // Pace over the official distance only means something for a finish.
            let pace = match (s.status.as_str(), s.meters, s.time_seconds) {
                ("finished", Some(meters), Some(seconds)) => {
                    Some((f64::from(seconds) * 1000.0 / f64::from(meters)).round() as i64)
                }
                _ => None,
            };
            json!({
                "id": s.id,
                "distance": distance_of(&event, s.distance_id.as_deref()),
                "event": event,
                "raceDate": s.race_date,
                "status": s.status,
                "bib": s.bib,
                "timeSeconds": s.time_seconds,
                "timeSource": s.time_seconds.map(|_| if s.official { "official" } else { "watch" }),
                "paceSecondsPerKm": pace,
                "rankOverall": s.rank_overall,
                "rankGender": s.rank_gender,
                "rankAgeGroup": s.rank_age_group,
                "coverUrl": s.cover_url(),
                "files": s.files.iter().map(|f| json!({"id": f.id, "category": f.category, "contentType": f.content_type, "width": f.width, "height": f.height, "url": f.url()})).collect::<Vec<_>>(),
                "isPb": bests.iter().any(|best| best.entry_id == s.id),
            })
        })
        .collect();
    Ok((header, entries, bests.iter().map(|b| b.json()).collect()))
}

pub async fn view(
    conn: &mut PgConnection,
    viewer: &str,
    cabinet_id: &str,
) -> Result<Value, ApiError> {
    let (cabinet, entries, pbs) = open(conn, viewer, cabinet_id).await?;
    Ok(json!({"cabinet": cabinet, "entries": entries, "pbs": pbs}))
}

pub async fn entry_view(
    conn: &mut PgConnection,
    viewer: &str,
    cabinet_id: &str,
    entry_id: &str,
) -> Result<Value, ApiError> {
    // A hidden cabinet answers like a missing entry, as a missing cabinet does.
    let entries = match open(conn, viewer, cabinet_id).await {
        Ok((_, entries, _)) => entries,
        Err(error) if error.code() == "NOT_FOUND" => Vec::new(),
        Err(error) => return Err(error),
    };
    entries
        .into_iter()
        .find(|entry| entry["id"] == entry_id)
        .ok_or_else(entry_not_found)
}

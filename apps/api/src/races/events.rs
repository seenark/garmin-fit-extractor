//! The shared Race Event library: its shape, rules, reads and writes. Web, Admin and MCP all come through here.
use super::{database, files, places, today, visibility::image_url};
use crate::{auth::TEST_ACCOUNT_ID, error::ApiError, routes::race_name};
use axum::http::StatusCode;
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sqlx::{Connection, PgConnection, Row, postgres::PgRow};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const MAX_NAME_CHARS: usize = 100;
const MAX_PLACE_CHARS: usize = 100;
const MAX_DISTANCE_NAME_CHARS: usize = 50;
const MAX_LINK_BYTES: usize = 500;
pub const MAX_DISTANCES: usize = 10;
const MAX_EVENT_DAYS: i64 = 14;

pub enum Actor {
    Runner(String),
    Editor(String),
    Admin,
}

impl Actor {
    /// Reads the Race Editor flag now, so that taking the role away stops it at once.
    pub async fn for_user(conn: &mut PgConnection, user_id: &str) -> Result<Actor, ApiError> {
        let editor: Option<bool> = sqlx::query_scalar("SELECT race_editor FROM users WHERE id=$1")
            .bind(user_id)
            .fetch_optional(conn)
            .await
            .map_err(database)?;
        Ok(if editor == Some(true) {
            Actor::Editor(user_id.to_owned())
        } else {
            Actor::Runner(user_id.to_owned())
        })
    }

    pub fn moderates(&self) -> bool {
        !matches!(self, Actor::Runner(_))
    }

    pub fn user(&self) -> Option<&str> {
        match self {
            Actor::Runner(id) | Actor::Editor(id) => Some(id),
            Actor::Admin => None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Distance {
    pub id: String,
    pub meters: i32,
    pub name: Option<String>,
    pub start_date: Option<String>,
    pub start_time: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Cover {
    pub id: String,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Debug)]
pub struct Event {
    pub id: String,
    pub name: String,
    /// YYYY-MM-DD, as is `last_date`.
    pub first_date: String,
    pub last_date: String,
    pub province: Option<String>,
    pub country: Option<String>,
    pub city: Option<String>,
    pub venue: Option<String>,
    /// (latitude, longitude)
    pub pin: Option<(f64, f64)>,
    pub surface: Option<String>,
    pub link: Option<String>,
    pub cover: Option<Cover>,
    pub hidden: bool,
    pub test_only: bool,
    pub version: i32,
    pub distances: Vec<Distance>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Pin {
    lat: f64,
    lon: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct DistanceBody {
    id: Option<String>,
    meters: i32,
    name: Option<String>,
    start_date: Option<String>,
    start_time: Option<String>,
}

/// The write shape of an event. Proposals and history keep their fields under the same names.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EventBody {
    name: String,
    first_date: String,
    last_date: String,
    province: Option<String>,
    country: Option<String>,
    city: Option<String>,
    venue: Option<String>,
    pin: Option<Pin>,
    surface: Option<String>,
    link: Option<String>,
    cover_id: Option<String>,
    distances: Vec<DistanceBody>,
}

pub enum Edit {
    Fields(Map<String, Value>),
    Delete,
}

// The event is by far the largest answer, and every caller unpacks it at once.
#[allow(clippy::large_enum_variant)]
pub enum Change {
    Applied(Event),
    Deleted,
    Proposed(Value),
}

fn invalid(code: &'static str, message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, code, message)
}
pub fn invalid_request() -> ApiError {
    invalid("INVALID_RACE_EVENT", "The Race Event request is not valid.")
}
pub fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Race Event was not found.",
    )
}
fn invalid_distances() -> ApiError {
    invalid(
        "INVALID_RACE_DISTANCES",
        "Give 1 to 10 distances of 500 m to 500 km; names at most 50 characters; start date within the event and start time as HH:MM.",
    )
}

/// The viewer's private view of the library: only the Test Account sees its own events.
pub(super) fn is_test(user: &str) -> bool {
    user == TEST_ACCOUNT_ID.to_string()
}

/// A date written YYYY-MM-DD.
pub fn date(text: &str) -> Option<NaiveDate> {
    let day = NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?;
    (text.len() == 10 && day.year() >= 1900).then_some(day)
}

/// HH:MM on a 24-hour clock.
fn clock(text: &str) -> bool {
    matches!(text.as_bytes(), [a, b, b':', c, d]
        if [a, b, c, d].iter().all(|x| x.is_ascii_digit())
            && (*a, *b) <= (b'2', b'3')
            && *c <= b'5')
}

/// A blank optional text is none; `None` from the whole call means it is unusable.
fn optional(value: Option<String>, max: usize) -> Option<Option<String>> {
    match value {
        Some(text) => race_name::clean(&text, max),
        None => Some(None),
    }
}

fn blank_is_none(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

/// Applies every rule of the write shape and returns it as it is stored.
fn validate(body: EventBody) -> Result<EventBody, ApiError> {
    let name = race_name::clean(&body.name, MAX_NAME_CHARS)
        .flatten()
        .ok_or_else(|| {
            invalid(
                "INVALID_RACE_EVENT_NAME",
                "name is required, at most 100 characters, without control characters.",
            )
        })?;
    let dates = || {
        invalid(
            "INVALID_RACE_EVENT_DATES",
            "Give firstDate and lastDate as YYYY-MM-DD, in order, covering at most 14 days.",
        )
    };
    let first = date(&body.first_date).ok_or_else(dates)?;
    let last = date(&body.last_date).ok_or_else(dates)?;
    if !(0..MAX_EVENT_DAYS).contains(&(last - first).num_days()) {
        return Err(dates());
    }

    let place = || {
        invalid(
            "INVALID_RACE_EVENT_PLACE",
            "Give a Thai province, or a country and a city; venue, country and city are at most 100 characters.",
        )
    };
    let province = blank_is_none(body.province);
    let country = optional(body.country, MAX_PLACE_CHARS).ok_or_else(place)?;
    let city = optional(body.city, MAX_PLACE_CHARS).ok_or_else(place)?;
    let venue = optional(body.venue, MAX_PLACE_CHARS).ok_or_else(place)?;
    let placed = match &province {
        Some(iso) => places::is_province(iso) && country.is_none() && city.is_none(),
        None => country.is_some() && city.is_some(),
    };
    let surface = blank_is_none(body.surface);
    let pin_fits = body
        .pin
        .as_ref()
        .is_none_or(|p| (-90.0..=90.0).contains(&p.lat) && (-180.0..=180.0).contains(&p.lon));
    if !placed || !pin_fits || !matches!(surface.as_deref(), None | Some("road" | "trail")) {
        return Err(place());
    }

    let link = match blank_is_none(body.link) {
        Some(raw) => Some(
            url::Url::parse(&raw)
                .ok()
                .filter(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
                .map(String::from)
                .filter(|url| url.len() <= MAX_LINK_BYTES)
                .ok_or_else(|| {
                    invalid(
                        "INVALID_RACE_LINK",
                        "link must be an http or https address of at most 500 characters.",
                    )
                })?,
        ),
        None => None,
    };

    if !(1..=MAX_DISTANCES).contains(&body.distances.len()) {
        return Err(invalid_distances());
    }
    let mut ids = HashSet::new();
    let mut distances = Vec::with_capacity(body.distances.len());
    for distance in body.distances {
        let name =
            optional(distance.name, MAX_DISTANCE_NAME_CHARS).ok_or_else(invalid_distances)?;
        let start_date = blank_is_none(distance.start_date);
        let start_time = blank_is_none(distance.start_time);
        let day_fits = start_date
            .as_deref()
            .is_none_or(|d| date(d).is_some_and(|d| (first..=last).contains(&d)));
        let repeated = distance
            .id
            .as_ref()
            .is_some_and(|id| !ids.insert(id.clone()));
        if !(500..=500_000).contains(&distance.meters)
            || !day_fits
            || !start_time.as_deref().is_none_or(clock)
            || repeated
        {
            return Err(invalid_distances());
        }
        distances.push(DistanceBody {
            id: distance.id,
            meters: distance.meters,
            name,
            start_date,
            start_time,
        });
    }

    Ok(EventBody {
        name,
        first_date: body.first_date,
        last_date: body.last_date,
        province,
        country,
        city,
        venue,
        pin: body.pin,
        surface,
        link,
        cover_id: blank_is_none(body.cover_id),
        distances,
    })
}

fn body_of(event: &Event) -> EventBody {
    EventBody {
        name: event.name.clone(),
        first_date: event.first_date.clone(),
        last_date: event.last_date.clone(),
        province: event.province.clone(),
        country: event.country.clone(),
        city: event.city.clone(),
        venue: event.venue.clone(),
        pin: event.pin.map(|(lat, lon)| Pin { lat, lon }),
        surface: event.surface.clone(),
        link: event.link.clone(),
        cover_id: event.cover.as_ref().map(|c| c.id.clone()),
        distances: event
            .distances
            .iter()
            .map(|d| DistanceBody {
                id: Some(d.id.clone()),
                meters: d.meters,
                name: d.name.clone(),
                start_date: d.start_date.clone(),
                start_time: d.start_time.clone(),
            })
            .collect(),
    }
}

fn object(body: &EventBody) -> Map<String, Value> {
    match json!(body) {
        Value::Object(map) => map,
        _ => unreachable!("a struct serializes to an object"),
    }
}

/// The event in the write shape: the history snapshot, and the `from` side of a proposal.
pub fn fields(event: &Event) -> Map<String, Value> {
    object(&body_of(event))
}

/// The event with the given fields replaced, not yet validated.
fn edited(event: &Event, changed: Map<String, Value>) -> Result<EventBody, ApiError> {
    let mut merged = fields(event);
    merged.extend(changed);
    serde_json::from_value(Value::Object(merged)).map_err(|_| invalid_request())
}

/// Removes `version` from the fields of an edit; `None` when it is missing or not an `i32`.
pub fn take_version(fields: &mut Map<String, Value>) -> Option<i32> {
    fields
        .remove("version")
        .and_then(|v| v.as_i64())
        .and_then(|v| i32::try_from(v).ok())
}

/// A write may only name distances the event already has.
fn known_distances(event: Option<&Event>, body: &EventBody) -> Result<(), ApiError> {
    let known =
        |id: &String| event.is_some_and(|event| event.distances.iter().any(|d| &d.id == id));
    if body
        .distances
        .iter()
        .filter_map(|d| d.id.as_ref())
        .all(known)
    {
        Ok(())
    } else {
        Err(invalid_distances())
    }
}

pub fn event_json(event: &Event) -> Value {
    json!({
        "id": event.id,
        "name": event.name,
        "firstDate": event.first_date,
        "lastDate": event.last_date,
        "province": event.province,
        "country": event.country,
        "city": event.city,
        "venue": event.venue,
        "pin": event.pin.map(|(lat, lon)| json!({"lat": lat, "lon": lon})),
        "surface": event.surface,
        "link": event.link,
        "cover": event.cover.as_ref().map(|c| json!({
            "id": c.id,
            "url": image_url(&c.id),
            "width": c.width,
            "height": c.height,
        })),
        "version": event.version,
        "distances": event.distances,
    })
}

macro_rules! events {
    ($tail:literal) => {
        concat!(
            "SELECT e.id, e.name, e.first_date::text AS first_date, e.last_date::text AS last_date, e.province, e.country, e.city, e.venue, \
             e.pin_lat, e.pin_lon, e.surface, e.link, e.cover_id, i.width, i.height, e.hidden_at IS NOT NULL AS hidden, e.test_only, e.version \
             FROM race_events e LEFT JOIN race_images i ON i.id=e.cover_id ",
            $tail
        )
    };
}
pub(super) use events;

/// The rows as events, in order, with their distances read in one query.
pub(super) async fn hydrate(
    conn: &mut PgConnection,
    rows: Vec<PgRow>,
) -> Result<Vec<Event>, ApiError> {
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let mut events: Vec<Event> = rows
        .iter()
        .map(|row| Event {
            id: row.get("id"),
            name: row.get("name"),
            first_date: row.get("first_date"),
            last_date: row.get("last_date"),
            province: row.get("province"),
            country: row.get("country"),
            city: row.get("city"),
            venue: row.get("venue"),
            pin: row
                .get::<Option<f64>, _>("pin_lat")
                .zip(row.get::<Option<f64>, _>("pin_lon")),
            surface: row.get("surface"),
            link: row.get("link"),
            cover: row.get::<Option<String>, _>("cover_id").map(|id| Cover {
                id,
                width: row.get("width"),
                height: row.get("height"),
            }),
            hidden: row.get("hidden"),
            test_only: row.get("test_only"),
            version: row.get("version"),
            distances: Vec::new(),
        })
        .collect();
    let ids: Vec<&str> = events.iter().map(|e| e.id.as_str()).collect();
    let rows = sqlx::query("SELECT event_id, id, meters, name, start_date::text AS start_date, start_time FROM race_distances WHERE event_id = ANY($1) ORDER BY event_id, position")
        .bind(ids)
        .fetch_all(conn)
        .await
        .map_err(database)?;
    let index: HashMap<String, usize> = events
        .iter()
        .enumerate()
        .map(|(at, e)| (e.id.clone(), at))
        .collect();
    for row in &rows {
        let at = index[row.get::<&str, _>("event_id")];
        events[at].distances.push(Distance {
            id: row.get("id"),
            meters: row.get("meters"),
            name: row.get("name"),
            start_date: row.get("start_date"),
            start_time: row.get("start_time"),
        });
    }
    Ok(events)
}

/// Events by id as stored, with no visibility check; the caller filters.
pub async fn load_many(
    conn: &mut PgConnection,
    ids: &[String],
) -> Result<HashMap<String, Event>, ApiError> {
    let rows = sqlx::query(events!("WHERE e.id = ANY($1)"))
        .bind(ids)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
    Ok(hydrate(conn, rows)
        .await?
        .into_iter()
        .map(|e| (e.id.clone(), e))
        .collect())
}

/// This very row, also when it was merged away.
async fn stored(conn: &mut PgConnection, id: &str) -> Result<Event, ApiError> {
    let rows = sqlx::query(events!("WHERE e.id = $1"))
        .bind(id)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
    hydrate(conn, rows).await?.pop().ok_or_else(not_found)
}

/// The event, or the one it was merged into, whoever may see it.
pub async fn load_any(conn: &mut PgConnection, id: &str) -> Result<Event, ApiError> {
    let surviving: String =
        sqlx::query_scalar("SELECT COALESCE(merged_into, id) FROM race_events WHERE id=$1")
            .bind(id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(database)?
            .ok_or_else(not_found)?;
    stored(conn, &surviving).await
}

/// `load_any` as far as this user may see it.
pub async fn load(conn: &mut PgConnection, viewer: &str, id: &str) -> Result<Event, ApiError> {
    let event = load_any(conn, id).await?;
    if event.test_only && !is_test(viewer) {
        return Err(not_found());
    }
    if event.hidden
        && entry_of(conn, viewer, &event.id).await?.is_none()
        && !Actor::for_user(conn, viewer).await?.moderates()
    {
        return Err(not_found());
    }
    Ok(event)
}

/// The id of the user's Race Entry on an event.
pub async fn entry_of(
    conn: &mut PgConnection,
    user: &str,
    event: &str,
) -> Result<Option<String>, ApiError> {
    sqlx::query_scalar("SELECT id FROM race_entries WHERE owner_id=$1 AND event_id=$2")
        .bind(user)
        .bind(event)
        .fetch_optional(conn)
        .await
        .map_err(database)
}

/// Visible events that share a day with the range, and hidden ones the viewer entered.
pub async fn on_days(
    conn: &mut PgConnection,
    viewer: &str,
    from: &str,
    to: &str,
) -> Result<Vec<Event>, ApiError> {
    let rows = sqlx::query(events!(
        "WHERE e.merged_into IS NULL AND e.first_date <= $2::date AND e.last_date >= $1::date AND (NOT e.test_only OR $3) \
         AND (e.hidden_at IS NULL OR EXISTS(SELECT 1 FROM race_entries r WHERE r.event_id=e.id AND r.owner_id=$4)) \
         ORDER BY e.name, e.id"
    ))
    .bind(from)
    .bind(to)
    .bind(is_test(viewer))
    .bind(viewer)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    hydrate(conn, rows).await
}

/// Visible events whose name holds `q`, nearest to `around` (today when absent) first.
pub async fn search(
    conn: &mut PgConnection,
    viewer: &str,
    q: &str,
    around: Option<&str>,
    limit: i64,
) -> Result<Vec<Event>, ApiError> {
    let around = match around {
        Some(day) => date(day).ok_or_else(invalid_request)?,
        None => today(),
    };
    let rows = sqlx::query(events!(
        "WHERE e.merged_into IS NULL AND e.hidden_at IS NULL AND (NOT e.test_only OR $1) AND strpos(lower(e.name), lower($2)) > 0 \
         ORDER BY GREATEST(e.first_date - $3::date, $3::date - e.last_date, 0), e.name, e.id LIMIT $4"
    ))
    .bind(is_test(viewer))
    // strpos finds the empty string at 1, so an empty query lists everything.
    .bind(q.trim())
    .bind(around.to_string())
    .bind(limit.clamp(1, 50))
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    hydrate(conn, rows).await
}

/// Whether two names share at least half of their letter pairs (Dice), ignoring spacing, case and numbers.
fn alike(a: &str, b: &str) -> bool {
    let pairs = |name: &str| {
        let letters: Vec<char> = name
            .to_lowercase()
            .chars()
            .filter(|c| !c.is_whitespace() && !c.is_ascii_punctuation() && !c.is_numeric())
            .collect();
        letters
            .windows(2)
            .map(|w| (w[0], w[1]))
            .collect::<HashSet<_>>()
    };
    let (a, b) = (pairs(a), pairs(b));
    !a.is_empty() && !b.is_empty() && a.intersection(&b).count() * 4 >= a.len() + b.len()
}

/// Events within one day of the new one that share its province or a similar name.
pub async fn similar(
    conn: &mut PgConnection,
    viewer: &str,
    body: &EventBody,
) -> Result<Vec<Event>, ApiError> {
    let body = validate(body.clone())?;
    let rows = sqlx::query(events!(
        "WHERE e.merged_into IS NULL AND e.hidden_at IS NULL AND (NOT e.test_only OR $1) \
         AND e.first_date <= $3::date + 1 AND e.last_date >= $2::date - 1 ORDER BY e.first_date, e.name, e.id"
    ))
    .bind(is_test(viewer))
    .bind(&body.first_date)
    .bind(&body.last_date)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let rows = rows
        .into_iter()
        .filter(|row| {
            (body.province.is_some()
                && row.get::<Option<&str>, _>("province") == body.province.as_deref())
                || alike(row.get("name"), &body.name)
        })
        .collect();
    hydrate(conn, rows).await
}

/// The rows a write through these ids involves: each event as it survives merges, and every alias of it.
async fn family(
    conn: &mut PgConnection,
    ids: &[&str],
) -> Result<Vec<(String, Option<String>)>, ApiError> {
    sqlx::query_as(
        "WITH s AS (SELECT COALESCE(merged_into, id) AS id FROM race_events WHERE id = ANY($1)) \
         SELECT id, merged_into FROM race_events WHERE id IN (SELECT id FROM s) OR merged_into IN (SELECT id FROM s) ORDER BY id",
    )
    .bind(ids)
    .fetch_all(conn)
    .await
    .map_err(database)
}

/// Locks the events in id order and follows merges; surviving ids in the order asked. Every writer of events,
/// entries or proposals takes this first, so "used by others" cannot change under it. A merge rewrites the
/// aliases of the event it takes away, so they are locked in the same order as the survivors.
pub async fn lock(conn: &mut PgConnection, ids: &[&str]) -> Result<Vec<String>, ApiError> {
    loop {
        let seen = family(conn, ids).await?;
        let survivors = ids
            .iter()
            .map(|id| {
                seen.iter()
                    .find(|(row, _)| row == id)
                    .map(|(row, into)| into.as_ref().unwrap_or(row).clone())
                    .ok_or_else(not_found)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let rows: Vec<&str> = seen.iter().map(|(id, _)| id.as_str()).collect();
        // A savepoint, so that a round a merge got ahead of lets its rows go before taking them again.
        let mut attempt = conn.begin().await.map_err(database)?;
        sqlx::query("SELECT 1 FROM race_events WHERE id = ANY($1) ORDER BY id FOR UPDATE")
            .bind(rows)
            .execute(&mut *attempt)
            .await
            .map_err(database)?;
        if family(&mut attempt, ids).await? == seen {
            attempt.commit().await.map_err(database)?;
            return Ok(survivors);
        }
        attempt.rollback().await.map_err(database)?;
    }
}

/// Whether an account other than `owner` has a Race Entry on the event. The Test Account does not count.
async fn used_by_others(
    conn: &mut PgConnection,
    event: &Event,
    owner: Option<&str>,
) -> Result<bool, ApiError> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM race_entries WHERE event_id=$1 AND owner_id IS DISTINCT FROM $2 AND owner_id<>$3)")
        .bind(&event.id)
        .bind(owner)
        .bind(TEST_ACCOUNT_ID.to_string())
        .fetch_one(conn)
        .await
        .map_err(database)
}

/// Whether this actor's change to the event applies at once.
pub async fn can_edit_directly(
    conn: &mut PgConnection,
    actor: &Actor,
    event: &Event,
) -> Result<bool, ApiError> {
    let Some(user) = actor.user() else {
        return Ok(true);
    };
    if is_test(user) && !event.test_only {
        return Ok(false);
    }
    if actor.moderates() {
        return Ok(true);
    }
    let added: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM race_events WHERE id=$1 AND added_by=$2)")
            .bind(&event.id)
            .bind(user)
            .fetch_one(&mut *conn)
            .await
            .map_err(database)?;
    Ok(added && !used_by_others(conn, event, Some(user)).await?)
}

/// Writes a history row holding the event as it now is.
pub async fn record(
    conn: &mut PgConnection,
    actor: &Actor,
    event_id: &str,
    action: &str,
) -> Result<(), ApiError> {
    let event = stored(conn, event_id).await?;
    sqlx::query("INSERT INTO race_event_history(id,event_id,action,actor_id,by_admin,snapshot,cover_id) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)")
        .bind(Uuid::now_v7().to_string())
        .bind(&event.id)
        .bind(action)
        .bind(actor.user())
        .bind(matches!(actor, Actor::Admin))
        .bind(Value::Object(fields(&event)).to_string())
        .bind(event.cover.as_ref().map(|c| c.id.as_str()))
        .execute(conn)
        .await
        .map_err(database)?;
    Ok(())
}

async fn write_distances(
    conn: &mut PgConnection,
    event: &str,
    distances: Vec<DistanceBody>,
) -> Result<(), ApiError> {
    let kept: Vec<&str> = distances.iter().filter_map(|d| d.id.as_deref()).collect();
    sqlx::query("DELETE FROM race_distances WHERE event_id=$1 AND NOT (id = ANY($2))")
        .bind(event)
        .bind(kept)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    for (position, d) in (0_i32..).zip(distances) {
        sqlx::query("INSERT INTO race_distances(id,event_id,position,meters,name,start_date,start_time) VALUES($1,$2,$3,$4,$5,$6::date,$7) \
            ON CONFLICT (id) DO UPDATE SET position=$3, meters=$4, name=$5, start_date=$6::date, start_time=$7")
            .bind(d.id.unwrap_or_else(|| Uuid::now_v7().to_string()))
            .bind(event)
            .bind(position)
            .bind(d.meters)
            .bind(d.name)
            .bind(d.start_date)
            .bind(d.start_time)
            .execute(&mut *conn)
            .await
            .map_err(database)?;
    }
    Ok(())
}

pub async fn add(
    conn: &mut PgConnection,
    actor: &Actor,
    body: EventBody,
) -> Result<Event, ApiError> {
    let body = validate(body)?;
    known_distances(None, &body)?;
    if let Some(cover) = &body.cover_id {
        files::usable_image(conn, actor, cover, None).await?;
    }
    let id = Uuid::now_v7().to_string();
    sqlx::query("INSERT INTO race_events(id,name,first_date,last_date,province,country,city,venue,pin_lat,pin_lon,surface,link,cover_id,added_by,test_only) \
        VALUES($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)")
        .bind(&id)
        .bind(body.name)
        .bind(body.first_date)
        .bind(body.last_date)
        .bind(body.province)
        .bind(body.country)
        .bind(body.city)
        .bind(body.venue)
        .bind(body.pin.as_ref().map(|p| p.lat))
        .bind(body.pin.as_ref().map(|p| p.lon))
        .bind(body.surface)
        .bind(body.link)
        .bind(body.cover_id)
        .bind(actor.user())
        .bind(actor.user().is_some_and(is_test))
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    write_distances(conn, &id, body.distances).await?;
    record(conn, actor, &id, "added").await?;
    stored(conn, &id).await
}

/// Writes a change that has been decided on: a direct one, an approved proposal, or (`action` "reverted") an
/// earlier version. The caller holds the event's `lock` and has checked who may do it.
pub async fn apply(
    conn: &mut PgConnection,
    actor: &Actor,
    event_id: &str,
    edit: Edit,
    action: &str,
) -> Result<Change, ApiError> {
    let event = stored(conn, event_id).await?;
    let changed = match edit {
        Edit::Fields(changed) => changed,
        Edit::Delete => {
            // The Test Account's entries never hold a shared event back.
            sqlx::query("DELETE FROM race_entries WHERE event_id=$1 AND owner_id=$2 AND NOT $3")
                .bind(&event.id)
                .bind(TEST_ACCOUNT_ID.to_string())
                .bind(event.test_only)
                .execute(&mut *conn)
                .await
                .map_err(database)?;
            let entered: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM race_entries WHERE event_id=$1)")
                    .bind(&event.id)
                    .fetch_one(&mut *conn)
                    .await
                    .map_err(database)?;
            if entered {
                return Err(ApiError::new(
                    StatusCode::CONFLICT,
                    "RACE_EVENT_IN_USE",
                    "A Race Event with Race Entries cannot be deleted.",
                ));
            }
            sqlx::query("DELETE FROM race_events WHERE id=$1")
                .bind(&event.id)
                .execute(conn)
                .await
                .map_err(database)?;
            return Ok(Change::Deleted);
        }
    };
    let reverting = action == "reverted";
    let mut body = edited(&event, changed)?;
    if reverting {
        // A distance that has since left the event comes back under a new id.
        for distance in &mut body.distances {
            if distance
                .id
                .as_ref()
                .is_some_and(|id| event.distances.iter().all(|d| &d.id != id))
            {
                distance.id = None;
            }
        }
    }
    let mut body = validate(body)?;
    known_distances(Some(&event), &body)?;
    let removed: Vec<&str> = event
        .distances
        .iter()
        .filter(|d| body.distances.iter().all(|b| b.id.as_ref() != Some(&d.id)))
        .map(|d| d.id.as_str())
        .collect();
    if !removed.is_empty() {
        let used: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT distance_id FROM race_entries WHERE distance_id = ANY($1) AND (owner_id<>$2 OR $3)",
        )
        .bind(&removed)
        .bind(TEST_ACCOUNT_ID.to_string())
        .bind(event.test_only)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
        let gone: Vec<&str> = removed
            .into_iter()
            .filter(|id| used.iter().all(|used| used != id))
            .collect();
        sqlx::query("UPDATE race_entries SET distance_id=NULL, updated_at=now() WHERE distance_id = ANY($1) AND owner_id=$2")
            .bind(gone)
            .bind(TEST_ACCOUNT_ID.to_string())
            .execute(&mut *conn)
            .await
            .map_err(database)?;
        if !used.is_empty() {
            if !reverting {
                return Err(ApiError::new(
                    StatusCode::CONFLICT,
                    "RACE_DISTANCE_IN_USE",
                    "A distance that Race Entries use cannot be removed.",
                ));
            }
            body.distances.extend(
                body_of(&event)
                    .distances
                    .into_iter()
                    .filter(|d| d.id.as_ref().is_some_and(|id| used.contains(id))),
            );
            // The kept distances may not fit the earlier version.
            body = validate(body).map_err(|_| {
                ApiError::new(
                    StatusCode::CONFLICT,
                    "RACE_RESTORE_CONFLICT",
                    "The distances Race Entries use do not fit this version: more than 10, or outside its dates.",
                )
            })?;
        }
    }
    sqlx::query("UPDATE race_events SET name=$2, first_date=$3::date, last_date=$4::date, province=$5, country=$6, city=$7, venue=$8, \
        pin_lat=$9, pin_lon=$10, surface=$11, link=$12, cover_id=$13, version=version+1 WHERE id=$1")
        .bind(&event.id)
        .bind(body.name)
        .bind(body.first_date)
        .bind(body.last_date)
        .bind(body.province)
        .bind(body.country)
        .bind(body.city)
        .bind(body.venue)
        .bind(body.pin.as_ref().map(|p| p.lat))
        .bind(body.pin.as_ref().map(|p| p.lon))
        .bind(body.surface)
        .bind(body.link)
        .bind(body.cover_id)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    write_distances(conn, &event.id, body.distances).await?;
    record(conn, actor, &event.id, action).await?;
    Ok(Change::Applied(stored(conn, &event.id).await?))
}

/// Files the change as a proposal for a Race Editor, replacing the proposer's pending one.
async fn propose(
    conn: &mut PgConnection,
    proposer: &str,
    event: &str,
    kind: &str,
    changes: Map<String, Value>,
) -> Result<Change, ApiError> {
    sqlx::query("UPDATE race_event_proposals SET status='replaced', decided_at=now() WHERE event_id=$1 AND proposer_id=$2 AND status='pending'")
        .bind(event)
        .bind(proposer)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    let id = Uuid::now_v7().to_string();
    let cover = changes
        .get("coverId")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let created: String = sqlx::query_scalar("INSERT INTO race_event_proposals(id,event_id,proposer_id,kind,changes,cover_id) VALUES($1,$2,$3,$4,$5::jsonb,$6) \
        RETURNING to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')")
        .bind(&id)
        .bind(event)
        .bind(proposer)
        .bind(kind)
        .bind(Value::Object(changes).to_string())
        .bind(cover)
        .fetch_one(conn)
        .await
        .map_err(database)?;
    Ok(Change::Proposed(
        json!({"id": id, "kind": kind, "status": "pending", "createdAt": created}),
    ))
}

/// A runner's, editor's or Admin's edit or delete: applied when they may, else proposed.
pub async fn change(
    conn: &mut PgConnection,
    actor: &Actor,
    id: &str,
    version: Option<i32>,
    edit: Edit,
) -> Result<Change, ApiError> {
    let id = lock(conn, &[id]).await?.remove(0);
    let event = match actor.user() {
        Some(user) => load(conn, user, &id).await?,
        None => load_any(conn, &id).await?,
    };
    if actor.user().is_some_and(is_test) && !event.test_only {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "TEST_ACCOUNT_LIMITED",
            "The Test Account cannot change other Race Events.",
        ));
    }
    if version.is_some_and(|v| v != event.version) {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RACE_EVENT_CHANGED",
            "The Race Event changed since it was read. Load it again.",
        ));
    }
    let direct = can_edit_directly(conn, actor, &event).await?;
    let changed = match edit {
        Edit::Delete => {
            return match actor.user() {
                Some(user) if !direct => propose(conn, user, &event.id, "delete", Map::new()).await,
                _ => apply(conn, actor, &event.id, Edit::Delete, "edited").await,
            };
        }
        Edit::Fields(changed) => changed,
    };
    let body = validate(edited(&event, changed)?)?;
    known_distances(Some(&event), &body)?;
    let current = fields(&event);
    let mut changes = object(&body);
    changes.retain(|key, value| current.get(key) != Some(&*value));
    if changes.is_empty() {
        return Ok(Change::Applied(event));
    }
    if changes.contains_key("coverId")
        && let Some(cover) = &body.cover_id
    {
        let current = event.cover.as_ref().map(|c| c.id.as_str());
        files::usable_image(conn, actor, cover, current).await?;
    }
    match actor.user() {
        Some(user) if !direct => propose(conn, user, &event.id, "edit", changes).await,
        _ => apply(conn, actor, &event.id, Edit::Fields(changes), "edited").await,
    }
}

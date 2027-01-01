//! Race Entry writes, the owner's view of them, and PBs.
use super::{database, events, files, matching, scenes, today, visibility};
use crate::{
    error::ApiError,
    routes::race_name::{is_race, stored_start},
};
use axum::http::StatusCode;
use serde::{Deserialize, Deserializer};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};
use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;

const MAX_BIB_CHARS: usize = 20;
const MAX_TIME_SECONDS: i32 = 604_800;
/// A recorded distance this share of the official one finishes a planned entry.
const FINISHED_SHARE: f64 = 0.9;

pub fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Race entry was not found.",
    )
}
pub fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_RACE_ENTRY", message)
}

/// A field that was sent, so that absent (keep) differs from null (clear).
pub fn sent<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(deserializer).map(Some)
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct EntryBody {
    #[serde(deserialize_with = "sent")]
    pub distance_id: Option<Option<String>>,
    #[serde(deserialize_with = "sent")]
    pub status: Option<Option<String>>,
    #[serde(deserialize_with = "sent")]
    pub bib: Option<Option<String>>,
    #[serde(deserialize_with = "sent")]
    pub official_time_seconds: Option<Option<i32>>,
    #[serde(deserialize_with = "sent")]
    pub rank_overall: Option<Option<i32>>,
    #[serde(deserialize_with = "sent")]
    pub rank_gender: Option<Option<i32>>,
    #[serde(deserialize_with = "sent")]
    pub rank_age_group: Option<Option<i32>>,
    #[serde(deserialize_with = "sent")]
    pub is_public: Option<Option<bool>>,
    #[serde(deserialize_with = "sent")]
    pub show_bib: Option<Option<bool>>,
    #[serde(deserialize_with = "sent")]
    pub show_before_race: Option<Option<bool>>,
    #[serde(deserialize_with = "sent")]
    pub cover_file_id: Option<Option<String>>,
}

pub enum Target {
    New { event_id: String },
    Existing(String),
}

async fn entry_event(conn: &mut PgConnection, owner: &str, id: &str) -> Result<String, ApiError> {
    sqlx::query_scalar("SELECT event_id FROM race_entries WHERE id=$1 AND owner_id=$2")
        .bind(id)
        .bind(owner)
        .fetch_optional(conn)
        .await
        .map_err(database)?
        .ok_or_else(not_found)
}

async fn check_distance(
    conn: &mut PgConnection,
    event: &str,
    distance: &str,
) -> Result<(), ApiError> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM race_distances WHERE id=$1 AND event_id=$2)",
    )
    .bind(distance)
    .bind(event)
    .fetch_one(conn)
    .await
    .map_err(database)?;
    if exists {
        Ok(())
    } else {
        Err(invalid("distanceId is not a distance of this event."))
    }
}

async fn insert(conn: &mut PgConnection, owner: &str, event: &str) -> Result<String, ApiError> {
    let id = Uuid::now_v7().to_string();
    sqlx::query("INSERT INTO race_entries(id,owner_id,event_id) VALUES($1,$2,$3)")
        .bind(&id)
        .bind(owner)
        .bind(event)
        .execute(conn)
        .await
        .map_err(database)?;
    Ok(id)
}

/// Creates or changes an entry and returns its id. The caller owns the transaction.
pub async fn save(
    conn: &mut PgConnection,
    owner: &str,
    target: Target,
    body: EntryBody,
) -> Result<String, ApiError> {
    let (id, event, before) = match target {
        Target::New { event_id } => {
            let event = events::lock(conn, &[&event_id]).await?.remove(0);
            events::load(conn, owner, &event).await?;
            if events::entry_of(conn, owner, &event).await?.is_some() {
                return Err(ApiError::new(
                    StatusCode::CONFLICT,
                    "RACE_ENTRY_EXISTS",
                    "You already have an entry for this event.",
                ));
            }
            let id = insert(conn, owner, &event).await?;
            (id, event, visibility::Snapshot::default())
        }
        Target::Existing(id) => {
            let event = entry_event(conn, owner, &id).await?;
            let event = events::lock(conn, &[&event]).await?.remove(0);
            let before = visibility::snapshot(conn, &id).await?;
            (id, event, before)
        }
    };
    // Read under the event lock: a merge or delete may have run while waiting for it.
    let row = sqlx::query("SELECT distance_id, status, bib, official_time_seconds, rank_overall, rank_gender, rank_age_group, is_public, show_bib, show_before_race, cover_file_id FROM race_entries WHERE id=$1 AND owner_id=$2 FOR UPDATE")
        .bind(&id)
        .bind(owner)
        .fetch_optional(&mut *conn)
        .await
        .map_err(database)?
        .ok_or_else(not_found)?;

    if let Some(Some(distance)) = &body.distance_id {
        check_distance(conn, &event, distance).await?;
    }
    let distance: Option<String> = body.distance_id.unwrap_or_else(|| row.get("distance_id"));
    let status = body.status.map_or_else(
        || row.get("status"),
        |s| s.unwrap_or_else(|| "planned".into()),
    );
    if !["planned", "finished", "dnf", "dns"].contains(&status.as_str()) {
        return Err(invalid("status must be planned, finished, dnf or dns."));
    }
    if matches!(status.as_str(), "finished" | "dnf")
        && (status != row.get::<String, _>("status")
            || distance != row.get::<Option<String>, _>("distance_id"))
    {
        check_started(conn, &event, distance.as_deref()).await?;
    }
    let bib: Option<String> = body
        .bib
        .unwrap_or_else(|| row.get("bib"))
        .map(|b| b.trim().to_owned())
        .filter(|b| !b.is_empty());
    if bib
        .as_ref()
        .is_some_and(|b| b.chars().count() > MAX_BIB_CHARS || b.chars().any(char::is_control))
    {
        return Err(invalid("bib is at most 20 characters."));
    }
    let time: Option<i32> = body
        .official_time_seconds
        .unwrap_or_else(|| row.get("official_time_seconds"));
    if time.is_some_and(|t| !(1..=MAX_TIME_SECONDS).contains(&t)) {
        return Err(invalid("officialTimeSeconds must be 1–604800."));
    }
    let ranks: [Option<i32>; 3] = [
        body.rank_overall.unwrap_or_else(|| row.get("rank_overall")),
        body.rank_gender.unwrap_or_else(|| row.get("rank_gender")),
        body.rank_age_group
            .unwrap_or_else(|| row.get("rank_age_group")),
    ];
    if ranks.iter().flatten().any(|rank| *rank < 1) {
        return Err(invalid("A rank is 1 or more."));
    }
    let flag = |sent: Option<Option<bool>>, column: &str, cleared: bool| {
        sent.map_or_else(|| row.get(column), |v| v.unwrap_or(cleared))
    };
    if let Some(Some(cover)) = &body.cover_file_id {
        let image: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM race_files WHERE id=$1 AND entry_id=$2 AND content_type<>'application/pdf')")
            .bind(cover)
            .bind(&id)
            .fetch_one(&mut *conn)
            .await
            .map_err(database)?;
        if !image {
            return Err(invalid("coverFileId must be an image of this entry."));
        }
    }
    let cover: Option<String> = body
        .cover_file_id
        .unwrap_or_else(|| row.get("cover_file_id"));
    // Saying how the race went makes it the runner's own; any other change still keeps the entry.
    sqlx::query("UPDATE race_entries SET distance_id=$2, status=$3, bib=$4, official_time_seconds=$5, rank_overall=$6, rank_gender=$7, rank_age_group=$8, is_public=$9, show_bib=$10, show_before_race=$11, cover_file_id=$12, updated_at=now(), \
        made_by_link=CASE WHEN (status,official_time_seconds,rank_overall,rank_gender,rank_age_group) IS DISTINCT FROM ($3,$5,$6,$7,$8) THEN NULL \
        WHEN made_by_link='entry' AND (distance_id,bib,is_public,show_bib,show_before_race,cover_file_id) IS DISTINCT FROM ($2,$4,$9,$10,$11,$12) THEN 'status' \
        ELSE made_by_link END WHERE id=$1")
        .bind(&id)
        .bind(distance)
        .bind(status)
        .bind(bib)
        .bind(time)
        .bind(ranks[0])
        .bind(ranks[1])
        .bind(ranks[2])
        .bind(flag(body.is_public, "is_public", true))
        .bind(flag(body.show_bib, "show_bib", false))
        .bind(flag(body.show_before_race, "show_before_race", false))
        .bind(cover)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    let after = visibility::snapshot(conn, &id).await?;
    visibility::record_change(conn, &id, before, after).await?;
    Ok(id)
}

/// A race cannot be finished, or left unfinished, before its first day.
async fn check_started(
    conn: &mut PgConnection,
    event: &str,
    distance: Option<&str>,
) -> Result<(), ApiError> {
    let early: bool = sqlx::query_scalar("SELECT COALESCE(d.start_date,ev.first_date) > $3::date FROM race_events ev LEFT JOIN race_distances d ON d.event_id=ev.id AND d.id=$2 WHERE ev.id=$1")
        .bind(event)
        .bind(distance)
        .bind(today().to_string())
        .fetch_one(conn)
        .await
        .map_err(database)?;
    if early {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RACE_NOT_YET",
            "The race has not started yet: before its day the status can only be planned or dns.",
        ));
    }
    Ok(())
}

/// Deletes the entry and, by cascade, its files; the run stays.
pub async fn remove(conn: &mut PgConnection, owner: &str, id: &str) -> Result<(), ApiError> {
    let event = entry_event(conn, owner, id).await?;
    events::lock(conn, &[&event]).await?;
    let done = sqlx::query("DELETE FROM race_entries WHERE id=$1 AND owner_id=$2")
        .bind(id)
        .bind(owner)
        .execute(conn)
        .await
        .map_err(database)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    Ok(())
}

pub(super) async fn reject(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
    event: &str,
) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO race_rejections(activity_id,owner_id,event_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
        .bind(activity)
        .bind(owner)
        .bind(event)
        .execute(conn)
        .await
        .map_err(database)?;
    Ok(())
}

/// The event of the entry this run is confirmed on.
async fn confirmed_event(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
) -> Result<Option<String>, ApiError> {
    sqlx::query_scalar("SELECT event_id FROM race_entries WHERE owner_id=$1 AND activity_id=$2")
        .bind(owner)
        .bind(activity)
        .fetch_optional(conn)
        .await
        .map_err(database)
}

/// Locks the run, so that two changes of its link take turns, and answers its row. Taken before any event's lock.
/// NO KEY: a merge, which holds event locks, still writes links to the run.
async fn lock_run(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
) -> Result<Option<PgRow>, ApiError> {
    sqlx::query("SELECT (a.summary->>'distanceMeters')::float8 AS meters FROM runs_activities a WHERE a.owner_id=$1 AND a.id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) FOR NO KEY UPDATE")
        .bind(owner)
        .bind(activity)
        .fetch_optional(conn)
        .await
        .map_err(database)
}

/// Links the run to the owner's entry for the event, creating the entry, and moving the run off another one.
/// `replace` allows the entry to drop a different run. The caller owns the transaction.
pub async fn confirm_run(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
    event_id: &str,
    distance_id: Option<&str>,
    replace: bool,
) -> Result<String, ApiError> {
    let run = lock_run(conn, owner, activity)
        .await?
        .ok_or_else(ApiError::not_found)?;
    let meters: Option<f64> = run.get("meters");
    // Read after the run's lock: another move may have just committed.
    let held = confirmed_event(conn, owner, activity).await?;
    let mut ids = vec![event_id];
    ids.extend(held.as_deref());
    let event = events::lock(conn, &ids).await?.remove(0);
    events::load(conn, owner, &event).await?;
    if let Some(distance) = distance_id {
        check_distance(conn, &event, distance).await?;
    }
    let existing = sqlx::query(
        "SELECT id, activity_id FROM race_entries WHERE owner_id=$1 AND event_id=$2 FOR UPDATE",
    )
    .bind(owner)
    .bind(&event)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?;
    if let Some(other) = existing
        .as_ref()
        .and_then(|row| row.get::<Option<String>, _>("activity_id"))
        .filter(|other| other != activity)
    {
        if !replace {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "RACE_ENTRY_HAS_RUN",
                "This entry already has another run.",
            ));
        }
        reject(conn, owner, &other, &event).await?;
    }
    // Leaving another event undoes what confirming did there.
    end_link(conn, owner, activity, Some(&event)).await?;
    sqlx::query("DELETE FROM race_rejections WHERE activity_id=$1 AND event_id=$2")
        .bind(activity)
        .bind(&event)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    let new = existing.is_none();
    let (id, before) = match existing {
        Some(row) => {
            let id: String = row.get("id");
            let before = visibility::snapshot(conn, &id).await?;
            (id, before)
        }
        None => (
            insert(conn, owner, &event).await?,
            visibility::Snapshot::default(),
        ),
    };
    // While confirming is all that was said about the entry, its status follows the run. A finish that stayed
    // after its run was deleted is the runner's record.
    sqlx::query("WITH e AS (SELECT status, \
            COALESCE($4::float8 >= $5 * (SELECT meters FROM race_distances WHERE id=COALESCE($3,r.distance_id)), false) AS full_run, \
            CASE WHEN $6 THEN 'entry' WHEN r.activity_id IS NOT NULL OR r.status='planned' THEN r.made_by_link END AS made \
            FROM race_entries r WHERE r.id=$1) \
        UPDATE race_entries SET activity_id=$2, distance_id=COALESCE($3,distance_id), \
        status=CASE WHEN e.made IS NOT NULL THEN CASE WHEN e.full_run THEN 'finished' ELSE 'planned' END \
            WHEN e.status='planned' AND e.full_run THEN 'finished' ELSE e.status END, \
        made_by_link=COALESCE(e.made, CASE WHEN e.status='planned' AND e.full_run THEN 'status' END), \
        updated_at=now() FROM e WHERE id=$1")
        .bind(&id)
        .bind(activity)
        .bind(distance_id)
        .bind(meters)
        .bind(FINISHED_SHARE)
        .bind(new)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    let after = visibility::snapshot(conn, &id).await?;
    visibility::record_change(conn, &id, before, after).await?;
    Ok(id)
}

/// Clears a confirmed link (the entry stays) and remembers that the run is not that event.
pub async fn unlink_run(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
) -> Result<(), ApiError> {
    lock_run(conn, owner, activity).await?;
    let Some(event) = confirmed_event(conn, owner, activity).await? else {
        return Ok(());
    };
    let event = events::lock(conn, &[&event]).await?.remove(0);
    end_link(conn, owner, activity, None).await?;
    reject(conn, owner, activity, &event).await
}

/// Takes the run off the entry it is confirmed on, unless that entry is for `staying`, and undoes what confirming
/// did by itself: an entry it made goes, unless files were added, and a finish it set goes back to planned.
/// The caller holds the run's and the events' locks.
async fn end_link(
    conn: &mut PgConnection,
    owner: &str,
    activity: &str,
    staying: Option<&str>,
) -> Result<(), ApiError> {
    // Locked first, so that an upload in progress has stored its file before the files are looked for.
    let Some(id) = sqlx::query_scalar::<_, String>("SELECT id FROM race_entries WHERE owner_id=$1 AND activity_id=$2 AND event_id IS DISTINCT FROM $3 FOR UPDATE")
        .bind(owner)
        .bind(activity)
        .bind(staying)
        .fetch_optional(&mut *conn)
        .await
        .map_err(database)?
    else {
        return Ok(());
    };
    let deleted = sqlx::query("DELETE FROM race_entries WHERE id=$1 AND made_by_link='entry' AND NOT EXISTS(SELECT 1 FROM race_files WHERE entry_id=$1)")
        .bind(&id)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    if deleted.rows_affected() > 0 {
        return Ok(());
    }
    let before = visibility::snapshot(conn, &id).await?;
    sqlx::query("UPDATE race_entries SET activity_id=NULL, status=CASE WHEN made_by_link IS NULL THEN status ELSE 'planned' END, made_by_link=NULL, updated_at=now() WHERE id=$1")
        .bind(&id)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    let after = visibility::snapshot(conn, &id).await?;
    visibility::record_change(conn, &id, before, after).await
}

/// Moves every entry of a merged event onto the survivor. A runner on both keeps the survivor's entry: its empty
/// fields are filled, files move, and the number of differing values is returned. Anything either entry kept
/// private stays private. The caller has locked both events.
pub async fn combine(
    conn: &mut PgConnection,
    from_event: &str,
    into_event: &str,
    distance_map: &HashMap<String, String>,
) -> Result<usize, ApiError> {
    let rows = sqlx::query("SELECT l.id, l.distance_id, s.id AS survivor FROM race_entries l LEFT JOIN race_entries s ON s.owner_id=l.owner_id AND s.event_id=$2 WHERE l.event_id=$1 ORDER BY l.id FOR UPDATE OF l")
        .bind(from_event)
        .bind(into_event)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
    let mut conflicts = 0;
    for row in rows {
        let id: String = row.get("id");
        let distance: Option<String> = row.get("distance_id");
        let distance = distance.map(|d| distance_map.get(&d).cloned().unwrap_or(d));
        let Some(survivor) = row.get::<Option<String>, _>("survivor") else {
            sqlx::query("UPDATE race_entries SET event_id=$2, distance_id=$3 WHERE id=$1")
                .bind(&id)
                .bind(into_event)
                .bind(distance)
                .execute(&mut *conn)
                .await
                .map_err(database)?;
            continue;
        };
        let differing: i32 = sqlx::query_scalar("SELECT num_nonnulls(NULLIF(s.distance_id<>$3,false), NULLIF(s.status<>l.status AND 'planned' NOT IN (s.status,l.status),false), \
            NULLIF(s.bib<>l.bib,false), NULLIF(s.official_time_seconds<>l.official_time_seconds,false), NULLIF(s.rank_overall<>l.rank_overall,false), \
            NULLIF(s.rank_gender<>l.rank_gender,false), NULLIF(s.rank_age_group<>l.rank_age_group,false), NULLIF(s.activity_id<>l.activity_id,false), \
            NULLIF(s.cover_file_id<>l.cover_file_id,false)) FROM race_entries s, race_entries l WHERE s.id=$1 AND l.id=$2")
            .bind(&survivor)
            .bind(&id)
            .bind(distance.as_deref())
            .fetch_one(&mut *conn)
            .await
            .map_err(database)?;
        conflicts += differing as usize;
        let before = visibility::snapshot(conn, &survivor).await?;
        sqlx::query("UPDATE race_files SET entry_id=$2 WHERE entry_id=$1")
            .bind(&id)
            .bind(&survivor)
            .execute(&mut *conn)
            .await
            .map_err(database)?;
        sqlx::query("WITH l AS (DELETE FROM race_entries WHERE id=$2 RETURNING *) \
            UPDATE race_entries s SET distance_id=COALESCE(s.distance_id,$3), status=CASE WHEN s.status='planned' THEN l.status ELSE s.status END, \
            made_by_link=CASE WHEN s.made_by_link IS NOT NULL AND l.made_by_link IS NOT NULL THEN GREATEST(s.made_by_link,l.made_by_link) END, \
            bib=COALESCE(s.bib,l.bib), official_time_seconds=COALESCE(s.official_time_seconds,l.official_time_seconds), \
            rank_overall=COALESCE(s.rank_overall,l.rank_overall), rank_gender=COALESCE(s.rank_gender,l.rank_gender), \
            rank_age_group=COALESCE(s.rank_age_group,l.rank_age_group), activity_id=COALESCE(s.activity_id,l.activity_id), \
            cover_file_id=COALESCE(s.cover_file_id,l.cover_file_id), is_public=s.is_public AND l.is_public, \
            show_bib=s.show_bib AND l.show_bib, show_before_race=s.show_before_race AND l.show_before_race, updated_at=now() \
            FROM l WHERE s.id=$1")
            .bind(&survivor)
            .bind(&id)
            .bind(distance.as_deref())
            .execute(&mut *conn)
            .await
            .map_err(database)?;
        let after = visibility::snapshot(conn, &survivor).await?;
        visibility::record_change(conn, &survivor, before, after).await?;
    }
    Ok(conflicts)
}

/// What a PB is computed from: the owner's entries, or only those a viewer may see.
pub struct Outcome<'a> {
    pub entry: &'a str,
    pub status: &'a str,
    pub meters: Option<i32>,
    pub seconds: Option<i32>,
    pub date: &'a str,
}

pub struct Best {
    pub label: String,
    pub meters: i32,
    pub time_seconds: i32,
    pub entry_id: String,
    /// Finished races at this distance.
    pub races: usize,
}
impl Best {
    pub fn json(&self) -> Value {
        json!({"label": self.label, "meters": self.meters, "timeSeconds": self.time_seconds, "entryId": self.entry_id})
    }
}

/// Sort key and label of the group an official distance belongs to.
fn group(meters: i32) -> (i32, String) {
    match meters {
        21_000..=21_200 => (211, "HALF".into()),
        42_000..=42_300 => (422, "FULL".into()),
        _ => {
            let tenths = (meters + 50) / 100;
            let label = if tenths % 10 == 0 {
                format!("{}K", tenths / 10)
            } else {
                format!("{}.{}K", tenths / 10, tenths % 10)
            };
            (tenths, label)
        }
    }
}

/// The fastest finish per distance, shortest distance first; on a tie the earlier race holds it.
pub fn personal_bests<'a>(outcomes: impl IntoIterator<Item = Outcome<'a>>) -> Vec<Best> {
    /// Seconds, date, meters and entry: the smallest is the best.
    type Finish<'a> = (i32, &'a str, i32, &'a str);
    let mut groups: BTreeMap<(i32, String), (usize, Finish)> = BTreeMap::new();
    for o in outcomes {
        let (Some(meters), Some(seconds), "finished") = (o.meters, o.seconds, o.status) else {
            continue;
        };
        let found = (seconds, o.date, meters, o.entry);
        let best = groups.entry(group(meters)).or_insert((0, found));
        best.0 += 1;
        best.1 = best.1.min(found);
    }
    groups
        .into_iter()
        .map(
            |((_, label), (races, (time_seconds, _, meters, entry)))| Best {
                label,
                meters,
                time_seconds,
                entry_id: entry.to_owned(),
                races,
            },
        )
        .collect()
}

/// The distance object of an event's JSON.
pub fn distance_of(event: &Value, distance_id: Option<&str>) -> Value {
    event["distances"]
        .as_array()
        .and_then(|all| all.iter().find(|d| d["id"].as_str() == distance_id))
        .cloned()
        .unwrap_or(Value::Null)
}

/// The JSON of each of these events.
pub async fn event_jsons(
    conn: &mut PgConnection,
    ids: &[String],
) -> Result<HashMap<String, Value>, ApiError> {
    Ok(events::load_many(conn, ids)
        .await?
        .into_iter()
        .map(|(id, event)| (id, events::event_json(&event)))
        .collect())
}

/// Every entry of the owner, latest race first, and the PBs over them.
pub async fn owned(
    conn: &mut PgConnection,
    owner: &str,
) -> Result<(Vec<Value>, Vec<Best>), ApiError> {
    let rows = sqlx::query("SELECT e.id, e.event_id, e.distance_id, d.meters, COALESCE(d.start_date,ev.last_date)::text AS race_date, e.status, e.activity_id, e.bib, \
        e.official_time_seconds, COALESCE(e.official_time_seconds, round((a.summary->>'timerTimeSeconds')::float8)::int) AS time_seconds, \
        e.rank_overall, e.rank_gender, e.rank_age_group, e.is_public, e.show_bib, e.show_before_race, e.cover_file_id, \
        a.local_date::text AS run_day, (a.summary->>'distanceMeters')::float8 AS recorded, \
        (a.summary_projection->'routeShape'->'points'->0)::text AS point, (a.summary_projection->'frame')::text AS frame \
        FROM race_entries e JOIN race_events ev ON ev.id=e.event_id LEFT JOIN race_distances d ON d.id=e.distance_id \
        LEFT JOIN runs_activities a ON a.id=e.activity_id WHERE e.owner_id=$1 ORDER BY race_date DESC, e.id DESC")
        .bind(owner)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
    let ids: Vec<String> = rows.iter().map(|row| row.get("id")).collect();
    let event_ids: Vec<String> = rows.iter().map(|row| row.get("event_id")).collect();
    let events = event_jsons(conn, &event_ids).await?;
    let mut files = files::of_entries(conn, &ids).await?;
    let bests = personal_bests(rows.iter().map(|row| Outcome {
        entry: row.get("id"),
        status: row.get("status"),
        meters: row.get("meters"),
        seconds: row.get("time_seconds"),
        date: row.get("race_date"),
    }));
    let entries = rows
        .iter()
        .map(|row| {
            let id: &str = row.get("id");
            let event = events
                .get(row.get::<&str, _>("event_id"))
                .cloned()
                .unwrap_or(Value::Null);
            let distance_id: Option<&str> = row.get("distance_id");
            let official: Option<i32> = row.get("official_time_seconds");
            let time: Option<i32> = row.get("time_seconds");
            json!({
                "id": id,
                "distance": distance_of(&event, distance_id),
                "event": event,
                "raceDate": row.get::<&str, _>("race_date"),
                "status": row.get::<&str, _>("status"),
                "activityId": row.get::<Option<&str>, _>("activity_id"),
                "timeSeconds": time,
                "timeSource": time.map(|_| if official.is_some() { "official" } else { "watch" }),
                "distanceId": distance_id,
                "bib": row.get::<Option<&str>, _>("bib"),
                "officialTimeSeconds": official,
                "rankOverall": row.get::<Option<i32>, _>("rank_overall"),
                "rankGender": row.get::<Option<i32>, _>("rank_gender"),
                "rankAgeGroup": row.get::<Option<i32>, _>("rank_age_group"),
                "isPublic": row.get::<bool, _>("is_public"),
                "showBib": row.get::<bool, _>("show_bib"),
                "showBeforeRace": row.get::<bool, _>("show_before_race"),
                "coverFileId": row.get::<Option<&str>, _>("cover_file_id"),
                "files": files.remove(id).unwrap_or_default(),
                "isPb": bests.iter().any(|best| best.entry_id == id),
                "raceReplay": row.get::<Option<&str>, _>("run_day").is_some_and(|day| {
                    let start = stored_start(row.get("point"), row.get("frame"));
                    scenes::of(day, start, row.get("recorded")).is_some()
                }),
            })
        })
        .collect();
    Ok((entries, bests))
}

pub async fn owner_view(
    conn: &mut PgConnection,
    owner: &str,
    entry_id: &str,
) -> Result<Value, ApiError> {
    owned(conn, owner)
        .await?
        .0
        .into_iter()
        .find(|entry| entry["id"] == entry_id)
        .ok_or_else(not_found)
}

/// The owner's Races that are confirmed on no event, latest first, each with what the library offers for it.
pub async fn unlinked_races(conn: &mut PgConnection, owner: &str) -> Result<Vec<Value>, ApiError> {
    let mut rows = sqlx::query("SELECT a.id, a.local_date::text AS day, (a.summary->>'distanceMeters')::float8 AS meters, (a.summary->>'timerTimeSeconds')::float8 AS seconds, COALESCE(own.name,pt.name) AS run_type \
        FROM runs_activities a LEFT JOIN run_types own ON own.id=a.run_type_id AND own.owner_id=a.owner_id \
        LEFT JOIN LATERAL (SELECT rt.name FROM planned_workouts p JOIN run_types rt ON rt.id=p.run_type_id AND rt.owner_id=p.owner_id WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1) pt ON true \
        WHERE a.owner_id=$1 AND COALESCE(own.name,pt.name) IS NOT NULL \
        AND NOT EXISTS(SELECT 1 FROM race_entries e WHERE e.activity_id=a.id) \
        AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) ORDER BY a.start_order DESC, a.id DESC")
        .bind(owner)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
    rows.retain(|row| is_race(row.get("run_type")));
    let ids: Vec<String> = rows.iter().map(|row| row.get("id")).collect();
    let mut races = matching::race(conn, owner, &ids).await?;
    Ok(rows
        .iter()
        .map(|row| {
            let id: &str = row.get("id");
            json!({
                "activityId": id,
                "localDate": row.get::<&str, _>("day"),
                "distanceMeters": row.get::<Option<f64>, _>("meters"),
                "timerSeconds": row.get::<Option<f64>, _>("seconds"),
                "race": races.remove(id),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finish(entry: &'static str, meters: i32, seconds: i32) -> Outcome<'static> {
        Outcome {
            entry,
            status: "finished",
            meters: Some(meters),
            seconds: Some(seconds),
            date: "2026-01-01",
        }
    }

    #[test]
    fn personal_bests_group_by_official_distance_and_skip_unfinished() {
        let mut dnf = finish("dnf", 10_000, 1);
        dnf.status = "dnf";
        let bests = personal_bests([
            finish("half-slow", 21_100, 7_000),
            finish("half-fast", 21_000, 6_500),
            finish("ten", 10_040, 3_000),
            dnf,
        ]);
        let found: Vec<(&str, &str, usize)> = bests
            .iter()
            .map(|b| (b.label.as_str(), b.entry_id.as_str(), b.races))
            .collect();
        assert_eq!(found, [("10K", "ten", 1), ("HALF", "half-fast", 2)]);
    }
}

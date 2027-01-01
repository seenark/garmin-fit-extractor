//! The race tools of the MCP server. They call the functions the web routes call; only the confirmation
//! rule and the paging of large answers are their own.
use std::collections::HashMap;

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Map, Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{BatchArguments, Caller, OpFailure, arguments, check_batch_size, day, granted};
use crate::{
    app::AppState,
    error::ApiError,
    races::{
        cabinets::{self, CabinetBody},
        database,
        entries::{self, EntryBody, Target},
        events::{self, Actor, Change, Edit, EventBody},
        files::{self, FileChange, LinkTarget, RaceFiles},
        matching, moderation,
    },
    routes::{
        activity_run_type::Source, oauth::RACES_SCOPE, plan::error_text, race_entries::my_races,
        race_events::detail_json, race_name::is_race,
    },
};

/// Longest calendar range one search answers, as on the web.
const MAX_RANGE_DAYS: i64 = 400;
const MAX_EVENTS: usize = 20;
/// Characters of the main list of one answer; with the rest it stays under the client's result limit.
const PAGE_CHARS: usize = 22_000;
/// Characters of each smaller list beside it.
const SIDE_CHARS: usize = 8_000;
const MAX_SIMILAR: usize = 5;

/// As many items from `offset` as fit `budget` characters (at least one), and where the next page starts.
fn page(items: Value, offset: usize, max: usize, budget: usize) -> (Vec<Value>, Option<usize>) {
    let Value::Array(items) = items else {
        return (Vec::new(), None);
    };
    let total = items.len();
    let mut used = 0;
    let mut taken = Vec::new();
    for item in items.into_iter().skip(offset).take(max) {
        used += item.to_string().chars().count() + 1;
        if used > budget && !taken.is_empty() {
            break;
        }
        taken.push(item);
    }
    let next = offset + taken.len();
    (taken, (next < total).then_some(next))
}

/// Replaces `answer[key]` with one page of it, adding `total` and `nextOffset`.
fn paged(answer: &mut Value, key: &str, offset: usize, max: usize) {
    let items = answer[key].take();
    let total = items.as_array().map_or(0, Vec::len);
    let (items, next) = page(items, offset, max, PAGE_CHARS);
    answer[key] = items.into();
    answer["total"] = total.into();
    answer["nextOffset"] = json!(next);
}

fn failed(error: sqlx::Error) -> String {
    error_text(database(error))
}

/// An id as stored; anything else names nothing.
fn stored_id(text: &str, missing: fn() -> ApiError) -> Result<String, String> {
    crate::races::stored_id(text, missing).map_err(error_text)
}

fn may_moderate(scope: &str) -> Result<(), String> {
    if granted(scope, &[RACES_SCOPE]) {
        Ok(())
    } else {
        Err(format!(
            "Moderation needs the {RACES_SCOPE} permission: ask the runner to reconnect and allow it."
        ))
    }
}

/// The Race Name and event of the runner's own Races, on the activity objects in the same order as `ids`.
pub(super) async fn add_race_fields(
    state: &AppState,
    owner: &str,
    ids: &[String],
    activities: &mut [Value],
) -> Result<(), String> {
    let mut conn = state.db.acquire().await.map_err(failed)?;
    let races = matching::for_runs(&mut conn, owner, ids)
        .await
        .map_err(error_text)?;
    for (id, activity) in ids.iter().zip(activities) {
        if let Some(race) = races.get(id) {
            if let Some(name) = &race.name {
                activity["raceName"] = json!(name);
            }
            if let Some(event) = &race.event {
                activity["raceEvent"] = json!(event);
            }
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct FindArguments {
    q: Option<String>,
    from: Option<String>,
    to: Option<String>,
    event_id: Option<String>,
    activity_id: Option<String>,
    proposals: Option<bool>,
    hidden: Option<bool>,
    offset: Option<usize>,
}

/// Race Replay is drawn only in the web app, so MCP answers leave out its flag.
pub(super) fn without_replay(mut answer: Value) -> Value {
    match &mut answer {
        Value::Object(map) => {
            map.remove("raceReplay");
            for value in map.values_mut() {
                *value = without_replay(value.take());
            }
        }
        Value::Array(items) => {
            for item in items {
                *item = without_replay(item.take());
            }
        }
        _ => {}
    }
    answer
}

pub(super) async fn find_races(caller: &Caller, args: &Value) -> Result<Value, String> {
    let args: FindArguments = arguments(args)?;
    let scope = &caller.grant.scope;
    let owner = caller.grant.user_id.to_string();
    let offset = args.offset.unwrap_or(0);
    let proposals = args.proposals == Some(true);
    let hidden = args.hidden == Some(true);
    let modes = [
        args.event_id.is_some(),
        args.activity_id.is_some(),
        proposals,
        hidden,
    ];
    if modes.into_iter().filter(|chosen| *chosen).count() > 1 {
        return Err("Give only one of eventId, activityId, proposals or hidden.".into());
    }
    let mut conn = state_conn(caller).await?;
    if let Some(activity) = &args.activity_id {
        let activity = stored_id(activity, ApiError::not_found)?;
        let race = matching::race(&mut conn, &owner, std::slice::from_ref(&activity))
            .await
            .map_err(error_text)?
            .remove(&activity)
            .ok_or_else(|| error_text(ApiError::not_found()))?;
        return Ok(json!({"race": race}));
    }
    if let Some(event) = &args.event_id {
        return event_page(&mut conn, scope, &owner, event).await;
    }
    if proposals {
        may_moderate(scope)?;
        let actor = Actor::for_user(&mut conn, &owner)
            .await
            .map_err(error_text)?;
        let found = moderation::proposals(&mut conn, &actor)
            .await
            .map_err(error_text)?;
        let mut answer = json!({"proposals": found});
        paged(&mut answer, "proposals", offset, MAX_EVENTS);
        return Ok(answer);
    }
    let q = args.q.as_deref().unwrap_or_default().trim();
    let found = if hidden {
        may_moderate(scope)?;
        let actor = Actor::for_user(&mut conn, &owner)
            .await
            .map_err(error_text)?;
        moderation::list(&mut conn, &actor, q, true)
            .await
            .map_err(error_text)?
    } else {
        let found = match args.from.as_deref().or(args.to.as_deref()) {
            Some(one) => {
                let from = day(args.from.as_deref().unwrap_or(one))?;
                let to = day(args.to.as_deref().unwrap_or(one))?;
                let days = events::date(from)
                    .zip(events::date(to))
                    .map(|(from, to)| (to - from).num_days());
                if !days.is_some_and(|days| (0..=MAX_RANGE_DAYS).contains(&days)) {
                    return Err(error_text(events::invalid_request()));
                }
                let q = q.to_lowercase();
                let mut found = events::on_days(&mut conn, &owner, from, to)
                    .await
                    .map_err(error_text)?;
                found.retain(|event| event.name.to_lowercase().contains(&q));
                found
            }
            None => events::search(&mut conn, &owner, q, None, 50)
                .await
                .map_err(error_text)?,
        };
        found.iter().map(events::event_json).collect()
    };
    let mut answer = json!({"events": found});
    paged(&mut answer, "events", offset, MAX_EVENTS);
    Ok(answer)
}

async fn state_conn(caller: &Caller) -> Result<sqlx::pool::PoolConnection<sqlx::Postgres>, String> {
    caller.state.db.acquire().await.map_err(failed)
}

/// The web event page with the runner's own entry in full, and for a moderator who may write, who added it
/// and its latest versions.
async fn event_page(
    conn: &mut PgConnection,
    scope: &str,
    owner: &str,
    id: &str,
) -> Result<Value, String> {
    let id = stored_id(id, events::not_found)?;
    let mut answer = detail_json(conn, owner, &id).await.map_err(error_text)?;
    if let Some(entry) = answer["entry"]["id"].as_str().map(str::to_owned) {
        let mut entry = entries::owner_view(conn, owner, &entry)
            .await
            .map_err(error_text)?;
        // The event is already in the answer.
        if let Some(entry) = entry.as_object_mut() {
            entry.remove("event");
        }
        answer["entry"] = entry;
    }
    let runners = answer["runners"].take();
    answer["runnerCount"] = runners.as_array().map_or(0, Vec::len).into();
    answer["runners"] = page(runners, 0, usize::MAX, SIDE_CHARS).0.into();
    if answer["canModerate"] == true && granted(scope, &[RACES_SCOPE]) {
        let event = answer["event"]["id"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let actor = Actor::for_user(conn, owner).await.map_err(error_text)?;
        match moderation::review(conn, &actor, &event).await {
            Ok(mut review) => {
                let history = page(review["history"].take(), 0, 10, SIDE_CHARS).0;
                answer["moderation"] = json!({
                    "hidden": review["hidden"], "adder": review["adder"], "history": history,
                });
            }
            // A Test Account event is outside moderation.
            Err(error) if error.code() == "NOT_FOUND" => {}
            Err(error) => return Err(error_text(error)),
        }
    }
    Ok(answer)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct CabinetArguments {
    cabinet_id: Option<String>,
    entry_id: Option<String>,
    list: Option<bool>,
    q: Option<String>,
    cursor: Option<String>,
    offset: Option<usize>,
}

pub(super) async fn get_race_cabinet(caller: &Caller, args: &Value) -> Result<Value, String> {
    let args: CabinetArguments = arguments(args)?;
    let owner = caller.grant.user_id.to_string();
    let offset = args.offset.unwrap_or(0);
    let listing = args.list == Some(true) || args.q.is_some() || args.cursor.is_some();
    if listing && (args.cabinet_id.is_some() || args.entry_id.is_some()) {
        return Err("list, q and cursor cannot be combined with cabinetId or entryId.".into());
    }
    let mut conn = state_conn(caller).await?;
    if listing {
        let answer = cabinets::list(&mut conn, &owner, args.q.as_deref(), args.cursor.as_deref())
            .await
            .map_err(error_text)?;
        return Ok(fit_cabinets(answer));
    }
    match (&args.cabinet_id, &args.entry_id) {
        (Some(cabinet), Some(entry)) => {
            let cabinet = stored_id(cabinet, cabinets::not_found)?;
            let entry = stored_id(entry, entries::not_found)?;
            cabinets::entry_view(&mut conn, &owner, &cabinet, &entry)
                .await
                .map_err(error_text)
        }
        (Some(cabinet), None) => {
            let cabinet = stored_id(cabinet, cabinets::not_found)?;
            let mut answer = cabinets::view(&mut conn, &owner, &cabinet)
                .await
                .map_err(error_text)?;
            paged(&mut answer, "entries", offset, usize::MAX);
            Ok(answer)
        }
        (None, Some(entry)) => {
            let entry = stored_id(entry, entries::not_found)?;
            entries::owner_view(&mut conn, &owner, &entry)
                .await
                .map_err(error_text)
        }
        (None, None) => {
            let mut answer = my_races(&mut conn, &caller.files, &owner)
                .await
                .map_err(error_text)?;
            let unlinked = answer["unlinkedRaces"].take();
            answer["unlinkedRaceCount"] = unlinked.as_array().map_or(0, Vec::len).into();
            answer["unlinkedRaces"] = page(unlinked, 0, 5, SIDE_CHARS).0.into();
            paged(&mut answer, "entries", offset, usize::MAX);
            Ok(answer)
        }
    }
}

/// The web's list page, cut short when it is too large, with the cursor of the last row kept.
fn fit_cabinets(mut answer: Value) -> Value {
    let rows = answer["cabinets"].take();
    let (rows, cut) = page(rows, 0, usize::MAX, PAGE_CHARS + SIDE_CHARS);
    if cut.is_some()
        && let Some(last) = rows.last()
        && let Some(at) = last["updatedAt"]
            .as_str()
            .and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok())
    {
        answer["nextCursor"] = format!(
            "{}_{}",
            at.timestamp_micros(),
            last["id"].as_str().unwrap_or_default()
        )
        .into();
    }
    answer["cabinets"] = rows.into();
    answer
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct LinkArguments {
    entry_id: Option<String>,
    category: Option<String>,
    event_id: Option<String>,
    cabinet_picture: Option<bool>,
}

pub(super) async fn create_upload_link(caller: &Caller, args: &Value) -> Result<Value, String> {
    let args: LinkArguments = arguments(args)?;
    let origin = caller
        .state
        .app_origin
        .as_deref()
        .ok_or_else(|| error_text(ApiError::service_unavailable()))?;
    let (target, page) = match (
        &args.entry_id,
        &args.category,
        &args.event_id,
        args.cabinet_picture == Some(true),
    ) {
        (Some(entry_id), Some(category), None, false) => (
            LinkTarget::EntryFile { entry_id, category },
            format!("{origin}/cabinet/entries/{entry_id}"),
        ),
        (None, None, Some(event_id), false) => (
            LinkTarget::EventCover { event_id },
            format!("{origin}/races/{event_id}"),
        ),
        (None, None, None, true) => (LinkTarget::CabinetPicture, format!("{origin}/cabinet")),
        _ => {
            return Err(
                "Give exactly one target: entryId with category, eventId, or cabinetPicture=true."
                    .into(),
            );
        }
    };
    caller.files.store().map_err(error_text)?;
    let mut conn = state_conn(caller).await?;
    let (token, expires) = files::create_link(&mut conn, &caller.grant.user_id.to_string(), target)
        .await
        .map_err(error_text)?;
    let url = format!("{origin}/api/v2/race-uploads/{token}");
    Ok(json!({
        "command": format!("curl --fail-with-body -X POST --data-binary @'FILE' -H 'X-File-Name: FILE' '{url}'"),
        "uploadUrl": url,
        "expiresAt": expires,
        "pageUrl": page,
    }))
}

/// What an operation must have `confirm=true` for.
#[derive(Clone, Copy)]
enum Needs {
    Always(&'static str),
    /// The field makes something visible to others when it is true (or null, which restores a public default).
    Shows(&'static str),
    FirstPublicName,
    ReplacesChoice,
    Unlinks,
    ReplacesRunType,
}

const DELETES: Needs = Needs::Always("deletes it for good");
const MODERATES: Needs = Needs::Always("changes the library for every runner");

/// The whole confirmation rule.
const CONFIRM: &[(&str, Needs)] = &[
    ("delete_event", DELETES),
    ("delete_entry", DELETES),
    ("delete_file", DELETES),
    ("decide_proposal", MODERATES),
    ("hide_event", MODERATES),
    ("merge_events", MODERATES),
    ("restore_event", MODERATES),
    ("enter_race", Needs::Shows("isPublic")),
    ("enter_race", Needs::Shows("showBib")),
    ("enter_race", Needs::Shows("showBeforeRace")),
    ("update_entry", Needs::Shows("isPublic")),
    ("update_entry", Needs::Shows("showBib")),
    ("update_entry", Needs::Shows("showBeforeRace")),
    ("update_file", Needs::Shows("isPublic")),
    ("update_cabinet", Needs::Shows("isPublic")),
    ("update_cabinet", Needs::FirstPublicName),
    ("link_run", Needs::ReplacesChoice),
    ("link_run", Needs::ReplacesRunType),
    ("reject_run", Needs::Unlinks),
];

/// Why the runner must agree to this operation, as things stand now.
async fn reasons(
    conn: &mut PgConnection,
    owner: &str,
    op: &str,
    fields: &Map<String, Value>,
) -> Result<Vec<String>, ApiError> {
    let text = |key: &str| fields.get(key).and_then(Value::as_str);
    let mut reasons = Vec::new();
    for (_, needs) in CONFIRM.iter().filter(|(name, _)| *name == op) {
        let reason = match *needs {
            Needs::Always(reason) => Some(reason.to_owned()),
            Needs::Shows(field) => fields
                .get(field)
                .is_some_and(|v| *v == true || (field == "isPublic" && v.is_null()))
                .then(|| format!("sets {field}, which shows more to others")),
            Needs::FirstPublicName => {
                let current: Option<(Option<String>, bool)> = sqlx::query_as(
                    "SELECT name, is_public FROM race_cabinets WHERE owner_id=$1",
                )
                .bind(owner)
                .fetch_optional(&mut *conn)
                .await
                .map_err(database)?;
                let (name, public) = current.unwrap_or((None, true));
                let public = fields
                    .get("isPublic")
                    .map_or(public, |v| v.as_bool().unwrap_or(true));
                (name.is_none() && public && text("name").is_some())
                    .then(|| "names a public cabinet, which lists it to every runner".to_owned())
            }
            Needs::ReplacesChoice => sqlx::query_scalar::<_, bool>(
                "WITH t AS (SELECT COALESCE(merged_into,id) AS id FROM race_events WHERE id=$3) \
                 SELECT EXISTS(SELECT 1 FROM race_entries e, t WHERE e.owner_id=$1 AND e.activity_id IS NOT NULL \
                    AND (e.activity_id=$2) <> (e.event_id=t.id)) \
                 OR EXISTS(SELECT 1 FROM race_rejections r, t WHERE r.owner_id=$1 AND r.activity_id=$2 AND r.event_id=t.id)",
            )
            .bind(owner)
            .bind(text("activityId"))
            .bind(text("eventId"))
            .fetch_one(&mut *conn)
            .await
            .map_err(database)?
            .then(|| "replaces a link or a rejection the runner made".to_owned()),
            Needs::Unlinks => sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM race_entries WHERE owner_id=$1 AND activity_id=$2)",
            )
            .bind(owner)
            .bind(text("activityId"))
            .fetch_one(&mut *conn)
            .await
            .map_err(database)?
            .then(|| "unlinks a run the runner confirmed".to_owned()),
            Needs::ReplacesRunType => sqlx::query_scalar::<_, String>(
                "SELECT t.name FROM runs_activities a JOIN run_types t ON t.id=a.run_type_id AND t.owner_id=a.owner_id \
                 WHERE a.owner_id=$1 AND a.id=$2 AND a.run_type_source='user'",
            )
            .bind(owner)
            .bind(text("activityId"))
            .fetch_optional(&mut *conn)
            .await
            .map_err(database)?
            .filter(|name| !is_race(name))
            .map(|name| format!("replaces the Run Type {name:?} the runner set with Race")),
        };
        reasons.extend(reason);
    }
    Ok(reasons)
}

pub(super) const OPERATIONS: [&str; 15] = [
    "add_event",
    "edit_event",
    "delete_event",
    "enter_race",
    "update_entry",
    "delete_entry",
    "link_run",
    "reject_run",
    "update_file",
    "delete_file",
    "update_cabinet",
    "decide_proposal",
    "hide_event",
    "merge_events",
    "restore_event",
];

fn required(fields: &mut Map<String, Value>, key: &str) -> Result<String, String> {
    match fields.remove(key) {
        Some(Value::String(text)) => Ok(text),
        _ => Err(format!("{key} is required.")),
    }
}

fn optional(fields: &mut Map<String, Value>, key: &str) -> Result<Option<String>, String> {
    match fields.remove(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text)),
        _ => Err(format!("{key} must be a string.")),
    }
}

fn flag(fields: &mut Map<String, Value>, key: &str) -> Result<Option<bool>, String> {
    match fields.remove(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(value)) => Ok(Some(value)),
        _ => Err(format!("{key} must be true or false.")),
    }
}

fn nothing_else(fields: &Map<String, Value>) -> Result<(), String> {
    match fields.keys().next() {
        None => Ok(()),
        Some(key) => Err(format!("Unknown field {key:?} for this operation.")),
    }
}

fn body<T: DeserializeOwned>(fields: Map<String, Value>) -> Result<T, String> {
    arguments(&Value::Object(fields))
}

fn changed(change: Change, id: String) -> Value {
    match change {
        Change::Applied(event) => {
            json!({"id": event.id, "result": "applied", "version": event.version})
        }
        Change::Deleted => json!({"id": id, "result": "deleted"}),
        Change::Proposed(proposal) => {
            json!({"id": id, "result": "proposed", "proposalId": proposal["id"]})
        }
    }
}

fn similar_refusal(found: &[events::Event]) -> String {
    let found: Vec<Value> = found
        .iter()
        .take(MAX_SIMILAR)
        .map(|e| {
            json!({
                "eventId": e.id, "name": e.name, "firstDate": e.first_date, "lastDate": e.last_date,
                "province": e.province, "country": e.country, "city": e.city,
                "distanceMeters": e.distances.iter().map(|d| d.meters).collect::<Vec<_>>(),
            })
        })
        .collect();
    format!(
        "SIMILAR_RACE_EVENTS: use one of these if it is the same race, else resend with notDuplicate=true. {}",
        json!(found)
    )
}

/// One `apply_race_changes` operation inside the batch transaction: its name and what it touched.
/// `refs` maps a `ref` of an earlier creating operation to the new id.
async fn race_op(
    conn: &mut PgConnection,
    owner: &str,
    op: &Value,
    refs: &mut HashMap<String, String>,
) -> Result<(&'static str, Value), OpFailure> {
    let mut fields = op
        .as_object()
        .cloned()
        .ok_or("Each operation must be an object.".to_owned())?;
    let name = fields.remove("op");
    let name = OPERATIONS
        .into_iter()
        .find(|known| name.as_ref().and_then(Value::as_str) == Some(*known))
        .ok_or_else(|| format!("op must be one of: {}.", OPERATIONS.join(", ")))?;
    let confirmed = flag(&mut fields, "confirm")? == Some(true);
    for key in ["eventId", "entryId", "into"] {
        if let Some(id) = fields
            .get(key)
            .and_then(Value::as_str)
            .and_then(|key| refs.get(key))
        {
            let id = json!(id);
            fields.insert(key.to_owned(), id);
        }
    }
    if !confirmed {
        let reasons = reasons(conn, owner, name, &fields).await?;
        if !reasons.is_empty() {
            return Err(format!(
                "CONFIRM_REQUIRED: this {}. Ask the runner, and send the operation again with confirm=true only after they agree in this chat.",
                reasons.join("; it ")
            )
            .into());
        }
    }
    let reference = match name {
        "add_event" | "enter_race" => optional(&mut fields, "ref")?,
        _ => None,
    };
    if let Some(key) = &reference
        && refs.contains_key(key)
    {
        return Err(format!("ref {key:?} is already used in this batch.").into());
    }
    let done = match name {
        "add_event" => {
            let not_duplicate = flag(&mut fields, "notDuplicate")? == Some(true);
            let event: EventBody = body(fields)?;
            if !not_duplicate {
                let found = events::similar(conn, owner, &event).await?;
                if !found.is_empty() {
                    return Err(similar_refusal(&found).into());
                }
            }
            let actor = Actor::for_user(conn, owner).await?;
            json!({"id": events::add(conn, &actor, event).await?.id})
        }
        "edit_event" => {
            let event = required(&mut fields, "eventId")?;
            let version = events::take_version(&mut fields)
                .ok_or("version is required: read the event with find_races.".to_owned())?;
            let actor = Actor::for_user(conn, owner).await?;
            let edit = Edit::Fields(fields);
            changed(
                events::change(conn, &actor, &event, Some(version), edit).await?,
                event,
            )
        }
        "delete_event" => {
            let event = required(&mut fields, "eventId")?;
            nothing_else(&fields)?;
            let actor = Actor::for_user(conn, owner).await?;
            changed(
                events::change(conn, &actor, &event, None, Edit::Delete).await?,
                event,
            )
        }
        "enter_race" => {
            let event_id = required(&mut fields, "eventId")?;
            let entry: EntryBody = body(fields)?;
            json!({"id": entries::save(conn, owner, Target::New { event_id }, entry).await?})
        }
        "update_entry" => {
            let target = Target::Existing(required(&mut fields, "entryId")?);
            let entry: EntryBody = body(fields)?;
            json!({"id": entries::save(conn, owner, target, entry).await?})
        }
        "delete_entry" => {
            let entry = required(&mut fields, "entryId")?;
            nothing_else(&fields)?;
            entries::remove(conn, owner, &entry).await?;
            json!({"id": entry})
        }
        "link_run" => {
            let activity = required(&mut fields, "activityId")?;
            let event = required(&mut fields, "eventId")?;
            let distance = optional(&mut fields, "distanceId")?;
            nothing_else(&fields)?;
            let entry = matching::confirm(
                conn,
                owner,
                &activity,
                &event,
                distance.as_deref(),
                confirmed,
                Source::Ai,
            )
            .await?;
            json!({"id": entry})
        }
        "reject_run" => {
            let activity = required(&mut fields, "activityId")?;
            nothing_else(&fields)?;
            matching::reject(conn, owner, &activity).await?;
            json!({"id": activity})
        }
        "update_file" => {
            let file = required(&mut fields, "fileId")?;
            let change: FileChange = body(fields)?;
            files::change_file(conn, owner, &file, change).await?;
            json!({"id": file})
        }
        "delete_file" => {
            let file = required(&mut fields, "fileId")?;
            nothing_else(&fields)?;
            files::delete_file(conn, owner, &file).await?;
            json!({"id": file})
        }
        "update_cabinet" => {
            let cabinet: CabinetBody = body(fields)?;
            json!({"id": cabinets::update(conn, owner, cabinet).await?["id"]})
        }
        "decide_proposal" => {
            let proposal = required(&mut fields, "proposalId")?;
            let approve = match required(&mut fields, "decision")?.as_str() {
                "approve" => true,
                "reject" => false,
                _ => return Err("decision must be approve or reject.".to_owned().into()),
            };
            nothing_else(&fields)?;
            let actor = Actor::for_user(conn, owner).await?;
            moderation::decide(conn, &actor, &proposal, approve).await?;
            json!({"id": proposal})
        }
        "hide_event" => {
            let event = required(&mut fields, "eventId")?;
            let hidden = flag(&mut fields, "hidden")?.unwrap_or(true);
            nothing_else(&fields)?;
            let actor = Actor::for_user(conn, owner).await?;
            moderation::set_hidden(conn, &actor, &event, hidden).await?;
            json!({"id": event})
        }
        "merge_events" => {
            let from = required(&mut fields, "eventId")?;
            let into = required(&mut fields, "into")?;
            nothing_else(&fields)?;
            let actor = Actor::for_user(conn, owner).await?;
            let (event, conflicts) = moderation::merge(conn, &actor, &from, &into).await?;
            json!({"id": event.id, "conflicts": conflicts})
        }
        "restore_event" => {
            let event = required(&mut fields, "eventId")?;
            let history = required(&mut fields, "historyId")?;
            nothing_else(&fields)?;
            let actor = Actor::for_user(conn, owner).await?;
            json!({"id": moderation::restore(conn, &actor, &event, &history).await?.id})
        }
        _ => unreachable!("name is one of OPERATIONS"),
    };
    if let (Some(key), Some(id)) = (reference, done["id"].as_str()) {
        refs.insert(key, id.to_owned());
    }
    Ok((name, done))
}

pub(super) async fn apply_race_changes(
    state: &AppState,
    files: &RaceFiles,
    owner: Uuid,
    args: &Value,
) -> Result<Value, String> {
    let args: BatchArguments = arguments(args)?;
    check_batch_size(&args.operations)?;
    let owner = owner.to_string();
    let mut tx = state.db.begin().await.map_err(failed)?;
    let mut refs = HashMap::new();
    let mut results = Vec::new();
    let mut failures = Vec::new();
    for (index, op) in args.operations.iter().enumerate() {
        match race_op(&mut tx, &owner, op, &mut refs).await {
            Ok((name, mut done)) => {
                done["index"] = index.into();
                done["op"] = name.into();
                results.push(done);
            }
            Err(OpFailure::Rejected(reason)) => {
                failures.push(json!({"index": index, "reason": reason}));
            }
            Err(OpFailure::Database(error)) => return Err(error_text(error)),
        }
    }
    if !failures.is_empty() {
        return Err(format!(
            "INVALID_RACE_BATCH: nothing was saved. {}",
            json!({"errors": failures})
        ));
    }
    tx.commit().await.map_err(failed)?;
    // Deleted files and replaced pictures leave bytes to remove.
    files.kick();
    Ok(json!({"results": results}))
}

//! What Race Editors and the Admin do to the library: decide proposals, hide, merge and restore.
//! Test Account events are not part of it: here they do not exist.

use std::collections::HashMap;

use axum::http::StatusCode;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};

use super::{
    database, entries,
    events::{self, Actor, Change, Edit, Event},
};
use crate::error::ApiError;

/// Events one search of the moderation list answers.
const LIST_LIMIT: i64 = 50;

fn require(actor: &Actor) -> Result<(), ApiError> {
    if actor.moderates() {
        Ok(())
    } else {
        Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "NOT_RACE_EDITOR",
            "Only a Race Editor can do this.",
        ))
    }
}

fn event_not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Race Event was not found.",
    )
}

fn proposal_not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "RACE_PROPOSAL_NOT_FOUND",
        "This proposal no longer exists. Its event may have been deleted.",
    )
}

/// The event, or the one it was merged into, as moderation knows it.
pub async fn moderated(conn: &mut PgConnection, id: &str) -> Result<Event, ApiError> {
    let event = events::load_any(conn, id).await?;
    if event.test_only {
        return Err(event_not_found());
    }
    Ok(event)
}

/// Locks the event and answers it, following a merge.
async fn locked(conn: &mut PgConnection, id: &str) -> Result<Event, ApiError> {
    let id = events::lock(conn, &[id]).await?.remove(0);
    moderated(conn, &id).await
}

/// Who did something, from the columns `email` and `display_name`; null once the account is gone.
fn person(row: &PgRow) -> Value {
    match row.get::<Option<String>, _>("email") {
        Some(email) => json!({
            "email": email,
            "displayName": row.get::<Option<String>, _>("display_name"),
        }),
        None => Value::Null,
    }
}

fn object(text: &str) -> Result<Map<String, Value>, ApiError> {
    serde_json::from_str(text).map_err(|_| ApiError::database_error())
}

/// Pending proposals, oldest first, each with the old and new value of what it changes.
pub async fn proposals(conn: &mut PgConnection, actor: &Actor) -> Result<Vec<Value>, ApiError> {
    require(actor)?;
    let rows = sqlx::query(
        r#"SELECT p.id, p.event_id, p.kind, p.changes::text AS changes, u.email, u.display_name,
            to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
         FROM race_event_proposals p
         JOIN race_events e ON e.id = p.event_id
         LEFT JOIN users u ON u.id = p.proposer_id
         WHERE p.status = 'pending' AND NOT e.test_only
         ORDER BY p.created_at, p.id"#,
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let mut proposals = Vec::with_capacity(rows.len());
    for row in &rows {
        let event = events::load_any(conn, &row.get::<String, _>("event_id")).await?;
        let mut current = events::fields(&event);
        let changes: Map<String, Value> = object(&row.get::<String, _>("changes"))?
            .into_iter()
            .map(|(field, to)| {
                let from = current.remove(&field).unwrap_or(Value::Null);
                (field, json!({"from": from, "to": to}))
            })
            .collect();
        proposals.push(json!({
            "id": row.get::<String, _>("id"),
            "kind": row.get::<String, _>("kind"),
            "createdAt": row.get::<String, _>("created_at"),
            "proposer": person(row),
            "event": events::event_json(&event),
            "changes": changes,
        }));
    }
    Ok(proposals)
}

/// Approves (applies the changed fields to the event as it is now) or rejects a pending proposal.
pub async fn decide(
    conn: &mut PgConnection,
    actor: &Actor,
    proposal_id: &str,
    approve: bool,
) -> Result<(), ApiError> {
    require(actor)?;
    let event_id: String =
        sqlx::query_scalar("SELECT event_id FROM race_event_proposals WHERE id = $1")
            .bind(proposal_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(database)?
            .ok_or_else(proposal_not_found)?;
    // A deletion may win the race for the lock; it takes the proposal with it.
    let event_id = events::lock(conn, &[&event_id])
        .await
        .map_err(|error| {
            if error.code() == "NOT_FOUND" {
                proposal_not_found()
            } else {
                error
            }
        })?
        .remove(0);
    let row = sqlx::query(
        "SELECT p.kind, p.changes::text AS changes, p.status FROM race_event_proposals p
         JOIN race_events e ON e.id = p.event_id
         WHERE p.id = $1 AND NOT e.test_only FOR UPDATE OF p",
    )
    .bind(proposal_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?
    .ok_or_else(proposal_not_found)?;
    if row.get::<String, _>("status") != "pending" {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RACE_PROPOSAL_DECIDED",
            "This proposal was already decided, replaced, or its event was merged.",
        ));
    }
    if approve {
        let edit = if row.get::<String, _>("kind") == "delete" {
            Edit::Delete
        } else {
            Edit::Fields(object(&row.get::<String, _>("changes"))?)
        };
        // A deleted event takes its proposals with it: there is nothing left to mark.
        if let Change::Deleted = events::apply(conn, actor, &event_id, edit, "edited").await? {
            return Ok(());
        }
    }
    sqlx::query("UPDATE race_event_proposals SET status = $2, decided_at = now() WHERE id = $1")
        .bind(proposal_id)
        .bind(if approve { "approved" } else { "rejected" })
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    Ok(())
}

/// Takes an event out of everyone's calendar and search, or puts it back.
pub async fn set_hidden(
    conn: &mut PgConnection,
    actor: &Actor,
    event_id: &str,
    hidden: bool,
) -> Result<(), ApiError> {
    require(actor)?;
    let event = locked(conn, event_id).await?;
    if event.hidden == hidden {
        return Ok(());
    }
    sqlx::query(
        "UPDATE race_events SET hidden_at = CASE WHEN $2 THEN now() END, version = version + 1
         WHERE id = $1",
    )
    .bind(&event.id)
    .bind(hidden)
    .execute(&mut *conn)
    .await
    .map_err(database)?;
    events::record(
        conn,
        actor,
        &event.id,
        if hidden { "hidden" } else { "restored" },
    )
    .await
}

/// Moves everything on `from` to `into` and leaves `from` pointing there. Answers the surviving
/// event and the number of results that differed between two entries of the same runner.
pub async fn merge(
    conn: &mut PgConnection,
    actor: &Actor,
    from: &str,
    into: &str,
) -> Result<(Event, usize), ApiError> {
    require(actor)?;
    let ids = events::lock(conn, &[from, into]).await?;
    if ids[0] == ids[1] {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RACE_MERGE_SAME",
            "An event cannot be merged into itself.",
        ));
    }
    let from = moderated(conn, &ids[0]).await?;
    let into = moderated(conn, &ids[1]).await?;

    // Distances within 1% are the same one; the others move over with the entries on them.
    let mut distance_map = HashMap::new();
    for distance in &from.distances {
        let same = into
            .distances
            .iter()
            .map(|other| (other, (other.meters - distance.meters).abs()))
            .filter(|(other, gap)| gap * 100 <= other.meters)
            .min_by_key(|(_, gap)| *gap);
        match same {
            Some((other, _)) => {
                distance_map.insert(distance.id.clone(), other.id.clone());
            }
            None => {
                sqlx::query(
                    "UPDATE race_distances SET event_id = $2, position =
                        (SELECT COALESCE(max(position), -1) + 1 FROM race_distances WHERE event_id = $2)
                     WHERE id = $1",
                )
                .bind(&distance.id)
                .bind(&into.id)
                .execute(&mut *conn)
                .await
                .map_err(database)?;
            }
        }
    }
    if into.distances.len() + from.distances.len() - distance_map.len() > events::MAX_DISTANCES {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RACE_MERGE_DISTANCES",
            "The merged event would have more than 10 distances. Correct the distances first.",
        ));
    }
    let conflicts = entries::combine(conn, &from.id, &into.id, &distance_map).await?;

    for sql in [
        "INSERT INTO race_rejections (activity_id, owner_id, event_id)
         SELECT activity_id, owner_id, $2 FROM race_rejections WHERE event_id = $1
         ON CONFLICT DO NOTHING",
        "DELETE FROM race_rejections WHERE event_id = $1 AND $2::text IS NOT NULL",
        "UPDATE race_event_proposals SET status = 'rejected', decided_at = now()
         WHERE event_id = $1 AND status = 'pending' AND $2::text IS NOT NULL",
        "DELETE FROM race_upload_links WHERE event_id = $1 AND $2::text IS NOT NULL",
        "UPDATE race_events SET merged_into = $2 WHERE merged_into = $1",
        "UPDATE race_events SET merged_into = $2, version = version + 1 WHERE id = $1",
        "UPDATE race_events SET version = version + 1 WHERE id = $2 AND $1::text IS NOT NULL",
    ] {
        sqlx::query(sql)
            .bind(&from.id)
            .bind(&into.id)
            .execute(&mut *conn)
            .await
            .map_err(database)?;
    }
    events::record(conn, actor, &into.id, "merged").await?;
    Ok((events::load_any(conn, &into.id).await?, conflicts))
}

/// The event as moderators see it: who added it and every change, newest first.
pub async fn review(
    conn: &mut PgConnection,
    actor: &Actor,
    event_id: &str,
) -> Result<Value, ApiError> {
    require(actor)?;
    let event = moderated(conn, event_id).await?;
    let adder = sqlx::query(
        "SELECT u.email, u.display_name FROM race_events e
         LEFT JOIN users u ON u.id = e.added_by WHERE e.id = $1",
    )
    .bind(&event.id)
    .fetch_one(&mut *conn)
    .await
    .map_err(database)?;
    let history = sqlx::query(
        r#"SELECT h.id, h.action, h.by_admin, h.snapshot::text AS snapshot, u.email, u.display_name,
            to_char(h.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
         FROM race_event_history h LEFT JOIN users u ON u.id = h.actor_id
         WHERE h.event_id = $1 ORDER BY h.created_at DESC, h.id DESC"#,
    )
    .bind(&event.id)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let history = history
        .iter()
        .map(|row| -> Result<Value, ApiError> {
            Ok(json!({
                "id": row.get::<String, _>("id"),
                "action": row.get::<String, _>("action"),
                "at": row.get::<String, _>("at"),
                "actor": person(row),
                "byAdmin": row.get::<bool, _>("by_admin"),
                "snapshot": object(&row.get::<String, _>("snapshot"))?,
            }))
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok(json!({
        "event": events::event_json(&event),
        "hidden": event.hidden,
        "adder": person(&adder),
        "history": history,
    }))
}

/// Events by any part of the name, hidden ones included, each with `hidden`.
pub async fn list(
    conn: &mut PgConnection,
    actor: &Actor,
    q: &str,
    hidden_only: bool,
) -> Result<Vec<Value>, ApiError> {
    require(actor)?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM race_events
         WHERE merged_into IS NULL AND NOT test_only AND (NOT $2 OR hidden_at IS NOT NULL)
            AND strpos(lower(name), lower($1)) > 0
         ORDER BY last_date DESC, name, id LIMIT $3",
    )
    .bind(q.trim())
    .bind(hidden_only)
    .bind(LIST_LIMIT)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let mut found = Vec::with_capacity(ids.len());
    for id in &ids {
        let event = events::load_any(conn, id).await?;
        let mut json = events::event_json(&event);
        json["hidden"] = event.hidden.into();
        found.push(json);
    }
    Ok(found)
}

/// Brings back the event as one of its history rows had it, which is itself a new row.
pub async fn restore(
    conn: &mut PgConnection,
    actor: &Actor,
    event_id: &str,
    history_id: &str,
) -> Result<Event, ApiError> {
    require(actor)?;
    let event = locked(conn, event_id).await?;
    let snapshot: String = sqlx::query_scalar(
        "SELECT snapshot::text FROM race_event_history WHERE id = $1 AND event_id = $2",
    )
    .bind(history_id)
    .bind(&event.id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?
    .ok_or_else(|| {
        ApiError::new(
            StatusCode::NOT_FOUND,
            "RACE_HISTORY_NOT_FOUND",
            "This version is not part of the event's history.",
        )
    })?;
    let edit = Edit::Fields(object(&snapshot)?);
    match events::apply(conn, actor, &event.id, edit, "reverted").await? {
        Change::Applied(event) => Ok(event),
        // Fields are applied or refused, never deleted or proposed.
        Change::Deleted | Change::Proposed(_) => Err(ApiError::database_error()),
    }
}

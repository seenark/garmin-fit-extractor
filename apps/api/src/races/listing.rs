use super::{
    database,
    events::{Event, date, events, hydrate, invalid_request, is_test, load_many},
    places, today,
};
use crate::error::ApiError;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, Row};
use std::collections::HashSet;
use uuid::Uuid;

const PAGE: usize = 20;

/// Race Distance Groups with the most meters each holds.
const GROUPS: [(&str, i32); 5] = [
    ("5k", 7_000),
    ("10k", 15_000),
    ("half", 25_000),
    ("marathon", 43_000),
    ("ultra", i32::MAX),
];

#[derive(Serialize, Deserialize)]
struct Cursor {
    /// The first page's date, so that midnight moves nothing.
    today: String,
    past: bool,
    /// The list is `when=past`.
    #[serde(default)]
    only_past: bool,
    days: i32,
    name: String,
    id: Uuid,
}

impl Cursor {
    fn decode(text: &str) -> Option<Cursor> {
        let bytes = URL_SAFE_NO_PAD.decode(text).ok()?;
        let cursor: Cursor = serde_json::from_slice(&bytes).ok()?;
        // PostgreSQL takes no NUL in text.
        (date(&cursor.today).is_some() && !cursor.name.contains('\0')).then_some(cursor)
    }

    fn encode(&self) -> String {
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(self).expect("a cursor is plain JSON"))
    }
}

pub struct ListQuery {
    q: String,
    provinces: Vec<String>,
    above: Vec<i32>,
    upto: Vec<i32>,
    after: Option<Cursor>,
    only_past: bool,
}

fn items(list: &str) -> impl Iterator<Item = &str> {
    list.split(',').filter(|item| !item.is_empty())
}

impl ListQuery {
    pub fn parse(
        q: &str,
        provinces: &str,
        groups: &str,
        cursor: Option<&str>,
        when: Option<&str>,
    ) -> Result<ListQuery, ApiError> {
        let only_past = match when {
            None | Some("upcoming") => false,
            Some("past") => true,
            Some(_) => return Err(invalid_request()),
        };
        let provinces = items(provinces)
            .map(|code| {
                (code == "abroad" || places::is_province(code))
                    .then(|| code.to_owned())
                    .ok_or_else(invalid_request)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let mut above = Vec::new();
        let mut upto = Vec::new();
        for group in items(groups) {
            let at = GROUPS
                .iter()
                .position(|(name, _)| *name == group)
                .ok_or_else(invalid_request)?;
            above.push(if at == 0 { 0 } else { GROUPS[at - 1].1 });
            upto.push(GROUPS[at].1);
        }
        let after = cursor
            .map(|text| Cursor::decode(text).ok_or_else(invalid_request))
            .transpose()?;
        if after.as_ref().is_some_and(|c| c.only_past != only_past) {
            return Err(invalid_request());
        }
        Ok(ListQuery {
            q: q.trim().to_owned(),
            provinces,
            above,
            upto,
            after,
            only_past,
        })
    }

    pub fn first_page(&self) -> bool {
        self.after.is_none()
    }
}

pub struct Listed {
    pub event: Event,
    pub mine: bool,
    pub past: bool,
}

pub struct Page {
    pub events: Vec<Listed>,
    pub next_cursor: Option<String>,
    pub today: String,
}

pub async fn page(
    conn: &mut PgConnection,
    viewer: &str,
    query: ListQuery,
) -> Result<Page, ApiError> {
    let after = query.after.as_ref();
    let day = after.map_or_else(|| today().to_string(), |c| c.today.clone());
    let rows = sqlx::query(events!(
        "CROSS JOIN LATERAL (SELECT e.last_date < $1::date AS past, \
            CASE WHEN e.last_date < $1::date THEN $1::date - e.last_date ELSE e.first_date - $1::date END AS days) s \
         WHERE e.merged_into IS NULL AND e.hidden_at IS NULL AND (NOT e.test_only OR $2) \
         AND strpos(lower(e.name), lower($3)) > 0 AND CASE WHEN $12 THEN s.past ELSE NOT s.past OR $3 <> '' END \
         AND (cardinality($4::text[]) = 0 OR e.province = ANY($4) OR (e.country IS NOT NULL AND 'abroad' = ANY($4))) \
         AND (cardinality($5::int[]) = 0 OR EXISTS(SELECT 1 FROM race_distances d, unnest($5::int[], $6::int[]) AS g(above, upto) \
             WHERE d.event_id=e.id AND d.meters > g.above AND d.meters <= g.upto)) \
         AND ($7::bool IS NULL OR (s.past, s.days, e.name, e.id) > ($7, $8::int, $9, $10)) \
         ORDER BY s.past, s.days, e.name, e.id LIMIT $11"
    ))
    .bind(&day)
    .bind(is_test(viewer))
    .bind(&query.q)
    .bind(query.provinces.as_slice())
    .bind(query.above.as_slice())
    .bind(query.upto.as_slice())
    .bind(after.map(|c| c.past))
    .bind(after.map(|c| c.days))
    .bind(after.map(|c| c.name.as_str()))
    .bind(after.map(|c| c.id.to_string()))
    .bind(PAGE as i64 + 1)
    .bind(query.only_past)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let more = rows.len() > PAGE;
    let events = hydrate(conn, rows.into_iter().take(PAGE).collect()).await?;
    let ids: Vec<&str> = events.iter().map(|e| e.id.as_str()).collect();
    let mine: HashSet<String> =
        sqlx::query("SELECT event_id FROM race_entries WHERE owner_id=$1 AND event_id = ANY($2)")
            .bind(viewer)
            .bind(ids)
            .fetch_all(conn)
            .await
            .map_err(database)?
            .iter()
            .map(|row| row.get("event_id"))
            .collect();
    let next_cursor = events.last().filter(|_| more).map(|last| {
        let start = date(&day).expect("today or a checked cursor");
        let stored = |text: &str| date(text).expect("a stored date");
        let past = last.last_date < day;
        let days = if past {
            start - stored(&last.last_date)
        } else {
            stored(&last.first_date) - start
        };
        Cursor {
            today: day.clone(),
            past,
            only_past: query.only_past,
            days: days.num_days() as i32,
            name: last.name.clone(),
            id: last.id.parse().expect("a stored id"),
        }
        .encode()
    });
    let events = events
        .into_iter()
        .map(|event| Listed {
            mine: mine.contains(&event.id),
            past: event.last_date < day,
            event,
        })
        .collect();
    Ok(Page {
        events,
        next_cursor,
        today: day,
    })
}

pub struct Entered {
    pub event: Event,
    pub entry_id: String,
    pub race_date: String,
}

pub async fn entered(conn: &mut PgConnection, viewer: &str) -> Result<Option<Entered>, ApiError> {
    let Some(row) = sqlx::query(
        "SELECT r.id, r.event_id, COALESCE(d.start_date, e.last_date)::text AS race_date \
         FROM race_entries r JOIN race_events e ON e.id=r.event_id LEFT JOIN race_distances d ON d.id=r.distance_id \
         WHERE r.owner_id=$1 AND r.status='planned' AND e.merged_into IS NULL AND COALESCE(d.start_date, e.last_date) >= $2::date \
         ORDER BY COALESCE(d.start_date, e.last_date), e.name, e.id LIMIT 1",
    )
    .bind(viewer)
    .bind(today().to_string())
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?
    else {
        return Ok(None);
    };
    let event_id: String = row.get("event_id");
    let event = load_many(conn, std::slice::from_ref(&event_id))
        .await?
        .remove(&event_id)
        .expect("the entry holds its event");
    Ok(Some(Entered {
        event,
        entry_id: row.get("id"),
        race_date: row.get("race_date"),
    }))
}

pub async fn soonest(
    conn: &mut PgConnection,
    viewer: &str,
    provinces: Option<&[&str]>,
) -> Result<Option<Event>, ApiError> {
    let rows = sqlx::query(events!(
        "WHERE e.merged_into IS NULL AND e.hidden_at IS NULL AND (NOT e.test_only OR $1) AND e.last_date >= $2::date \
         AND ($3::text[] IS NULL OR e.province = ANY($3)) \
         AND NOT EXISTS(SELECT 1 FROM race_entries r WHERE r.event_id=e.id AND r.owner_id=$4) \
         ORDER BY e.first_date, e.name, e.id LIMIT 1"
    ))
    .bind(is_test(viewer))
    .bind(today().to_string())
    .bind(provinces)
    .bind(viewer)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    Ok(hydrate(conn, rows).await?.pop())
}

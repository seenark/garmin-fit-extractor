//! The one place that decides what another runner sees.
use super::{database, today};
use crate::{
    auth::{PRIVACY_VERSION, TEST_ACCOUNT_ID},
    error::ApiError,
};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};
use std::collections::{BTreeSet, HashMap};

/// Whether others may see a cabinet. Needs aliases `u` (users) and `c` (race_cabinets);
/// binds $1 viewer, $2 PRIVACY_VERSION, $3 TEST_ACCOUNT_ID.
macro_rules! cabinet_visible {
    () => {
        "u.status='Approved' AND u.privacy_version=$2 AND c.name IS NOT NULL AND c.is_public AND (u.id<>$3 OR $1=$3)"
    };
}
/// Whether others may see an entry: the whole rule. Needs `seen_from!` and, after the cabinet's binds, $4 today.
macro_rules! visible {
    () => {
        concat!(
            $crate::races::visibility::cabinet_visible!(),
            " AND e.is_public AND (COALESCE(d.start_date,ev.last_date)<$4::date OR e.show_before_race) \
             AND (ev.hidden_at IS NULL OR EXISTS(SELECT 1 FROM race_entries mine WHERE mine.event_id=ev.id AND mine.owner_id=$1)) \
             AND (NOT ev.test_only OR $1=$3)"
        )
    };
}
macro_rules! seen_from {
    () => {
        "race_entries e JOIN users u ON u.id=e.owner_id JOIN race_cabinets c ON c.owner_id=e.owner_id \
         JOIN race_events ev ON ev.id=e.event_id LEFT JOIN race_distances d ON d.id=e.distance_id"
    };
}
/// A file others may be given: public, and a PDF or with a metadata-free copy. Needs alias `f`.
macro_rules! public_file {
    () => {
        "f.is_public AND (f.content_type='application/pdf' OR f.copy_size_bytes>0)"
    };
}
pub(crate) use {cabinet_visible, seen_from, visible};

pub fn image_url(id: &str) -> String {
    format!("/api/v2/race-images/{id}")
}

pub struct SeenFile {
    pub id: String,
    pub category: String,
    pub content_type: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}
impl SeenFile {
    fn from_row(row: &PgRow) -> Self {
        Self {
            id: row.get("id"),
            category: row.get("category"),
            content_type: row.get("content_type"),
            width: row.get("width"),
            height: row.get("height"),
        }
    }
    pub fn url(&self) -> String {
        format!("/api/v2/race-files/{}", self.id)
    }
}

/// An entry as others may see it.
pub struct Seen {
    pub id: String,
    pub cabinet_id: String,
    pub cabinet_name: String,
    pub picture_id: Option<String>,
    pub event_id: String,
    pub distance_id: Option<String>,
    /// Official meters of the distance.
    pub meters: Option<i32>,
    pub race_date: String,
    pub status: String,
    /// Only when its owner shows it.
    pub bib: Option<String>,
    pub time_seconds: Option<i32>,
    pub official: bool,
    pub rank_overall: Option<i32>,
    pub rank_gender: Option<i32>,
    pub rank_age_group: Option<i32>,
    cover_file_id: Option<String>,
    pub files: Vec<SeenFile>,
}
impl Seen {
    /// The cover, only when that file is one others may see.
    pub fn cover_url(&self) -> Option<String> {
        let cover = self.cover_file_id.as_deref()?;
        self.files
            .iter()
            .find(|f| f.id == cover && f.content_type != "application/pdf")
            .map(SeenFile::url)
    }
}

pub enum Of<'a> {
    Cabinets(&'a [String]),
    Event(&'a str),
}

/// The visible entries, latest race first.
pub async fn entries(
    conn: &mut PgConnection,
    viewer: &str,
    of: Of<'_>,
) -> Result<Vec<Seen>, ApiError> {
    let (cabinets, event) = match of {
        Of::Cabinets(ids) => (Some(ids), None),
        Of::Event(id) => (None, Some(id)),
    };
    let rows = sqlx::query(concat!(
        "SELECT e.id, c.id AS cabinet_id, c.name AS cabinet_name, c.picture_id, e.event_id, e.distance_id, d.meters, \
         COALESCE(d.start_date,ev.last_date)::text AS race_date, e.status, CASE WHEN e.show_bib THEN e.bib END AS bib, \
         COALESCE(e.official_time_seconds, round((a.summary->>'timerTimeSeconds')::float8)::int) AS time_seconds, \
         e.official_time_seconds IS NOT NULL AS official, e.rank_overall, e.rank_gender, e.rank_age_group, e.cover_file_id FROM ",
        seen_from!(),
        " LEFT JOIN runs_activities a ON a.id=e.activity_id WHERE ",
        visible!(),
        " AND ($5::text[] IS NULL OR c.id=ANY($5)) AND ($6::text IS NULL OR e.event_id=$6) ORDER BY race_date DESC, e.id DESC"
    ))
    .bind(viewer)
    .bind(PRIVACY_VERSION)
    .bind(TEST_ACCOUNT_ID.to_string())
    .bind(today().to_string())
    .bind(cabinets)
    .bind(event)
    .fetch_all(&mut *conn)
    .await
    .map_err(database)?;
    let ids: Vec<String> = rows.iter().map(|row| row.get("id")).collect();
    let mut files: HashMap<String, Vec<SeenFile>> = HashMap::new();
    for row in sqlx::query(concat!(
        "SELECT f.id, f.entry_id, f.category, f.content_type, f.width, f.height FROM race_files f WHERE f.entry_id=ANY($1) AND ",
        public_file!(),
        " ORDER BY f.created_at, f.id"
    ))
    .bind(&ids[..])
    .fetch_all(conn)
    .await
    .map_err(database)?
    {
        files
            .entry(row.get("entry_id"))
            .or_default()
            .push(SeenFile::from_row(&row));
    }
    Ok(rows
        .iter()
        .map(|row| {
            let id: String = row.get("id");
            Seen {
                files: files.remove(&id).unwrap_or_default(),
                id,
                cabinet_id: row.get("cabinet_id"),
                cabinet_name: row.get("cabinet_name"),
                picture_id: row.get("picture_id"),
                event_id: row.get("event_id"),
                distance_id: row.get("distance_id"),
                meters: row.get("meters"),
                race_date: row.get("race_date"),
                status: row.get("status"),
                bib: row.get("bib"),
                time_seconds: row.get("time_seconds"),
                official: row.get("official"),
                rank_overall: row.get("rank_overall"),
                rank_gender: row.get("rank_gender"),
                rank_age_group: row.get("rank_age_group"),
                cover_file_id: row.get("cover_file_id"),
            }
        })
        .collect())
}

/// The `runners` of an event page: who has a visible entry, by name.
pub async fn runners(
    conn: &mut PgConnection,
    viewer: &str,
    event_id: &str,
) -> Result<Vec<Value>, ApiError> {
    let mut seen = entries(conn, viewer, Of::Event(event_id)).await?;
    seen.sort_by(|a, b| (&a.cabinet_name, &a.cabinet_id).cmp(&(&b.cabinet_name, &b.cabinet_id)));
    Ok(seen
        .iter()
        .map(|s| {
            json!({
                "cabinetId": s.cabinet_id,
                "name": s.cabinet_name,
                "pictureUrl": s.picture_id.as_deref().map(image_url),
                "distanceMeters": s.meters,
                "timeSeconds": s.time_seconds,
                "status": s.status,
            })
        })
        .collect())
}

/// The file, when `viewer` may be given it (as someone other than its owner).
pub async fn file(
    conn: &mut PgConnection,
    viewer: &str,
    file_id: &str,
) -> Result<Option<SeenFile>, ApiError> {
    let row = sqlx::query(concat!(
        "SELECT f.id, f.category, f.content_type, f.width, f.height FROM ",
        seen_from!(),
        " JOIN race_files f ON f.entry_id=e.id WHERE ",
        visible!(),
        " AND f.id=$5 AND ",
        public_file!()
    ))
    .bind(viewer)
    .bind(PRIVACY_VERSION)
    .bind(TEST_ACCOUNT_ID.to_string())
    .bind(today().to_string())
    .bind(file_id)
    .fetch_optional(conn)
    .await
    .map_err(database)?;
    Ok(row.as_ref().map(SeenFile::from_row))
}

/// Whether `image_id` is the picture of a cabinet `viewer` may see.
pub async fn picture_visible(
    conn: &mut PgConnection,
    viewer: &str,
    image_id: &str,
) -> Result<bool, ApiError> {
    sqlx::query_scalar(concat!(
        "SELECT EXISTS(SELECT 1 FROM race_cabinets c JOIN users u ON u.id=c.owner_id WHERE ",
        cabinet_visible!(),
        " AND c.picture_id=$4)"
    ))
    .bind(viewer)
    .bind(PRIVACY_VERSION)
    .bind(TEST_ACCOUNT_ID.to_string())
    .bind(image_id)
    .fetch_one(conn)
    .await
    .map_err(database)
}

/// What an entry shows others, apart from who the others are and whether race day has come.
#[derive(Default)]
pub struct Snapshot(BTreeSet<String>);

pub async fn snapshot(conn: &mut PgConnection, entry_id: &str) -> Result<Snapshot, ApiError> {
    // One row per thing shown; NULL (nothing to show) is dropped, so a removal never counts as a change.
    let shown: Vec<String> = sqlx::query_scalar(concat!(
        "SELECT v.item FROM race_entries e LEFT JOIN runs_activities a ON a.id=e.activity_id \
         CROSS JOIN LATERAL (VALUES ('entry'), ('distance='||e.distance_id), ('status='||e.status), \
         ('time='||COALESCE(e.official_time_seconds, round((a.summary->>'timerTimeSeconds')::float8)::int)), \
         ('overall='||e.rank_overall), ('gender='||e.rank_gender), ('age='||e.rank_age_group), \
         (CASE WHEN e.show_bib THEN 'bib='||e.bib END), (CASE WHEN e.show_before_race THEN 'early' END), \
         ((SELECT 'cover='||f.id FROM race_files f WHERE f.id=e.cover_file_id AND ",
        public_file!(),
        "))) v(item) WHERE e.id=$1 AND e.is_public AND v.item IS NOT NULL \
         UNION ALL SELECT 'file='||f.id||':'||f.category FROM race_files f JOIN race_entries e ON e.id=f.entry_id \
         WHERE e.id=$1 AND e.is_public AND ",
        public_file!()
    ))
    .bind(entry_id)
    .fetch_all(conn)
    .await
    .map_err(database)?;
    Ok(Snapshot(shown.into_iter().collect()))
}

/// Call around every write of an entry or its files: moves it up only when others see something new.
pub async fn record_change(
    conn: &mut PgConnection,
    entry_id: &str,
    before: Snapshot,
    after: Snapshot,
) -> Result<(), ApiError> {
    if after.0.is_subset(&before.0) {
        return Ok(());
    }
    sqlx::query("UPDATE race_entries SET public_changed_at=now() WHERE id=$1")
        .bind(entry_id)
        .execute(conn)
        .await
        .map_err(database)?;
    Ok(())
}

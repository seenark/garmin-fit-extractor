//! Race Entry files, race images, their limits and the single-use upload links.

use super::{
    cabinets, database,
    events::{self, Actor, Change, Edit},
    images::{self, Kind},
    store::{self, Store},
    visibility::{self, image_url},
};
use crate::{
    auth::{PRIVACY_VERSION, hash_token},
    error::ApiError,
};
use axum::{
    body::{Body, Bytes},
    extract::{FromRequest, Multipart, Request, multipart::Field, multipart::MultipartError},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use object_store::ObjectStore;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool, Row, postgres::PgRow};
use std::{collections::HashMap, sync::Arc, time::Duration};
use uuid::Uuid;

const FILE_BYTES: usize = 20 * 1024 * 1024;
/// Request limit of a route that takes one image.
pub const IMAGE_BODY_LIMIT: usize = FILE_BYTES + 1024 * 1024;
/// Request limit of a route that takes a file and, for a HEIC, its JPEG copy.
pub const UPLOAD_BODY_LIMIT: usize = 2 * FILE_BYTES + 2 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct Limits {
    pub entry_files: i64,
    /// Originals of one account.
    pub account_bytes: i64,
    /// Everything stored, for the whole app.
    pub total_bytes: i64,
    /// Uploaded images of one runner that nothing uses yet.
    pub unreferenced_images: i64,
    /// All images one runner uploaded, used or not.
    pub image_bytes: i64,
    /// Uploads of one account that are read at the same time.
    pub uploads_per_account: usize,
    /// How long an upload waits for its turn.
    pub upload_wait: Duration,
    /// The longest pause between two pieces of a body.
    pub upload_idle: Duration,
    /// The longest a whole body may take.
    pub upload_total: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            entry_files: 50,
            account_bytes: 2 << 30,
            total_bytes: 20 << 30,
            unreferenced_images: 20,
            image_bytes: 200 << 20,
            uploads_per_account: 2,
            upload_wait: Duration::from_secs(30),
            upload_idle: Duration::from_secs(30),
            upload_total: Duration::from_secs(10 * 60),
        }
    }
}

/// The file store of this server; `None` when it has none, and every file request answers 503.
#[derive(Clone, Default)]
pub struct RaceFiles(pub Option<Store>);

impl RaceFiles {
    pub fn new(objects: Arc<dyn ObjectStore>, limits: Limits) -> Self {
        Self(Some(Store::new(objects, limits)))
    }

    /// Call after committing a delete of entries or files, so their bytes go now.
    pub fn kick(&self) {
        if let Some(store) = &self.0 {
            store.kick();
        }
    }

    /// `{"bytes","limitBytes"}` of the owner's originals.
    pub async fn usage(&self, conn: &mut PgConnection, owner: &str) -> Result<Value, ApiError> {
        let bytes: i64 = sqlx::query_scalar(
            "SELECT COALESCE(sum(size_bytes), 0)::BIGINT FROM race_files WHERE owner_id = $1",
        )
        .bind(owner)
        .fetch_one(conn)
        .await
        .map_err(database)?;
        let limit = self.0.as_ref().map_or_else(
            || Limits::default().account_bytes,
            |s| s.limits.account_bytes,
        );
        Ok(json!({ "bytes": bytes, "limitBytes": limit }))
    }

    pub(crate) fn store(&self) -> Result<&Store, ApiError> {
        self.0.as_ref().ok_or_else(|| {
            ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "RACE_FILES_NOT_CONFIGURED",
                "This server does not store files.",
            )
        })
    }
}

pub(crate) fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_RACE_FILE", message)
}
fn too_large() -> ApiError {
    ApiError::new(
        StatusCode::PAYLOAD_TOO_LARGE,
        "RACE_FILE_TOO_LARGE",
        "A file can be at most 20 MB.",
    )
}
fn wrong_type() -> ApiError {
    ApiError::new(
        StatusCode::UNSUPPORTED_MEDIA_TYPE,
        "RACE_FILE_TYPE",
        "Only JPEG, PNG, WebP, HEIC and PDF files are accepted, and images only as cover or picture.",
    )
}
fn full(code: &'static str, message: &'static str) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, code, message)
}
fn category(value: &str) -> Result<&str, ApiError> {
    match value {
        "photo" | "certificate" | "document" => Ok(value),
        _ => Err(invalid("category must be photo, certificate or document.")),
    }
}

// ---- limits ----

/// Every insert of bytes takes this until it commits, so parallel uploads cannot pass a limit together.
async fn lock_space(conn: &mut PgConnection) -> Result<(), ApiError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('race_files'))")
        .execute(conn)
        .await
        .map_err(database)?;
    Ok(())
}

const TOTAL_BYTES: &str = "((SELECT COALESCE(sum(size_bytes + copy_size_bytes), 0) FROM race_files) \
    + (SELECT COALESCE(sum(size_bytes), 0) FROM race_images))::BIGINT";

fn check_total(limits: &Limits, stored: i64, added: i64) -> Result<(), ApiError> {
    if stored + added > limits.total_bytes {
        return Err(full(
            "RACE_STORAGE_FULL",
            "The server has no more room for files.",
        ));
    }
    Ok(())
}

async fn check_entry_room(
    conn: &mut PgConnection,
    limits: &Limits,
    owner: &str,
    entry_id: &str,
    original: i64,
    added: i64,
) -> Result<(), ApiError> {
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT (SELECT count(*) FROM race_files WHERE entry_id = $1) AS files, \
         (SELECT COALESCE(sum(size_bytes), 0)::BIGINT FROM race_files WHERE owner_id = $2) AS account, \
         {TOTAL_BYTES} AS total"
    )))
    .bind(entry_id)
    .bind(owner)
    .fetch_one(conn)
    .await
    .map_err(database)?;
    if row.get::<i64, _>("files") >= limits.entry_files {
        return Err(full("RACE_ENTRY_FULL", "This entry has 50 files already."));
    }
    if row.get::<i64, _>("account") + original > limits.account_bytes {
        return Err(full("RACE_SPACE_FULL", "Your 2 GB of file space is full."));
    }
    check_total(limits, row.get("total"), added)
}

async fn check_image_room(
    conn: &mut PgConnection,
    limits: &Limits,
    uploader: Option<&str>,
    added: i64,
) -> Result<(), ApiError> {
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT (SELECT count(*) FROM race_images i WHERE i.uploader_id = $1 AND {}) AS unused, \
         (SELECT COALESCE(sum(size_bytes), 0)::BIGINT FROM race_images WHERE uploader_id = $1) AS own, \
         {TOTAL_BYTES} AS total",
        store::UNREFERENCED
    )))
    .bind(uploader)
    .fetch_one(conn)
    .await
    .map_err(database)?;
    // The Admin has no account to count against.
    if uploader.is_some() {
        if row.get::<i64, _>("unused") >= limits.unreferenced_images {
            return Err(full(
                "RACE_IMAGE_LIMIT",
                "Too many uploaded images are not used yet. Try again tomorrow.",
            ));
        }
        if row.get::<i64, _>("own") + added > limits.image_bytes {
            return Err(full(
                "RACE_IMAGE_LIMIT",
                "Your covers and pictures can total 200 MB at most.",
            ));
        }
    }
    check_total(limits, row.get("total"), added)
}

// ---- reading and preparing an upload ----

struct Incoming {
    name: Option<String>,
    category: Option<String>,
    file: Bytes,
    copy: Option<Bytes>,
}

fn multipart_error(error: MultipartError) -> ApiError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        too_large()
    } else {
        ApiError::invalid_multipart()
    }
}

async fn within<T>(limit: Duration, step: impl Future<Output = T>) -> Result<T, ApiError> {
    tokio::time::timeout(limit, step).await.map_err(|_| {
        ApiError::new(
            StatusCode::REQUEST_TIMEOUT,
            "RACE_UPLOAD_TIMEOUT",
            "The upload stopped or took too long. Send it again.",
        )
    })
}

/// `None` when the part is over 20 MB. It is still read to its end so the client gets the answer.
async fn read_part(idle: Duration, field: &mut Field<'_>) -> Result<Option<Bytes>, ApiError> {
    let mut bytes = Vec::new();
    let mut over = false;
    while let Some(chunk) = within(idle, field.chunk())
        .await?
        .map_err(multipart_error)?
    {
        if over || bytes.len() + chunk.len() > FILE_BYTES {
            over = true;
            bytes = Vec::new();
        } else {
            bytes.extend_from_slice(&chunk);
        }
    }
    Ok((!over).then(|| bytes.into()))
}

async fn read_multipart(limits: &Limits, multipart: Multipart) -> Result<Incoming, ApiError> {
    within(
        limits.upload_total,
        read_parts(limits.upload_idle, multipart),
    )
    .await?
}

async fn read_parts(idle: Duration, mut multipart: Multipart) -> Result<Incoming, ApiError> {
    let (mut name, mut category, mut file, mut copy) = (None, None, None, None);
    while let Some(mut field) = within(idle, multipart.next_field())
        .await?
        .map_err(multipart_error)?
    {
        match field.name() {
            Some("file") if file.is_none() => {
                name = field.file_name().map(str::to_owned);
                file = Some(read_part(idle, &mut field).await?.ok_or_else(too_large)?);
            }
            Some("copy") => copy = read_part(idle, &mut field).await?,
            Some("category") => {
                category = Some(within(idle, field.text()).await?.map_err(multipart_error)?);
            }
            _ => return Err(ApiError::unknown_field()),
        }
    }
    Ok(Incoming {
        name,
        category,
        file: file.ok_or_else(|| invalid("The request has no file."))?,
        copy,
    })
}

async fn decode(store: &Store, bytes: Bytes) -> Result<images::Jpeg, images::Refused> {
    let permit = store.decode_permit().await;
    tokio::task::spawn_blocking(move || {
        // Held here, so a dropped request cannot start a third decode while this one runs.
        let _permit = permit;
        images::copy(&bytes)
    })
    .await
    .unwrap_or(Err(images::Refused::Unreadable))
}

fn refused(error: images::Refused) -> ApiError {
    match error {
        images::Refused::TooBig => ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "RACE_IMAGE_TOO_BIG",
            "An image can have at most 50 megapixels.",
        ),
        images::Refused::Unreadable => wrong_type(),
    }
}

/// The copy of a cover or cabinet picture: the only thing kept of it.
async fn image_copy(store: &Store, bytes: Bytes) -> Result<images::Jpeg, ApiError> {
    match images::sniff(&bytes) {
        Some(Kind::Jpeg | Kind::Png | Kind::Webp) => decode(store, bytes).await.map_err(refused),
        _ => Err(wrong_type()),
    }
}

fn file_name(given: Option<&str>, kind: Kind) -> String {
    let base = given
        .and_then(|name| name.rsplit(['/', '\\']).next())
        .unwrap_or_default();
    let clean: String = base.chars().filter(|c| !c.is_control()).take(200).collect();
    let clean = clean.trim();
    if clean.is_empty() {
        format!("file.{}", kind.extension())
    } else {
        clean.to_owned()
    }
}

// ---- entry files ----

const FILE_COLUMNS: &str = "id, entry_id, name, category, content_type, size_bytes, is_public, \
    copy_size_bytes > 0 AS has_copy, width, height, \
    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created_at";

fn file_json(row: &PgRow) -> Value {
    let id: String = row.get("id");
    json!({
        "id": id,
        "name": row.get::<String, _>("name"),
        "category": row.get::<String, _>("category"),
        "contentType": row.get::<String, _>("content_type"),
        "sizeBytes": row.get::<i64, _>("size_bytes"),
        "isPublic": row.get::<bool, _>("is_public"),
        "hasCopy": row.get::<bool, _>("has_copy"),
        "width": row.get::<Option<i32>, _>("width"),
        "height": row.get::<Option<i32>, _>("height"),
        "url": format!("/api/v2/race-files/{id}"),
        "createdAt": row.get::<String, _>("created_at"),
    })
}

/// The owner's `File` lists, oldest first. Entries without files are absent.
pub async fn of_entries(
    conn: &mut PgConnection,
    entry_ids: &[String],
) -> Result<HashMap<String, Vec<Value>>, ApiError> {
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT {FILE_COLUMNS} FROM race_files WHERE entry_id = ANY($1) \
         ORDER BY race_files.created_at, race_files.id"
    )))
    .bind(entry_ids)
    .fetch_all(conn)
    .await
    .map_err(database)?;
    let mut files: HashMap<String, Vec<Value>> = HashMap::new();
    for row in &rows {
        files
            .entry(row.get("entry_id"))
            .or_default()
            .push(file_json(row));
    }
    Ok(files)
}

/// Holds the entry until commit, so a delete or merge cannot take it from under a file write.
async fn lock_entry(conn: &mut PgConnection, owner: &str, entry_id: &str) -> Result<(), ApiError> {
    sqlx::query("SELECT 1 FROM race_entries WHERE id = $1 AND owner_id = $2 FOR UPDATE")
        .bind(entry_id)
        .bind(owner)
        .fetch_optional(conn)
        .await
        .map_err(database)?
        .map(|_| ())
        .ok_or_else(ApiError::not_found)
}

async fn owns_entry(conn: &mut PgConnection, owner: &str, entry_id: &str) -> Result<(), ApiError> {
    sqlx::query("SELECT 1 FROM race_entries WHERE id = $1 AND owner_id = $2")
        .bind(entry_id)
        .bind(owner)
        .fetch_optional(conn)
        .await
        .map_err(database)?
        .map(|_| ())
        .ok_or_else(ApiError::not_found)
}

async fn precheck_entry(
    pool: &PgPool,
    store: &Store,
    owner: &str,
    entry_id: &str,
) -> Result<(), ApiError> {
    let mut conn = pool.acquire().await.map_err(database)?;
    owns_entry(&mut conn, owner, entry_id).await?;
    check_entry_room(&mut conn, &store.limits, owner, entry_id, 1, 1).await
}

/// Stores one file on an entry. `link` is the upload link this consumes.
async fn save_entry_file(
    pool: &PgPool,
    store: &Store,
    owner: &str,
    entry_id: &str,
    incoming: Incoming,
    link: Option<&str>,
) -> Result<Value, ApiError> {
    let kind = images::sniff(&incoming.file).ok_or_else(wrong_type)?;
    let category = match &incoming.category {
        Some(value) => category(value)?,
        None if kind == Kind::Pdf => "document",
        None => "photo",
    };
    let copy = match kind {
        Kind::Jpeg | Kind::Png | Kind::Webp => Some(
            decode(store, incoming.file.clone())
                .await
                .map_err(refused)?,
        ),
        // The browser converts HEIC; without a usable copy the owner still keeps the photo.
        Kind::Heic => match incoming.copy {
            Some(bytes) if images::sniff(&bytes) == Some(Kind::Jpeg) => {
                decode(store, bytes).await.ok()
            }
            _ => None,
        },
        Kind::Pdf => None,
    };
    let id = Uuid::new_v4().to_string();
    let original_key = format!("files/{id}/original");
    let copy_key = format!("files/{id}/copy");
    let size = incoming.file.len() as i64;
    let copy_size = copy.as_ref().map_or(0, |c| c.bytes.len() as i64);
    let name = file_name(incoming.name.as_deref(), kind);

    let stored = async {
        store.put(&original_key, incoming.file).await?;
        if let Some(copy) = &copy {
            store.put(&copy_key, copy.bytes.clone()).await?;
        }
        let mut tx = pool.begin().await.map_err(database)?;
        lock_space(&mut tx).await?;
        lock_entry(&mut tx, owner, entry_id).await?;
        if let Some(token_hash) = link {
            consume_link(&mut tx, token_hash).await?;
        }
        check_entry_room(
            &mut tx,
            &store.limits,
            owner,
            entry_id,
            size,
            size + copy_size,
        )
        .await?;
        let before = visibility::snapshot(&mut tx, entry_id).await?;
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO race_files(id, owner_id, entry_id, category, is_public, name, content_type, \
             size_bytes, copy_size_bytes, width, height) \
             VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING {FILE_COLUMNS}"
        )))
        .bind(&id)
        .bind(owner)
        .bind(entry_id)
        .bind(category)
        .bind(category != "document")
        .bind(&name)
        .bind(kind.content_type())
        .bind(size)
        .bind(copy_size)
        .bind(copy.as_ref().map(|c| c.width as i32))
        .bind(copy.as_ref().map(|c| c.height as i32))
        .fetch_one(&mut *tx)
        .await
        .map_err(database)?;
        let after = visibility::snapshot(&mut tx, entry_id).await?;
        visibility::record_change(&mut tx, entry_id, before, after).await?;
        tx.commit().await.map_err(database)?;
        Ok::<_, ApiError>(file_json(&row))
    }
    .await;
    if stored.is_err() {
        store::discard(pool, &[original_key, copy_key]).await;
    }
    stored
}

pub async fn add_entry_file(
    pool: &PgPool,
    files: &RaceFiles,
    owner: &str,
    entry_id: &str,
    multipart: Multipart,
) -> Result<Value, ApiError> {
    let store = files.store()?;
    precheck_entry(pool, store, owner, entry_id).await?;
    let _permit = store.upload_permit(owner).await?;
    let incoming = read_multipart(&store.limits, multipart).await?;
    save_entry_file(pool, store, owner, entry_id, incoming, None).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FileChange {
    category: Option<String>,
    is_public: Option<bool>,
    name: Option<String>,
}

async fn entry_of_file(
    conn: &mut PgConnection,
    owner: &str,
    file_id: &str,
) -> Result<String, ApiError> {
    sqlx::query_scalar("SELECT entry_id FROM race_files WHERE id = $1 AND owner_id = $2")
        .bind(file_id)
        .bind(owner)
        .fetch_optional(conn)
        .await
        .map_err(database)?
        .ok_or_else(ApiError::not_found)
}

pub async fn change_file(
    conn: &mut PgConnection,
    owner: &str,
    file_id: &str,
    change: FileChange,
) -> Result<Value, ApiError> {
    let category = change.category.as_deref().map(category).transpose()?;
    let name = change.name.as_deref().map(str::trim);
    if name.is_some_and(|n| n.is_empty() || n.chars().count() > 200 || n.contains(char::is_control))
    {
        return Err(invalid("A file name is 1 to 200 characters."));
    }
    let entry_id = entry_of_file(conn, owner, file_id).await?;
    lock_entry(conn, owner, &entry_id).await?;
    let before = visibility::snapshot(conn, &entry_id).await?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE race_files SET category = COALESCE($2, category), \
         is_public = COALESCE($3, CASE WHEN $2 = 'document' AND category <> 'document' THEN false ELSE is_public END), \
         name = COALESCE($4, name) WHERE id = $1 RETURNING {FILE_COLUMNS}"
    )))
    .bind(file_id)
    .bind(category)
    .bind(change.is_public)
    .bind(name)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?
    .ok_or_else(ApiError::not_found)?;
    let after = visibility::snapshot(conn, &entry_id).await?;
    visibility::record_change(conn, &entry_id, before, after).await?;
    Ok(file_json(&row))
}

/// The caller commits, then calls [`RaceFiles::kick`].
pub async fn delete_file(
    conn: &mut PgConnection,
    owner: &str,
    file_id: &str,
) -> Result<(), ApiError> {
    let entry_id = entry_of_file(conn, owner, file_id).await?;
    lock_entry(conn, owner, &entry_id).await?;
    let before = visibility::snapshot(conn, &entry_id).await?;
    sqlx::query("DELETE FROM race_files WHERE id = $1")
        .bind(file_id)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    let after = visibility::snapshot(conn, &entry_id).await?;
    visibility::record_change(conn, &entry_id, before, after).await
}

// ---- serving ----

fn encode_name(name: &str) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(name.len());
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_') {
            out.push(byte as char);
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

async fn serve(
    store: &Store,
    key: &str,
    content_type: &str,
    name: &str,
    download: bool,
) -> Result<Response, ApiError> {
    let object = store.get(key).await?;
    let length = object.meta.size;
    let disposition = format!(
        "{}; filename*=UTF-8''{}",
        if download { "attachment" } else { "inline" },
        encode_name(name)
    );
    // Chrome's PDF viewer does not run in a sandboxed document.
    let policy = if content_type == "application/pdf" {
        "default-src 'none'"
    } else {
        "sandbox"
    };
    Ok((
        [
            (header::CONTENT_TYPE, content_type.to_owned()),
            (header::CONTENT_LENGTH, length.to_string()),
            (header::CONTENT_DISPOSITION, disposition),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CONTENT_SECURITY_POLICY, policy.to_owned()),
            (header::CACHE_CONTROL, "private, no-store".to_owned()),
        ],
        Body::from_stream(object.into_stream()),
    )
        .into_response())
}

/// The copy (or the PDF) for whoever may see it; `original` only for the owner.
pub async fn file_response(
    pool: &PgPool,
    files: &RaceFiles,
    viewer: &str,
    file_id: &str,
    original: bool,
    download: bool,
) -> Result<Response, ApiError> {
    let store = files.store()?;
    let mut conn = pool.acquire().await.map_err(database)?;
    let own = sqlx::query(
        "SELECT name, content_type, copy_size_bytes FROM race_files WHERE id = $1 AND owner_id = $2",
    )
    .bind(file_id)
    .bind(viewer)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database)?;
    let (kept, content_type, name) = if let Some(row) = own {
        let content_type: String = row.get("content_type");
        let name: String = row.get("name");
        if original
            || content_type == "application/pdf"
            || row.get::<i64, _>("copy_size_bytes") == 0
        {
            ("original", content_type, name)
        } else {
            let stem = name
                .rsplit_once('.')
                .map_or(name.as_str(), |(stem, _)| stem);
            ("copy", "image/jpeg".to_owned(), format!("{stem}.jpg"))
        }
    } else {
        if original {
            return Err(ApiError::not_found());
        }
        let seen = visibility::file(&mut conn, viewer, file_id)
            .await?
            .ok_or_else(ApiError::not_found)?;
        // Others never get the owner's file name.
        if seen.content_type == "application/pdf" {
            ("original", seen.content_type, "race-file.pdf".to_owned())
        } else {
            ("copy", "image/jpeg".to_owned(), "race-file.jpg".to_owned())
        }
    };
    drop(conn);
    serve(
        store,
        &format!("files/{file_id}/{kept}"),
        &content_type,
        &name,
        download,
    )
    .await
}

// ---- race images ----

pub struct Image {
    pub id: String,
    pub width: i32,
    pub height: i32,
}

impl Image {
    pub fn json(&self, url: String) -> Value {
        json!({"id": self.id, "url": url, "width": self.width, "height": self.height})
    }
}

async fn insert_image(
    conn: &mut PgConnection,
    limits: &Limits,
    uploader: Option<&str>,
    id: &str,
    copy: &images::Jpeg,
) -> Result<Image, ApiError> {
    let size = copy.bytes.len() as i64;
    check_image_room(conn, limits, uploader, size).await?;
    let image = Image {
        id: id.to_owned(),
        width: copy.width as i32,
        height: copy.height as i32,
    };
    sqlx::query(
        "INSERT INTO race_images(id, uploader_id, size_bytes, width, height) VALUES($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(uploader)
    .bind(size)
    .bind(image.width)
    .bind(image.height)
    .execute(conn)
    .await
    .map_err(database)?;
    Ok(image)
}

/// Takes a multipart `file` as a cover or picture. `uploader` is `None` for the Admin.
pub async fn upload_image(
    pool: &PgPool,
    files: &RaceFiles,
    uploader: Option<&str>,
    multipart: Multipart,
) -> Result<Image, ApiError> {
    let store = files.store()?;
    {
        let mut conn = pool.acquire().await.map_err(database)?;
        check_image_room(&mut conn, &store.limits, uploader, 1).await?;
    }
    let _permit = store.upload_permit(uploader.unwrap_or_default()).await?;
    let incoming = read_multipart(&store.limits, multipart).await?;
    let copy = image_copy(store, incoming.file).await?;
    let id = Uuid::new_v4().to_string();
    let key = format!("images/{id}");
    let stored = async {
        store.put(&key, copy.bytes.clone()).await?;
        let mut tx = pool.begin().await.map_err(database)?;
        lock_space(&mut tx).await?;
        let image = insert_image(&mut tx, &store.limits, uploader, &id, &copy).await?;
        tx.commit().await.map_err(database)?;
        Ok::<_, ApiError>(image)
    }
    .await;
    if stored.is_err() {
        store::discard(pool, &[key]).await;
    }
    stored
}

/// A cover or picture may be named only by whoever uploaded it, unless it is the one already there.
pub async fn usable_image(
    conn: &mut PgConnection,
    actor: &Actor,
    image_id: &str,
    current: Option<&str>,
) -> Result<(), ApiError> {
    if current == Some(image_id) {
        return Ok(());
    }
    sqlx::query("SELECT 1 FROM race_images WHERE id = $1 AND uploader_id IS NOT DISTINCT FROM $2")
        .bind(image_id)
        .bind(actor.user())
        .fetch_optional(conn)
        .await
        .map_err(database)?
        .map(|_| ())
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "RACE_IMAGE_NOT_FOUND",
                "That image is not available. Upload it again.",
            )
        })
}

async fn may_see_image(
    conn: &mut PgConnection,
    viewer: &str,
    image_id: &str,
) -> Result<bool, ApiError> {
    let uploader: Option<String> =
        sqlx::query_scalar("SELECT uploader_id FROM race_images WHERE id = $1")
            .bind(image_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(database)?
            .ok_or_else(ApiError::not_found)?;
    if uploader.as_deref() == Some(viewer) {
        return Ok(true);
    }
    let covered: Vec<String> = sqlx::query_scalar("SELECT id FROM race_events WHERE cover_id = $1")
        .bind(image_id)
        .fetch_all(&mut *conn)
        .await
        .map_err(database)?;
    for event in covered {
        match events::load(conn, viewer, &event).await {
            Ok(_) => return Ok(true),
            Err(error) if error.is_database_error() => return Err(error),
            Err(_) => {}
        }
    }
    if visibility::picture_visible(conn, viewer, image_id).await? {
        return Ok(true);
    }
    if !Actor::for_user(conn, viewer).await?.moderates() {
        return Ok(false);
    }
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM race_event_proposals WHERE cover_id = $1) \
         OR EXISTS(SELECT 1 FROM race_event_history WHERE cover_id = $1)",
    )
    .bind(image_id)
    .fetch_one(conn)
    .await
    .map_err(database)
}

/// Sends an image without checking who asks.
pub async fn image_response(
    pool: &PgPool,
    files: &RaceFiles,
    id: &str,
) -> Result<Response, ApiError> {
    let store = files.store()?;
    sqlx::query("SELECT 1 FROM race_images WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(database)?
        .ok_or_else(ApiError::not_found)?;
    serve(
        store,
        &format!("images/{id}"),
        "image/jpeg",
        "race-image.jpg",
        false,
    )
    .await
}

pub async fn viewer_image_response(
    pool: &PgPool,
    files: &RaceFiles,
    viewer: &str,
    id: &str,
) -> Result<Response, ApiError> {
    files.store()?;
    let mut conn = pool.acquire().await.map_err(database)?;
    if !may_see_image(&mut conn, viewer, id).await? {
        return Err(ApiError::not_found());
    }
    drop(conn);
    image_response(pool, files, id).await
}

// ---- upload links ----

pub enum LinkTarget<'a> {
    EntryFile {
        entry_id: &'a str,
        category: &'a str,
    },
    EventCover {
        event_id: &'a str,
    },
    CabinetPicture,
}

/// A single-use token for `POST /api/v2/race-uploads/{token}` and when it expires (RFC 3339).
pub async fn create_link(
    conn: &mut PgConnection,
    owner: &str,
    target: LinkTarget<'_>,
) -> Result<(String, String), ApiError> {
    let (kind, entry_id, event_id, category) = match target {
        LinkTarget::EntryFile {
            entry_id,
            category: value,
        } => {
            owns_entry(conn, owner, entry_id).await?;
            (
                "entry_file",
                Some(entry_id.to_owned()),
                None,
                Some(category(value)?),
            )
        }
        LinkTarget::EventCover { event_id } => {
            let event = events::load(conn, owner, event_id).await?;
            ("event_cover", None, Some(event.id), None)
        }
        LinkTarget::CabinetPicture => ("cabinet_picture", None, None, None),
    };
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let expires: String = sqlx::query_scalar(
        "INSERT INTO race_upload_links(token_hash, owner_id, target, entry_id, event_id, category, expires_at) \
         VALUES($1, $2, $3, $4, $5, $6, now() + interval '10 minutes') \
         RETURNING to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')",
    )
    .bind(hash_token(&token))
    .bind(owner)
    .bind(kind)
    .bind(entry_id)
    .bind(event_id)
    .bind(category)
    .fetch_one(conn)
    .await
    .map_err(database)?;
    Ok((token, expires))
}

/// A link that still works: unused, unexpired, and its owner may still use the app.
const LIVE_LINK: &str = "l.token_hash = $1 AND l.expires_at > now() AND u.id = l.owner_id \
    AND u.status = 'Approved' AND u.privacy_version = $2";

async fn consume_link(conn: &mut PgConnection, token_hash: &str) -> Result<(), ApiError> {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DELETE FROM race_upload_links l USING users u WHERE {LIVE_LINK} RETURNING l.owner_id"
    )))
    .bind(token_hash)
    .bind(PRIVACY_VERSION)
    .fetch_optional(conn)
    .await
    .map_err(database)?
    .map(|_| ())
    .ok_or_else(ApiError::not_found)
}

/// A raw body or a multipart `file`, named by `X-File-Name` when the body names nothing.
async fn read_request(limits: &Limits, request: Request) -> Result<Incoming, ApiError> {
    let headers = request.headers();
    let header_name = headers
        .get("x-file-name")
        .map(|value| String::from_utf8_lossy(value.as_bytes()).into_owned());
    let is_multipart = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("multipart/form-data"));
    let mut incoming = if is_multipart {
        let multipart = Multipart::from_request(request, &())
            .await
            .map_err(|_| ApiError::invalid_multipart())?;
        read_multipart(limits, multipart).await?
    } else {
        let read = read_raw(limits.upload_idle, request.into_body());
        Incoming {
            name: None,
            category: None,
            file: within(limits.upload_total, read).await??,
            copy: None,
        }
    };
    incoming.name = incoming.name.or(header_name);
    Ok(incoming)
}

async fn read_raw(idle: Duration, body: Body) -> Result<Bytes, ApiError> {
    let mut chunks = body.into_data_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = within(idle, chunks.next()).await? {
        let chunk = chunk.map_err(|_| invalid("The upload broke off."))?;
        if bytes.len() + chunk.len() > FILE_BYTES {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes.into())
}

/// Puts the one file a link allows where it says, by the same rules as a signed-in upload.
pub async fn use_link(
    pool: &PgPool,
    files: &RaceFiles,
    token: &str,
    request: Request,
) -> Result<Value, ApiError> {
    let store = files.store()?;
    let token_hash = hash_token(token);
    let link = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT l.owner_id, l.target, l.entry_id, l.event_id, l.category \
         FROM race_upload_links l, users u WHERE {LIVE_LINK}"
    )))
    .bind(&token_hash)
    .bind(PRIVACY_VERSION)
    .fetch_optional(pool)
    .await
    .map_err(database)?
    .ok_or_else(ApiError::not_found)?;
    let owner: String = link.get("owner_id");
    let target: String = link.get("target");

    if target == "entry_file" {
        let entry_id: String = link.get("entry_id");
        precheck_entry(pool, store, &owner, &entry_id).await?;
        let _permit = store.upload_permit(&owner).await?;
        let mut incoming = read_request(&store.limits, request).await?;
        incoming.category = link.get("category");
        return save_entry_file(pool, store, &owner, &entry_id, incoming, Some(&token_hash)).await;
    }

    let _permit = store.upload_permit(&owner).await?;
    let incoming = read_request(&store.limits, request).await?;
    let copy = image_copy(store, incoming.file).await?;
    let id = Uuid::new_v4().to_string();
    let key = format!("images/{id}");
    let event_id: Option<String> = link.get("event_id");
    let stored = async {
        store.put(&key, copy.bytes.clone()).await?;
        let mut tx = pool.begin().await.map_err(database)?;
        lock_space(&mut tx).await?;
        consume_link(&mut tx, &token_hash).await?;
        let image = insert_image(&mut tx, &store.limits, Some(&owner), &id, &copy).await?;
        let applied = match &event_id {
            Some(event_id) => {
                let event_id = events::lock(&mut tx, &[event_id.as_str()]).await?.remove(0);
                let actor = Actor::for_user(&mut tx, &owner).await?;
                let mut fields = Map::new();
                fields.insert("coverId".to_owned(), Value::from(image.id.as_str()));
                let change =
                    events::change(&mut tx, &actor, &event_id, None, Edit::Fields(fields)).await?;
                !matches!(change, Change::Proposed(_))
            }
            None => {
                cabinets::ensure(&mut tx, &owner).await?;
                sqlx::query("UPDATE race_cabinets SET picture_id = $1 WHERE owner_id = $2")
                    .bind(&image.id)
                    .bind(&owner)
                    .execute(&mut *tx)
                    .await
                    .map_err(database)?;
                true
            }
        };
        tx.commit().await.map_err(database)?;
        let mut answer = image.json(image_url(&image.id));
        answer["result"] = json!(if applied { "applied" } else { "proposed" });
        Ok::<_, ApiError>(answer)
    }
    .await;
    if stored.is_err() {
        store::discard(pool, &[key]).await;
    }
    stored
}

//! The file store behind Race Entry files and race images (ADR 0023): bytes are written before their row,
//! removed after it, and anything left without a row is swept.

use super::{database, files::Limits};
use crate::{config::RaceFilesConfig, error::ApiError};
use axum::{body::Bytes, http::StatusCode};
use futures_util::TryStreamExt;
use object_store::{
    ClientOptions, GetResult, ObjectStore, ObjectStoreExt, RetryConfig,
    aws::{AmazonS3, AmazonS3Builder},
    path::Path,
    signer::{Method, Signer},
};
use sqlx::{PgPool, Row};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    time::{Duration, SystemTime},
};
use tokio::sync::{Notify, OwnedSemaphorePermit, Semaphore};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const BATCH: usize = 200;

/// Images nothing points at. Needs alias `i` on `race_images`.
pub(super) const UNREFERENCED: &str = "NOT EXISTS(SELECT 1 FROM race_events e WHERE e.cover_id = i.id) \
    AND NOT EXISTS(SELECT 1 FROM race_event_proposals p WHERE p.cover_id = i.id AND p.status = 'pending') \
    AND NOT EXISTS(SELECT 1 FROM race_event_history h WHERE h.cover_id = i.id) \
    AND NOT EXISTS(SELECT 1 FROM race_cabinets c WHERE c.picture_id = i.id)";

#[derive(Clone)]
pub struct Store {
    objects: Arc<dyn ObjectStore>,
    kick: Arc<Notify>,
    uploads: Arc<Semaphore>,
    accounts: Arc<Mutex<HashMap<String, Weak<Semaphore>>>>,
    decodes: Arc<Semaphore>,
    pub limits: Limits,
}

fn unavailable(error: object_store::Error) -> ApiError {
    if matches!(error, object_store::Error::NotFound { .. }) {
        return ApiError::not_found();
    }
    tracing::warn!(%error, "race file store request failed");
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "RACE_FILES_UNAVAILABLE",
        "The file store is not answering. Try again later.",
    )
}

impl Store {
    pub(super) fn new(objects: Arc<dyn ObjectStore>, limits: Limits) -> Self {
        Self {
            objects,
            kick: Arc::new(Notify::new()),
            // An upload holds up to 42 MB and a decode several hundred, so both are rationed.
            uploads: Arc::new(Semaphore::new(4)),
            accounts: Arc::default(),
            decodes: Arc::new(Semaphore::new(2)),
            limits,
        }
    }

    /// One of the account's turns and one of the server's, held while the upload is handled.
    pub(super) async fn upload_permit(
        &self,
        account: &str,
    ) -> Result<[OwnedSemaphorePermit; 2], ApiError> {
        let own = self.account_uploads(account);
        let all = self.uploads.clone();
        // The account's turn first, so one account's queue holds none of the shared ones.
        let turns = async move {
            let own = own.acquire_owned().await.expect("never closed");
            [own, all.acquire_owned().await.expect("never closed")]
        };
        tokio::time::timeout(self.limits.upload_wait, turns)
            .await
            .map_err(|_| {
                ApiError::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "RACE_UPLOAD_BUSY",
                    "Too many files are being received. Wait a moment and try again.",
                )
            })
    }

    /// Kept only while someone of that account uploads or waits: each of those holds it.
    fn account_uploads(&self, account: &str) -> Arc<Semaphore> {
        let mut accounts = self.accounts.lock().expect("no panic while held");
        if let Some(found) = accounts.get(account).and_then(Weak::upgrade) {
            return found;
        }
        accounts.retain(|_, turns| turns.strong_count() > 0);
        let turns = Arc::new(Semaphore::new(self.limits.uploads_per_account));
        accounts.insert(account.to_owned(), Arc::downgrade(&turns));
        turns
    }

    pub(super) async fn decode_permit(&self) -> OwnedSemaphorePermit {
        let permits = self.decodes.clone();
        permits.acquire_owned().await.expect("never closed")
    }

    pub(super) async fn put(&self, key: &str, bytes: Bytes) -> Result<(), ApiError> {
        self.objects
            .put(&Path::from(key), bytes.into())
            .await
            .map_err(unavailable)?;
        Ok(())
    }

    pub(super) async fn get(&self, key: &str) -> Result<GetResult, ApiError> {
        self.objects
            .get(&Path::from(key))
            .await
            .map_err(unavailable)
    }

    /// Wakes the trash worker after a delete.
    pub(super) fn kick(&self) {
        self.kick.notify_one();
    }
}

/// Queues objects whose row was never written. Best effort: the sweep finds whatever this misses.
pub(super) async fn discard(pool: &PgPool, keys: &[String]) {
    if let Err(error) = sqlx::query(
        "INSERT INTO race_store_trash(object_key) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING",
    )
    .bind(keys)
    .execute(pool)
    .await
    {
        tracing::warn!(%error, "could not queue race files for removal");
    }
}

/// Removes queued objects. An object that has a row again is only taken off the queue.
pub async fn drain_trash(pool: &PgPool, store: &Store) -> Result<(), ApiError> {
    let mut after = String::new();
    loop {
        let rows = sqlx::query(
            "SELECT t.object_key, \
             (split_part(t.object_key, '/', 1) = 'files' AND EXISTS(SELECT 1 FROM race_files f WHERE f.id = split_part(t.object_key, '/', 2))) \
             OR (split_part(t.object_key, '/', 1) = 'images' AND EXISTS(SELECT 1 FROM race_images i WHERE i.id = split_part(t.object_key, '/', 2))) AS live \
             FROM race_store_trash t WHERE t.object_key > $1 ORDER BY t.object_key LIMIT $2",
        )
        .bind(&after)
        .bind(BATCH as i64)
        .fetch_all(pool)
        .await
        .map_err(database)?;
        for row in &rows {
            let key: String = row.get("object_key");
            if !row.get::<bool, _>("live") {
                match store.objects.delete(&Path::from(key.as_str())).await {
                    Ok(()) | Err(object_store::Error::NotFound { .. }) => {}
                    Err(error) => return Err(unavailable(error)),
                }
            }
            sqlx::query("DELETE FROM race_store_trash WHERE object_key = $1")
                .bind(&key)
                .execute(pool)
                .await
                .map_err(database)?;
            after = key;
        }
        if rows.len() < BATCH {
            return Ok(());
        }
    }
}

/// Prunes images nothing refers to and expired upload links, then queues every object older than
/// `orphan_age` that has no row.
pub async fn sweep(pool: &PgPool, store: &Store, orphan_age: Duration) -> Result<(), ApiError> {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DELETE FROM race_images i WHERE i.created_at < now() - interval '1 day' AND {UNREFERENCED}"
    )))
    .execute(pool)
    .await
    .map_err(database)?;
    sqlx::query("DELETE FROM race_upload_links WHERE expires_at <= now()")
        .execute(pool)
        .await
        .map_err(database)?;

    let before = SystemTime::now() - orphan_age;
    let mut objects = store.objects.list(None);
    let mut keys = Vec::with_capacity(BATCH);
    loop {
        let next = objects.try_next().await.map_err(unavailable)?;
        let done = next.is_none();
        if let Some(object) = next
            && SystemTime::from(object.last_modified) <= before
        {
            keys.push(object.location.to_string());
        }
        if keys.len() >= BATCH || (done && !keys.is_empty()) {
            sqlx::query(
                "INSERT INTO race_store_trash(object_key) SELECT k FROM unnest($1::text[]) AS k \
                 WHERE NOT (split_part(k, '/', 1) = 'files' AND EXISTS(SELECT 1 FROM race_files f WHERE f.id = split_part(k, '/', 2))) \
                 AND NOT (split_part(k, '/', 1) = 'images' AND EXISTS(SELECT 1 FROM race_images i WHERE i.id = split_part(k, '/', 2))) \
                 ON CONFLICT DO NOTHING",
            )
            .bind(&keys[..])
            .execute(pool)
            .await
            .map_err(database)?;
            keys.clear();
        }
        if done {
            return Ok(());
        }
    }
}

/// Drains the trash every minute and after deletes, and sweeps every hour.
pub fn start_worker(pool: PgPool, store: Store) {
    tokio::spawn(async move {
        let mut minute = tokio::time::interval(Duration::from_secs(60));
        let mut hour = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            tokio::select! {
                _ = hour.tick() => {
                    if let Err(error) = sweep(&pool, &store, DAY).await {
                        tracing::warn!(code = error.code(), "race file sweep failed");
                    }
                }
                _ = minute.tick() => {}
                () = store.kick.notified() => {}
            }
            if let Err(error) = drain_trash(&pool, &store).await {
                tracing::warn!(code = error.code(), "race file removal failed");
            }
        }
    });
}

/// The S3 client for the configured store. Building it does not connect.
pub fn s3(config: &RaceFilesConfig) -> Result<AmazonS3, object_store::Error> {
    AmazonS3Builder::new()
        .with_endpoint(&config.endpoint)
        .with_bucket_name(&config.bucket)
        .with_access_key_id(&config.access_key)
        .with_secret_access_key(&config.secret_key)
        .with_region("us-east-1")
        .with_client_options(
            ClientOptions::new()
                .with_allow_http(config.endpoint.starts_with("http://"))
                .with_connect_timeout(Duration::from_secs(3)),
        )
        // A runner waiting on a store that is down gets an answer within seconds.
        .with_retry(RetryConfig {
            max_retries: 1,
            retry_timeout: Duration::from_secs(15),
            ..RetryConfig::default()
        })
        .build()
}

/// Creates the bucket, retrying until the store answers. `object_store` has no such call, so it
/// signs the URL of the bucket root and this sends the PUT.
pub async fn create_bucket(s3: AmazonS3) {
    let http = reqwest::Client::new();
    let mut wait = Duration::from_secs(2);
    loop {
        let problem = match s3
            .signed_url(Method::PUT, &Path::default(), Duration::from_secs(60))
            .await
        {
            Ok(url) => match http
                .put(url.as_str())
                .timeout(Duration::from_secs(10))
                .send()
                .await
            {
                // 409: it is already there.
                Ok(answer) if answer.status().is_success() || answer.status().as_u16() == 409 => {
                    return;
                }
                Ok(answer) => answer.status().to_string(),
                // The error would otherwise print the signed URL.
                Err(error) => error.without_url().to_string(),
            },
            Err(error) => error.to_string(),
        };
        tracing::warn!(%problem, "could not create the race file bucket; retrying");
        tokio::time::sleep(wait).await;
        wait = (wait * 2).min(Duration::from_secs(60));
    }
}

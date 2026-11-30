//! Shared by the multipart upload route and the Garmin sync job: runs staged inputs through dedupe, decode and acceptance.
use crate::{
    app::AppState,
    error::ApiError,
    runs::{import, jobs, store},
};
use axum::http::StatusCode;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

fn lease_lost() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "IMPORT_LEASE_LOST",
        "Import admission expired.",
    )
}

/// Where an import came from: a manual upload is explicit owner intent, a Garmin sync is not.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ImportOrigin {
    Upload,
    GarminSync,
}

/// Returns the persisted Import Result report (`batchId`, `items`, `counts`).
pub async fn import_staged(
    state: &AppState,
    user_id: Uuid,
    staged: Vec<import::InputItem>,
    admission: &mut jobs::LeaseGuard,
    mut cancellation: tokio::sync::watch::Receiver<bool>,
    origin: ImportOrigin,
) -> Result<Value, ApiError> {
    let batch = Uuid::now_v7();
    let mut items = Vec::with_capacity(staged.len());
    let mut counts = json!({"imported":0,"duplicate":0,"unsupported":0,"failed":0});
    for (index, item) in staged.into_iter().enumerate() {
        if admission.is_cancelled() || *cancellation.borrow() || cancellation.has_changed().is_err()
        {
            return Err(lease_lost());
        }
        let mut status = match item.status {
            import::InputStatus::Ready => "imported",
            import::InputStatus::Unsupported => "unsupported",
            import::InputStatus::Failed => "failed",
        };
        let mut reason = item.reason.map(str::to_owned);
        let mut activity_id = None;
        let warnings = item.warnings;
        if let Some(bytes) = item.bytes {
            // Sync must not resurrect a deleted Run Activity; a manual upload is explicit owner intent and clears the tombstone.
            let hash = Sha256::digest(&bytes).to_vec();
            let tombstoned = if origin == ImportOrigin::GarminSync {
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM runs_deleted_sources WHERE owner_id=$1 AND sha256=$2)")
                    .bind(user_id.to_string()).bind(&hash).fetch_one(&state.db).await.map_err(store::database_error)?
            } else {
                sqlx::query("DELETE FROM runs_deleted_sources WHERE owner_id=$1 AND sha256=$2")
                    .bind(user_id.to_string())
                    .bind(&hash)
                    .execute(&state.db)
                    .await
                    .map_err(store::database_error)?;
                false
            };
            if tombstoned {
                status = "duplicate";
            } else if let Some(duplicate) =
                store::find_duplicate(&state.db, user_id, &bytes).await?
            {
                activity_id = Some(duplicate.activity_id);
                status = "duplicate";
            } else {
                let decoder_capacity = admission.decoder_hold()?;
                let decoded = jobs::decode_import(
                    &state.db,
                    &bytes,
                    async {
                        tokio::select! {
                            _ = admission.cancelled() => {},
                            _ = jobs::cancelled(&mut cancellation) => {},
                        }
                    },
                    Some(decoder_capacity),
                )
                .await;
                if admission.is_cancelled()
                    || *cancellation.borrow()
                    || cancellation.has_changed().is_err()
                {
                    return Err(lease_lost());
                }
                match decoded {
                    Ok(mut document) => {
                        document.protect_cpu(admission);
                        match store::accept_spool(
                            &state.db,
                            user_id,
                            &bytes,
                            document,
                            admission.holder(),
                        )
                        .await
                        {
                            Ok(accepted) => {
                                activity_id = Some(accepted.activity_id);
                                if accepted.duplicate {
                                    status = "duplicate";
                                }
                            }
                            Err(error) => {
                                reason = Some(error.code().to_owned());
                                status = "failed";
                            }
                        }
                    }
                    Err(error) => {
                        reason = Some(error.code().to_owned());
                        status = if error.code().starts_with("UNSUPPORTED_") {
                            "unsupported"
                        } else {
                            "failed"
                        };
                    }
                }
            }
        }
        counts[status] = json!(counts[status].as_u64().unwrap_or(0) + 1);
        items.push(json!({"index":index,"name":item.name,"status":status,"reason":reason,"activityId":activity_id,"warnings":warnings}));
    }
    if admission.is_cancelled() || *cancellation.borrow() || cancellation.has_changed().is_err() {
        return Err(lease_lost());
    }
    let mut response = json!({"batchId":batch,"items":items,"counts":counts});
    crate::runs::persist_import_report(&state.db, user_id, &mut response).await?;
    Ok(response)
}

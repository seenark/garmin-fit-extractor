//! The Race Event library, Race Entries, Medal Cabinets and their files (ADR 0022, ADR 0023).

pub mod cabinets;
pub mod entries;
pub mod events;
pub mod files;
pub mod images;
pub mod listing;
pub mod matching;
pub mod moderation;
pub mod places;
pub mod scenes;
pub mod starts;
pub mod store;
pub mod visibility;

use crate::error::ApiError;

pub fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

/// An id as stored; anything else names nothing.
pub fn stored_id(text: &str, missing: fn() -> ApiError) -> Result<String, ApiError> {
    uuid::Uuid::parse_str(text)
        .map(|id| id.to_string())
        .map_err(|_| missing())
}

/// The date in Asia/Bangkok, which has no daylight saving.
pub fn today() -> chrono::NaiveDate {
    (chrono::Utc::now() + chrono::TimeDelta::hours(7)).date_naive()
}

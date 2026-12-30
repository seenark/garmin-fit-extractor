pub mod activity_run_type;
pub mod admin;
pub mod admin_races;
pub mod auth;
pub mod extractions;
pub mod field_test;
pub mod field_test_current;
pub mod garmin;
pub mod hr_zones;
pub mod mcp;
pub mod oauth;
pub mod plan;
pub mod race_cabinets;
pub mod race_entries;
pub mod race_events;
pub mod race_files;
pub mod race_matches;
pub mod race_moderation;
pub mod race_name;
pub mod run_types;
pub mod runs;
pub mod runs_summary;
pub mod shoe_defaults;
pub mod shoe_photos;
pub mod shoes;
pub mod shoes_unassigned;

pub fn router(state: crate::app::AppState) -> axum::Router<crate::app::AppState> {
    axum::Router::new()
        .merge(admin::router(state.clone()))
        .merge(auth::router())
        .merge(oauth::router())
        .merge(mcp::router(state))
        .merge(field_test::router())
        .merge(field_test_current::router())
        .merge(extractions::router())
        .merge(garmin::router())
        .merge(hr_zones::router())
        .merge(plan::router())
        .merge(run_types::router())
        .merge(activity_run_type::router())
        .merge(race_name::router())
        .merge(race_events::router())
        .merge(race_moderation::router())
        .merge(race_matches::router())
        .merge(race_entries::router())
        .merge(race_cabinets::router())
        .merge(race_files::router())
        .merge(runs::router())
        .merge(shoes::router())
        .merge(shoes_unassigned::router())
        .merge(shoe_defaults::router())
        .merge(shoe_photos::router())
        // Keep unknown API paths out of the SPA fallback.
        .route("/api", axum::routing::any(not_found))
        .route("/api/{*path}", axum::routing::any(not_found))
}

async fn not_found() -> crate::error::ApiError {
    crate::error::ApiError::api_route_not_found()
}

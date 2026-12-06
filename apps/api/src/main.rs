use std::{error::Error, sync::Arc};

use garmin_fit_extractor_api::{
    app::{AppState, router_with_map_tiles},
    auth::AuthState,
    config::Config,
    db,
};
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

fn main() -> Result<(), Box<dyn Error>> {
    if let Some(status) = garmin_fit_extractor_api::runs::process::child_mode() {
        std::process::exit(status);
    }
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?
        .block_on(async_main())
}

async fn async_main() -> Result<(), Box<dyn Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = Config::from_env()?;
    let db = db::connect(&config.database_url).await?;
    garmin_fit_extractor_api::runs::jobs::start_worker(db.clone());
    let listener = TcpListener::bind(config.bind).await?;
    let auth = Arc::new(
        AuthState::new(config.google)
            .with_garmin(config.garmin)
            .with_admin(config.admin),
    );

    tracing::info!(address = %config.bind, "listening for Garmin FIT extractor requests");
    // Connect info gives the admin login lockout the peer address (see routes/admin.rs).
    axum::serve(
        listener,
        router_with_map_tiles(
            AppState {
                db,
                auth,
                app_origin: config.app_origin,
            },
            config.static_dir,
            config.map_tiles,
        )
        .into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;
    Ok(())
}

async fn shutdown_signal() {
    if let Err(error) = tokio::signal::ctrl_c().await {
        tracing::error!(%error, "failed to install shutdown signal handler");
    }
}

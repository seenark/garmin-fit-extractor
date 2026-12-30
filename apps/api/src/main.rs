use std::{error::Error, sync::Arc};

use garmin_fit_extractor_api::{
    app::{AppState, Services, router_with},
    auth::AuthState,
    config::Config,
    db,
    races::{
        files::{Limits, RaceFiles},
        store,
    },
};
use object_store::{ObjectStore, memory::InMemory};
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

/// Browser tests keep race files in memory. Guarded like `test_login`: never in a release build.
fn test_race_files_in_memory() -> bool {
    let set = |name: &str, value: &str| std::env::var(name).is_ok_and(|v| v == value);
    cfg!(debug_assertions)
        && set("GARMIN_FIT_TEST_AUTH", "true")
        && set("GARMIN_FIT_TEST_RACE_FILES", "memory")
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
    // The S3 client is kept to create its bucket before anything lists it.
    let mut bucket = None;
    let objects: Option<Arc<dyn ObjectStore>> = if test_race_files_in_memory() {
        Some(Arc::new(InMemory::new()))
    } else {
        match &config.race_files {
            Some(settings) => {
                let client = store::s3(settings)?;
                bucket = Some(client.clone());
                Some(Arc::new(client))
            }
            None => None,
        }
    };
    let race_files = objects.map_or_else(RaceFiles::default, |objects| {
        let limits = Limits {
            total_bytes: config.race_files_max_bytes,
            ..Limits::default()
        };
        let files = RaceFiles::new(objects, limits);
        if let Some(store) = files.0.clone() {
            let db = db.clone();
            // In the background: the app serves everything else while the store is down.
            tokio::spawn(async move {
                if let Some(client) = bucket {
                    store::create_bucket(client).await;
                }
                store::start_worker(db, store);
            });
        }
        files
    });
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
        router_with(
            AppState {
                db,
                auth,
                app_origin: config.app_origin,
            },
            config.static_dir,
            Services {
                map_tiles: config.map_tiles,
                race_files,
            },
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

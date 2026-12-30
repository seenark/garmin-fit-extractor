use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
    runs::{jobs, route_shape, store},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const DATE: &str = "2026-03-15";

struct Runner {
    id: Uuid,
    token: String,
}
impl Runner {
    fn email(&self) -> String {
        format!("{}@example.test", self.id)
    }
}

async fn app() -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let expected =
        std::env::var("PGDATA").expect("disposable PGDATA for database identity verification");
    let verification = PgPool::connect(&url).await.unwrap();
    let directory: String = sqlx::query_scalar("SHOW data_directory")
        .fetch_one(&verification)
        .await
        .unwrap();
    assert_eq!(
        directory, expected,
        "verify disposable database before migrations"
    );
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

async fn runner(pool: &PgPool) -> Runner {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    let who = Runner { id, token };
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(id.to_string())
    .bind(format!("race-name:{id}"))
    .bind(who.email())
    .bind(db::created_at_now())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&who.token)).bind(id.to_string()).bind(db::created_at_now()).execute(pool).await.unwrap();
    who
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    who: &Runner,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, format!("garmin_fit_session={}", who.token));
    if payload.is_some() {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    let response = app
        .clone()
        .oneshot(
            request
                .body(Body::from(
                    payload.map(|p| p.to_string()).unwrap_or_default(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 10 * 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// A start point inside Thailand that no other test (or earlier run of this one) shares names with.
fn spot() -> (f64, f64) {
    let random = Uuid::new_v4().as_u128();
    let share = |shift: u32| f64::from((random >> shift) as u32) / f64::from(u32::MAX);
    (7.0 + 12.0 * share(0), 98.0 + 6.0 * share(80))
}

fn north(from: (f64, f64), km: f64) -> (f64, f64) {
    (from.0 + km / 111.195, from.1)
}

/// A published run on `date` whose stored route starts at `start` (none: no GPS), with no Run Type yet.
async fn seed(pool: &PgPool, who: &Runner, date: &str, start: Option<(f64, f64)>) -> String {
    let activity = Uuid::new_v4().to_string();
    let source = Uuid::new_v4().to_string();
    let owner = who.id.to_string();
    let digest = Sha256::digest(activity.as_bytes()).to_vec();
    let at = format!("{date}T00:00:00Z");
    let projection = start.map(|(lat, lon)| {
        let (shape, frame) =
            route_shape::outline(&[(lat, lon), (lat + 0.003, lon + 0.003)]).unwrap();
        json!({"routeShape": shape, "frame": frame, "covered": true}).to_string()
    });
    sqlx::query("INSERT INTO runs_sources(id,owner_id,sha256,size_bytes,bytes,integrity) VALUES($1,$2,$3,1,'\\x00','verified')")
        .bind(&source).bind(&owner).bind(&digest).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO runs_activities(id,owner_id,source_id,session_index,start_time,end_time,start_order,end_order,summary,observation_group_id,observation_fingerprint,desired_versions,processing_status,summary_projection) VALUES($1,$2,$3,0,$5,$5,$5::timestamptz,$5::timestamptz,'{}',$1,$4,$6::jsonb,'ready',$7::jsonb)")
        .bind(&activity).bind(&owner).bind(&source).bind(&digest).bind(&at)
        .bind(store::versions().to_string()).bind(projection)
        .execute(pool).await.unwrap();
    // The smallest normalized archive the run detail can read.
    let archive = b"{}";
    let normalized = json!({"schemaVersion": "2.0.0", "documents": {"archive": {
        "byteLength": archive.len(), "chunkCount": 1, "sha256": format!("{:x}", Sha256::digest(archive))
    }}});
    let mut revisions = Vec::new();
    for stage in ["decoded", "normalized", "analysis"] {
        let revision = Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO runs_revisions(id,owner_id,activity_id,stage,generation,versions,input_revision_ids,payload,legacy_projection,validation) VALUES($1,$2,$3,$4,1,'{}','[]',$6::jsonb,$5::jsonb,'{}')")
            .bind(&revision).bind(&owner).bind(&activity).bind(stage)
            .bind((stage == "normalized").then_some("{}"))
            .bind(normalized.to_string())
            .execute(pool).await.unwrap();
        if stage == "normalized" {
            sqlx::query("INSERT INTO runs_revision_chunks(revision_id,owner_id,document,position,payload) VALUES($1,$2,'archive',0,$3)")
                .bind(&revision).bind(&owner).bind(&archive[..]).execute(pool).await.unwrap();
        }
        revisions.push(revision);
    }
    let manifest = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO runs_manifests(id,owner_id,activity_id,decoded_revision_id,normalized_revision_id,analysis_revision_id,generation,versions) VALUES($1,$2,$3,$4,$5,$6,1,'{}')")
        .bind(&manifest).bind(&owner).bind(&activity)
        .bind(&revisions[0]).bind(&revisions[1]).bind(&revisions[2])
        .execute(pool).await.unwrap();
    sqlx::query("UPDATE runs_activities SET current_manifest_id=$1 WHERE id=$2")
        .bind(&manifest)
        .bind(&activity)
        .execute(pool)
        .await
        .unwrap();
    activity
}

async fn type_id(pool: &PgPool, who: &Runner, name: &str) -> String {
    sqlx::query_scalar("SELECT id FROM run_types WHERE owner_id=$1 AND name=$2")
        .bind(who.id.to_string())
        .bind(name)
        .fetch_one(pool)
        .await
        .unwrap()
}

/// Gives the run its own Run Type, one of the runner's defaults; `None` removes it.
async fn set_type(
    app: &axum::Router,
    pool: &PgPool,
    who: &Runner,
    activity: &str,
    name: Option<&str>,
) {
    let run_type = match name {
        Some(name) => Some(type_id(pool, who, name).await),
        None => None,
    };
    let (status, body) = send(
        app,
        "PUT",
        &format!("/api/v2/runs/{activity}/run-type"),
        who,
        Some(json!({"runTypeId": run_type})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn race(
    app: &axum::Router,
    pool: &PgPool,
    who: &Runner,
    date: &str,
    start: Option<(f64, f64)>,
) -> String {
    let activity = seed(pool, who, date, start).await;
    set_type(app, pool, who, &activity, Some("Race")).await;
    activity
}

async fn put_name(
    app: &axum::Router,
    who: &Runner,
    activity: &str,
    name: Option<&str>,
) -> (StatusCode, Value) {
    send(
        app,
        "PUT",
        &format!("/api/v2/runs/{activity}/race-name"),
        who,
        Some(json!({"raceName": name})),
    )
    .await
}

/// Sets or clears a name that must be accepted; returns the effective one.
async fn named(app: &axum::Router, who: &Runner, activity: &str, name: Option<&str>) -> Value {
    let (status, body) = put_name(app, who, activity, name).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["raceName"].clone()
}

/// `raceName` of the run detail.
async fn detailed(app: &axum::Router, who: &Runner, activity: &str) -> Value {
    let path = format!("/api/v2/runs/{activity}");
    let (status, body) = send(app, "GET", &path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.as_object().unwrap().contains_key("raceName"), "{body}");
    body["raceName"].clone()
}

/// `raceName` of one row of the summary.
async fn shown_on(app: &axum::Router, who: &Runner, date: &str, activity: &str) -> Value {
    let (status, body) = send(
        app,
        "GET",
        &format!("/api/v2/runs/summary?from={date}&to={date}"),
        who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let row = body["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == activity)
        .unwrap();
    assert!(row.as_object().unwrap().contains_key("raceName"), "{row}");
    row["raceName"].clone()
}

async fn shown(app: &axum::Router, who: &Runner, activity: &str) -> Value {
    shown_on(app, who, DATE, activity).await
}

fn own(name: &str) -> Value {
    json!({"name": name, "source": "own"})
}

fn shared(name: &str) -> Value {
    json!({"name": name, "source": "shared"})
}

async fn stored(pool: &PgPool, activity: &str) -> (Option<String>, Option<String>) {
    sqlx::query_as("SELECT race_name, race_name_set_at::text FROM runs_activities WHERE id=$1")
        .bind(activity)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_name_is_set_normalised_replaced_and_cleared() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let id = race(&app, &pool, &me, DATE, Some(spot())).await;
    assert_eq!(shown(&app, &me, &id).await, Value::Null);

    let set = named(&app, &me, &id, Some("  บางแสน \n\t  21 ")).await;
    assert_eq!(set, own("บางแสน 21"));
    assert_eq!(shown(&app, &me, &id).await, own("บางแสน 21"));
    let first = stored(&pool, &id).await;

    named(&app, &me, &id, Some("บางแสน 21")).await;
    assert_eq!(
        stored(&pool, &id).await,
        first,
        "the same name keeps when it was set"
    );
    assert_eq!(
        named(&app, &me, &id, Some("Bangsaen 21")).await,
        own("Bangsaen 21")
    );
    assert_ne!(stored(&pool, &id).await.1, first.1);

    for empty in [None, Some(" \n ")] {
        named(&app, &me, &id, Some("x")).await;
        assert_eq!(named(&app, &me, &id, empty).await, Value::Null);
        assert_eq!(stored(&pool, &id).await, (None, None));
        assert_eq!(shown(&app, &me, &id).await, Value::Null);
    }
}

#[tokio::test]
async fn long_names_and_hidden_characters_are_refused() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let id = race(&app, &pool, &me, DATE, Some(spot())).await;
    // Thai characters take three bytes each: the limit counts characters.
    let sixty = "ก".repeat(60);
    let padded = format!("   {sixty}   ");
    assert_eq!(named(&app, &me, &id, Some(&padded)).await, own(&sixty));

    let long = "ก".repeat(61);
    for bad in [
        long.as_str(),
        "a\u{7}b",
        "a\u{0}b",
        "a\u{7f}",
        "a\u{202a}b",
        "a\u{202e}b",
        "a\u{2066}b",
        "a\u{2069}b",
    ] {
        let (status, body) = put_name(&app, &me, &id, Some(bad)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad:?} {body}");
        assert_eq!(body["error"]["code"], "INVALID_RACE_NAME");
    }
    for body in [json!({"raceName": 5}), json!({"name": "x"})] {
        let (status, reply) = send(
            &app,
            "PUT",
            &format!("/api/v2/runs/{id}/race-name"),
            &me,
            Some(body),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{reply}");
        assert_eq!(reply["error"]["code"], "INVALID_RACE_NAME");
    }
    assert_eq!(stored(&pool, &id).await.0, Some(sixty));
    // Characters nobody can see neither make a name nor tell two names apart.
    assert_eq!(
        named(&app, &me, &id, Some("Bang\u{200b}saen\u{feff}")).await,
        own("Bangsaen")
    );
    assert_eq!(named(&app, &me, &id, Some("\u{200b}")).await, Value::Null);
}

#[tokio::test]
async fn only_the_owners_races_take_a_name() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    let id = seed(&pool, &me, DATE, Some(spot())).await;
    for run_type in [None, Some("Easy")] {
        set_type(&app, &pool, &me, &id, run_type).await;
        let (status, body) = put_name(&app, &me, &id, Some("x")).await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "NOT_A_RACE");
        assert_eq!(named(&app, &me, &id, None).await, Value::Null);
    }
    set_type(&app, &pool, &me, &id, Some("Race")).await;
    named(&app, &me, &id, Some("Mine")).await;
    for name in [Some("Theirs"), None] {
        let (status, _) = put_name(&app, &other, &id, name).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    for missing in [Uuid::new_v4().to_string(), "nope".to_owned()] {
        let (status, _) = put_name(&app, &me, &missing, Some("x")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{missing}");
    }
    assert_eq!(stored(&pool, &id).await.0.as_deref(), Some("Mine"));

    let (status, _) = send(&app, "DELETE", &format!("/api/v2/runs/{id}"), &me, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    for name in [Some("x"), None] {
        let (status, _) = put_name(&app, &me, &id, name).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}

#[tokio::test]
async fn a_name_is_hidden_while_the_run_is_not_a_race() {
    let (app, pool) = app().await;
    let (me, viewer) = (runner(&pool).await, runner(&pool).await);
    let at = spot();
    let id = race(&app, &pool, &me, DATE, Some(at)).await;
    let theirs = race(&app, &pool, &viewer, DATE, Some(at)).await;
    named(&app, &me, &id, Some("Kept")).await;

    set_type(&app, &pool, &me, &id, Some("Easy")).await;
    assert_eq!(shown(&app, &me, &id).await, Value::Null);
    assert_eq!(shown(&app, &viewer, &theirs).await, Value::Null);
    assert_eq!(stored(&pool, &id).await.0.as_deref(), Some("Kept"));

    set_type(&app, &pool, &me, &id, Some("Race")).await;
    assert_eq!(shown(&app, &me, &id).await, own("Kept"));
    assert_eq!(shown(&app, &viewer, &theirs).await, shared("Kept"));
}

/// Imports the fixture through the real import and worker path; returns the activity id and its date.
async fn import(pool: &PgPool, who: &Runner) -> (String, String) {
    let bytes = include_bytes!("fixtures/runs/garmin_run.fit");
    let mut admission = None;
    for _ in 0..60 {
        match jobs::import_admission(pool).await {
            Ok(held) => {
                admission = Some(held);
                break;
            }
            // A decoder from another test binary may still hold the global import slot.
            Err(error) if error.code() == "IMPORT_BUSY" => {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await
            }
            Err(error) => panic!("{error:?}"),
        }
    }
    let admission = admission.expect("import slot stayed busy");
    let mut document = jobs::decode_import(
        pool,
        bytes,
        std::future::pending(),
        Some(admission.decoder_hold().unwrap()),
    )
    .await
    .unwrap();
    document.protect_cpu(&admission);
    let accepted = store::accept_spool(pool, who.id, bytes, document, admission.holder())
        .await
        .unwrap();
    drop(admission);
    let id = accepted.activity_id.to_string();
    drain(pool, who).await;
    let date = sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
        .bind(&id)
        .fetch_one(pool)
        .await
        .unwrap();
    (id, date)
}

async fn drain(pool: &PgPool, who: &Runner) {
    for _ in 0..200 {
        let pending: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM runs_jobs WHERE owner_id=$1 AND status IN ('queued','processing')",
        )
        .bind(who.id.to_string())
        .fetch_one(pool)
        .await
        .unwrap();
        if pending == 0 {
            return;
        }
        jobs::run_once(pool).await.unwrap();
    }
    panic!("jobs did not drain");
}

#[tokio::test]
async fn a_name_survives_reprocessing() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (id, date) = import(&pool, &me).await;
    set_type(&app, &pool, &me, &id, Some("Race")).await;
    named(&app, &me, &id, Some("Again")).await;
    let before = stored(&pool, &id).await;

    store::reprocess(&pool, me.id, Uuid::parse_str(&id).unwrap())
        .await
        .unwrap();
    drain(&pool, &me).await;

    assert_eq!(stored(&pool, &id).await, before);
    assert_eq!(shown_on(&app, &me, &date, &id).await, own("Again"));
}

#[tokio::test]
async fn a_name_is_shared_with_races_of_the_same_date_within_a_kilometre() {
    let (app, pool) = app().await;
    let at = spot();
    let (me, near, far) = (
        runner(&pool).await,
        runner(&pool).await,
        runner(&pool).await,
    );
    let mine = race(&app, &pool, &me, DATE, Some(at)).await;
    let other_date = race(&app, &pool, &me, "2026-03-16", Some(at)).await;
    let no_gps = race(&app, &pool, &me, DATE, None).await;
    let easy = seed(&pool, &me, DATE, Some(at)).await;
    set_type(&app, &pool, &me, &easy, Some("Easy")).await;

    let theirs = race(&app, &pool, &far, DATE, Some(north(at, 1.25))).await;
    named(&app, &far, &theirs, Some("Too far")).await;
    let unplaced = race(&app, &pool, &far, DATE, None).await;
    named(&app, &far, &unplaced, Some("Nowhere")).await;
    assert_eq!(shown(&app, &me, &mine).await, Value::Null);

    // This runner's Run Type comes from the matched Planned Workout, not from the run.
    let theirs = seed(&pool, &near, DATE, Some(north(at, 0.8))).await;
    sqlx::query("INSERT INTO planned_workouts(id,owner_id,date,kind,title,author,run_type_id,matched_run_activity_id,match_source) VALUES($1,$2,$3::date,'Run','Plan','User',$4,$5,'Manual')")
        .bind(Uuid::new_v4().to_string()).bind(near.id.to_string()).bind(DATE)
        .bind(type_id(&pool, &near, "Race").await).bind(&theirs)
        .execute(&pool).await.unwrap();
    assert_eq!(
        named(&app, &near, &theirs, Some("Bangsaen")).await,
        own("Bangsaen")
    );

    let (_, body) = send(
        &app,
        "GET",
        &format!("/api/v2/runs/summary?from={DATE}&to=2026-03-16"),
        &me,
        None,
    )
    .await;
    let name_of = |id: &str| {
        body["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == id)
            .unwrap()["raceName"]
            .clone()
    };
    assert_eq!(name_of(&mine), shared("Bangsaen"));
    for id in [&other_date, &no_gps, &easy] {
        assert_eq!(name_of(id), Value::Null);
    }
    let mut keys: Vec<String> = name_of(&mine)
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    keys.sort();
    assert_eq!(keys, ["name", "source"]);
    let text = body.to_string();
    for private in [near.id.to_string(), near.email(), theirs.clone()] {
        assert!(!text.contains(&private), "{private}");
    }

    // The viewer's own name wins, and clearing it brings the shared one back.
    assert_eq!(named(&app, &me, &mine, Some("My own")).await, own("My own"));
    assert_eq!(shown(&app, &me, &mine).await, own("My own"));
    let (status, reply) = put_name(&app, &me, &mine, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reply, json!({"raceName": shared("Bangsaen")}));
}

#[tokio::test]
async fn the_name_most_runners_gave_wins_then_the_earliest() {
    let (app, pool) = app().await;
    let at = spot();
    let me = runner(&pool).await;
    let mine = race(&app, &pool, &me, DATE, Some(at)).await;
    let name_as = async |who: &Runner, name: &str| {
        let id = race(&app, &pool, who, DATE, Some(at)).await;
        named(&app, who, &id, Some(name)).await;
    };

    let (keen, first, second) = (
        runner(&pool).await,
        runner(&pool).await,
        runner(&pool).await,
    );
    name_as(&keen, "Solo").await;
    name_as(&keen, "Solo").await;
    name_as(&keen, "Solo").await;
    name_as(&first, "Zebra").await;
    // One account counts once per name: the tie goes to the earlier one.
    assert_eq!(shown(&app, &me, &mine).await, shared("Solo"));
    name_as(&second, "Zebra").await;
    assert_eq!(shown(&app, &me, &mine).await, shared("Zebra"));

    let elsewhere = spot();
    let mine = race(&app, &pool, &me, DATE, Some(elsewhere)).await;
    for (who, name) in [(&first, "Yak"), (&second, "Ant")] {
        let id = race(&app, &pool, who, DATE, Some(elsewhere)).await;
        named(&app, who, &id, Some(name)).await;
    }
    assert_eq!(shown(&app, &me, &mine).await, shared("Yak"));
}

#[tokio::test]
async fn matches_do_not_chain_from_one_race_to_the_next() {
    let (app, pool) = app().await;
    let at = spot();
    let (a, b, c) = (
        runner(&pool).await,
        runner(&pool).await,
        runner(&pool).await,
    );
    let first = race(&app, &pool, &a, DATE, Some(at)).await;
    let middle = race(&app, &pool, &b, DATE, Some(north(at, 0.8))).await;
    let last = race(&app, &pool, &c, DATE, Some(north(at, 1.6))).await;
    named(&app, &c, &last, Some("Far end")).await;
    assert_eq!(shown(&app, &a, &first).await, Value::Null);
    assert_eq!(shown(&app, &b, &middle).await, shared("Far end"));
}

#[tokio::test]
async fn a_shared_name_goes_with_its_run_account_or_approval() {
    let (app, pool) = app().await;
    let at = spot();
    let me = runner(&pool).await;
    let mine = race(&app, &pool, &me, DATE, Some(at)).await;

    for ending in ["run", "account", "suspended"] {
        let donor = runner(&pool).await;
        let id = race(&app, &pool, &donor, DATE, Some(at)).await;
        named(&app, &donor, &id, Some(ending)).await;
        assert_eq!(shown(&app, &me, &mine).await, shared(ending));
        match ending {
            "run" => {
                let path = format!("/api/v2/runs/{id}");
                let (status, _) = send(&app, "DELETE", &path, &donor, None).await;
                assert_eq!(status, StatusCode::NO_CONTENT);
            }
            "account" => {
                let body = json!({"confirmEmail": donor.email()});
                let (status, _) =
                    send(&app, "DELETE", "/api/v1/auth/account", &donor, Some(body)).await;
                assert_eq!(status, StatusCode::NO_CONTENT);
            }
            _ => {
                sqlx::query("UPDATE users SET status='Suspended' WHERE id=$1")
                    .bind(donor.id.to_string())
                    .execute(&pool)
                    .await
                    .unwrap();
            }
        }
        assert_eq!(shown(&app, &me, &mine).await, Value::Null, "{ending}");
    }
}

#[tokio::test]
async fn the_run_detail_carries_the_same_name_and_nothing_about_its_giver() {
    let (app, pool) = app().await;
    let at = spot();
    let (me, donor) = (runner(&pool).await, runner(&pool).await);
    let mine = race(&app, &pool, &me, DATE, Some(at)).await;
    let easy = seed(&pool, &me, DATE, Some(at)).await;
    set_type(&app, &pool, &me, &easy, Some("Easy")).await;
    assert_eq!(detailed(&app, &me, &mine).await, Value::Null);

    let theirs = race(&app, &pool, &donor, DATE, Some(north(at, 0.3))).await;
    named(&app, &donor, &theirs, Some("Bangsaen")).await;
    assert_eq!(detailed(&app, &me, &mine).await, shared("Bangsaen"));
    assert_eq!(detailed(&app, &me, &easy).await, Value::Null);
    let (_, body) = send(&app, "GET", &format!("/api/v2/runs/{mine}"), &me, None).await;
    let text = body.to_string();
    for private in [donor.id.to_string(), donor.email(), theirs.clone()] {
        assert!(!text.contains(&private), "{private}");
    }

    named(&app, &me, &mine, Some("My own")).await;
    assert_eq!(detailed(&app, &me, &mine).await, own("My own"));
}

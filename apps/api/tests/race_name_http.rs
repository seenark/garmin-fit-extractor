//! The runner's own Race Name (ADR 0022): set, cleaned, shown before the event's name, and shown to nobody else.
mod race_support;

use axum::{Router, http::StatusCode};
use garmin_fit_extractor_api::runs::{jobs, store};
use race_support::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const DATE: &str = "2026-03-15";

async fn seed(pool: &PgPool, who: &Runner, date: &str) -> String {
    seed_run(pool, who, date, Some(spot()), 21_100.0, 7_200.0).await
}

async fn race(app: &Router, pool: &PgPool, who: &Runner) -> String {
    let activity = seed(pool, who, DATE).await;
    make_race(app, who, &activity).await;
    activity
}

async fn set_type(app: &Router, who: &Runner, activity: &str, name: Option<&str>) {
    let run_type = match name {
        Some(name) => {
            let (_, types) = send(app, "GET", "/api/v2/run-types", who, None).await;
            types["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|kind| kind["name"] == name)
                .unwrap()["id"]
                .clone()
        }
        None => Value::Null,
    };
    let path = format!("/api/v2/runs/{activity}/run-type");
    let (status, body) = send(app, "PUT", &path, who, Some(json!({"runTypeId": run_type}))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn put_name(
    app: &Router,
    who: &Runner,
    activity: &str,
    name: Option<&str>,
) -> (StatusCode, Value) {
    let path = format!("/api/v2/runs/{activity}/race-name");
    send(app, "PUT", &path, who, Some(json!({"raceName": name}))).await
}

/// Sets or clears a name that must be accepted; returns the effective one.
async fn named(app: &Router, who: &Runner, activity: &str, name: Option<&str>) -> Value {
    let (status, body) = put_name(app, who, activity, name).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["raceName"].clone()
}

/// `raceName` of the run detail and of the summary row, which must agree.
async fn shown_on(app: &Router, who: &Runner, date: &str, activity: &str) -> Value {
    let (status, detail) = send(app, "GET", &format!("/api/v2/runs/{activity}"), who, None).await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    let path = format!("/api/v2/runs/summary?from={date}&to={date}");
    let (status, body) = send(app, "GET", &path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let row = body["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == activity)
        .unwrap();
    assert_eq!(row["raceName"], detail["raceName"]);
    row["raceName"].clone()
}

async fn shown(app: &Router, who: &Runner, activity: &str) -> Value {
    shown_on(app, who, DATE, activity).await
}

fn own(name: &str) -> Value {
    json!({"name": name, "source": "own"})
}

#[tokio::test]
async fn a_name_is_set_normalised_replaced_and_cleared() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let id = race(&app, &pool, &me).await;
    assert_eq!(shown(&app, &me, &id).await, Value::Null);

    let set = named(&app, &me, &id, Some("  บางแสน \n\t  21 ")).await;
    assert_eq!(set, own("บางแสน 21"));
    assert_eq!(shown(&app, &me, &id).await, own("บางแสน 21"));
    assert_eq!(
        named(&app, &me, &id, Some("Bangsaen 21")).await,
        own("Bangsaen 21")
    );
    for empty in [None, Some(" \n ")] {
        named(&app, &me, &id, Some("x")).await;
        assert_eq!(named(&app, &me, &id, empty).await, Value::Null);
        assert_eq!(shown(&app, &me, &id).await, Value::Null);
    }
}

#[tokio::test]
async fn long_names_and_hidden_characters_are_refused() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let id = race(&app, &pool, &me).await;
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
        let path = format!("/api/v2/runs/{id}/race-name");
        let (status, reply) = send(&app, "PUT", &path, &me, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{reply}");
        assert_eq!(reply["error"]["code"], "INVALID_RACE_NAME");
    }
    assert_eq!(shown(&app, &me, &id).await, own(&sixty));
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
    let id = seed(&pool, &me, DATE).await;
    for run_type in [None, Some("Easy")] {
        set_type(&app, &me, &id, run_type).await;
        let (status, body) = put_name(&app, &me, &id, Some("x")).await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "NOT_A_RACE");
        assert_eq!(named(&app, &me, &id, None).await, Value::Null);
    }
    set_type(&app, &me, &id, Some("Race")).await;
    named(&app, &me, &id, Some("Mine")).await;
    for name in [Some("Theirs"), None] {
        let (status, _) = put_name(&app, &other, &id, name).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    for missing in [Uuid::new_v4().to_string(), "nope".to_owned()] {
        let (status, _) = put_name(&app, &me, &missing, Some("x")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{missing}");
    }
    assert_eq!(shown(&app, &me, &id).await, own("Mine"));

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
    let me = runner(&pool).await;
    let id = race(&app, &pool, &me).await;
    named(&app, &me, &id, Some("Kept")).await;

    set_type(&app, &me, &id, Some("Easy")).await;
    assert_eq!(shown(&app, &me, &id).await, Value::Null);
    set_type(&app, &me, &id, Some("Race")).await;
    assert_eq!(shown(&app, &me, &id).await, own("Kept"));
}

#[tokio::test]
async fn the_own_name_wins_over_the_event_and_reaches_no_other_runner() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    // A date no other test uses.
    let date = "2041-11-03";
    let event = add_event(&app, &me, event_body("Event Name", date, &[21_100])).await;
    let mut runs = Vec::new();
    for who in [&me, &other] {
        let activity = seed(&pool, who, date).await;
        let path = format!("/api/v2/runs/{activity}/race");
        let body = json!({"eventId": event["id"]});
        let (status, reply) = send(&app, "PUT", &path, who, Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{reply}");
        runs.push(activity);
    }
    let from_event = json!({"name": "Event Name", "source": "event"});
    assert_eq!(shown_on(&app, &me, date, &runs[0]).await, from_event);
    assert_eq!(
        named(&app, &me, &runs[0], Some("My own")).await,
        own("My own")
    );
    assert_eq!(shown_on(&app, &me, date, &runs[0]).await, own("My own"));
    assert_eq!(shown_on(&app, &other, date, &runs[1]).await, from_event);
    let path = format!("/api/v2/race-events/{}", event["id"].as_str().unwrap());
    let (_, page) = send(&app, "GET", &path, &other, None).await;
    assert!(!page.to_string().contains("My own"), "{page}");

    assert_eq!(named(&app, &me, &runs[0], None).await, from_event);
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
        // Another test's worker may hold this runner's job.
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("jobs did not drain");
}

#[tokio::test]
async fn a_name_and_a_confirmed_event_survive_reprocessing() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (id, date) = import(&pool, &me).await;
    set_type(&app, &me, &id, Some("Race")).await;
    let event = add_event(&app, &me, event_body("Reprocessed", &date, &[10_000])).await;
    let path = format!("/api/v2/runs/{id}/race");
    let body = json!({"eventId": event["id"]});
    let (status, reply) = send(&app, "PUT", &path, &me, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{reply}");
    named(&app, &me, &id, Some("Again")).await;

    store::reprocess(&pool, me.id, Uuid::parse_str(&id).unwrap())
        .await
        .unwrap();
    drain(&pool, &me).await;

    assert_eq!(shown_on(&app, &me, &date, &id).await, own("Again"));
    let (_, race) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(race["link"], "confirmed", "{race}");
    assert_eq!(race["event"]["id"], event["id"]);
}

#[tokio::test]
async fn a_turned_down_event_stays_down_through_reprocessing_and_a_plan_change() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (id, date) = import(&pool, &me).await;
    set_type(&app, &me, &id, Some("Race")).await;
    let event = add_event(&app, &me, event_body("Khung Kracha Dusk", &date, &[1_000])).await;
    let workout = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO planned_workouts(id,owner_id,date,kind,title,author,matched_run_activity_id,match_source) VALUES($1,$2,$3::date,'Run','Khung Kracha','User',$4,'Manual')")
        .bind(&workout).bind(me.id.to_string()).bind(&date).bind(&id)
        .execute(&pool).await.unwrap();
    let path = format!("/api/v2/runs/{id}/race");
    let (_, offered) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(
        offered["suggestions"][0]["event"]["id"], event["id"],
        "{offered}"
    );

    let body = json!({"eventId": event["id"]});
    let (status, reply) = send(&app, "PUT", &path, &me, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{reply}");
    let (status, reply) = send(&app, "DELETE", &path, &me, None).await;
    assert_eq!(status, StatusCode::OK, "{reply}");

    store::reprocess(&pool, me.id, Uuid::parse_str(&id).unwrap())
        .await
        .unwrap();
    drain(&pool, &me).await;
    sqlx::query("UPDATE planned_workouts SET title='Khung Kracha Dusk' WHERE id=$1")
        .bind(&workout)
        .execute(&pool)
        .await
        .unwrap();

    let (_, race) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(race["link"], Value::Null, "{race}");
    assert!(
        race["suggestions"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["event"]["id"] != event["id"]),
        "{race}"
    );
    assert_eq!(shown_on(&app, &me, &date, &id).await, Value::Null);
}

#[tokio::test]
async fn a_name_stored_before_the_race_library_is_gone_after_its_migration() {
    let (_, pool) = app().await;
    // A schema of its own with only what 0041 alters, as it was before.
    let mut conn = pool.acquire().await.unwrap().detach();
    let schema = format!("before_0041_{}", Uuid::new_v4().simple());
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "CREATE SCHEMA {schema}; SET search_path TO {schema};
         CREATE TABLE users (id TEXT PRIMARY KEY, privacy_version TEXT);
         CREATE TABLE runs_activities (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, race_name TEXT,
             race_name_set_at TIMESTAMPTZ, UNIQUE (id, owner_id),
             CONSTRAINT runs_activities_race_name_set CHECK ((race_name IS NULL) = (race_name_set_at IS NULL)));
         CREATE INDEX runs_activities_race_name_date_idx ON runs_activities(race_name);
         INSERT INTO runs_activities VALUES ('run', 'owner', 'Lent Name', now());"
    )))
    .execute(&mut conn)
    .await
    .unwrap();
    sqlx::raw_sql(include_str!("../migrations/0041_race_events.sql"))
        .execute(&mut conn)
        .await
        .unwrap();
    let names: Vec<Option<String>> = sqlx::query_scalar("SELECT race_name FROM runs_activities")
        .fetch_all(&mut conn)
        .await
        .unwrap();
    assert_eq!(names, [None]);
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
        .execute(&mut conn)
        .await
        .unwrap();
}

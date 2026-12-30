//! Race Entries and the owner's side of the Medal Cabinet, through the HTTP API.
mod race_support;

use axum::{Router, http::StatusCode};
use race_support::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

fn past() -> String {
    let n = Uuid::new_v4().as_u128();
    format!(
        "{}-{:02}-{:02}",
        2001 + n % 20,
        1 + (n >> 16) % 12,
        1 + (n >> 32) % 28
    )
}

async fn event(app: &Router, who: &Runner, date: &str, meters: &[i32]) -> Value {
    let name = format!("งาน {}", Uuid::new_v4().simple());
    add_event(app, who, event_body(&name, date, meters)).await
}

async fn ok(app: &Router, method: &str, path: &str, who: &Runner, body: Option<Value>) -> Value {
    let (status, answer) = send(app, method, path, who, body).await;
    assert!(status.is_success(), "{method} {path}: {status} {answer}");
    answer
}

async fn enter(app: &Router, who: &Runner, event: &Value, distance: usize, extra: Value) -> Value {
    let mut body =
        json!({"eventId": event["id"], "distanceId": event["distances"][distance]["id"]});
    for (key, value) in extra.as_object().unwrap() {
        body[key] = value.clone();
    }
    ok(app, "POST", "/api/v2/race-entries", who, Some(body)).await
}

/// A Race run of `meters` on `date`.
async fn race(
    app: &Router,
    pool: &PgPool,
    who: &Runner,
    date: &str,
    meters: f64,
    seconds: f64,
) -> String {
    let run = seed_run(pool, who, date, Some(spot()), meters, seconds).await;
    make_race(app, who, &run).await;
    run
}

async fn confirm(
    app: &Router,
    who: &Runner,
    run: &str,
    event: &Value,
    replace: bool,
) -> (StatusCode, Value) {
    let body = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"], "replace": replace});
    send(
        app,
        "PUT",
        &format!("/api/v2/runs/{run}/race"),
        who,
        Some(body),
    )
    .await
}

#[tokio::test]
async fn one_entry_per_event_that_a_confirmed_run_joins() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let date = past();
    let event = event(&app, &who, &date, &[21_100]).await;
    let entry = enter(&app, &who, &event, 0, json!({"bib": " 1234 "})).await;
    assert_eq!(
        (&entry["status"], &entry["bib"], &entry["raceDate"]),
        (&json!("planned"), &json!("1234"), &json!(date))
    );
    assert_eq!(
        (
            &entry["isPublic"],
            &entry["showBib"],
            &entry["showBeforeRace"]
        ),
        (&json!(true), &json!(false), &json!(false))
    );

    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/race-entries",
        &who,
        Some(json!({"eventId": event["id"]})),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (StatusCode::CONFLICT, &json!("RACE_ENTRY_EXISTS"))
    );

    // Short of the distance: the status is the runner's to say.
    let short = race(&app, &pool, &who, &date, 12_000.0, 4_000.0).await;
    let (status, body) = confirm(&app, &who, &short, &event, false).await;
    assert_eq!(
        (status, &body["entryId"]),
        (StatusCode::OK, &entry["id"]),
        "{body}"
    );
    let path = format!("/api/v2/race-entries/{}", entry["id"].as_str().unwrap());
    assert_eq!(
        ok(&app, "GET", &path, &who, None).await["status"],
        "planned"
    );

    let full = race(&app, &pool, &who, &date, 21_000.0, 7_200.0).await;
    let (status, body) = confirm(&app, &who, &full, &event, false).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (StatusCode::CONFLICT, &json!("RACE_ENTRY_HAS_RUN"))
    );
    let (status, body) = confirm(&app, &who, &full, &event, true).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let joined = ok(&app, "GET", &path, &who, None).await;
    assert_eq!(
        (
            &joined["activityId"],
            &joined["status"],
            &joined["bib"],
            &joined["timeSeconds"],
            &joined["timeSource"]
        ),
        (
            &json!(full),
            &json!("finished"),
            &json!("1234"),
            &json!(7200),
            &json!("watch")
        )
    );
    let mine = ok(&app, "GET", "/api/v2/race-entries", &who, None).await;
    assert_eq!(mine["entries"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn result_fields_are_optional_checked_and_private_to_their_owner() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let other = runner(&pool).await;
    let race = event(&app, &who, &past(), &[10_000]).await;
    let elsewhere = event(&app, &who, &past(), &[10_000]).await;
    let entry = enter(&app, &who, &race, 0, json!({})).await;
    let path = format!("/api/v2/race-entries/{}", entry["id"].as_str().unwrap());
    for bad in [
        json!({"status": "won"}),
        json!({"bib": "x".repeat(21)}),
        json!({"officialTimeSeconds": 0}),
        json!({"rankGender": 0}),
        json!({"distanceId": elsewhere["distances"][0]["id"]}),
        json!({"coverFileId": Uuid::new_v4()}),
        json!({"unknown": 1}),
    ] {
        let (status, body) = send(&app, "PATCH", &path, &who, Some(bad.clone())).await;
        assert_eq!(
            (status, &body["error"]["code"]),
            (StatusCode::BAD_REQUEST, &json!("INVALID_RACE_ENTRY")),
            "{bad}"
        );
    }
    let saved = ok(&app, "PATCH", &path, &who, Some(json!({"status": "dnf", "officialTimeSeconds": 3000, "rankOverall": 5, "rankGender": 3, "rankAgeGroup": 1}))).await;
    assert_eq!(
        (&saved["rankAgeGroup"], &saved["timeSource"]),
        (&json!(1), &json!("official"))
    );
    // Absent keeps, null clears.
    let cleared = ok(
        &app,
        "PATCH",
        &path,
        &who,
        Some(json!({"rankOverall": null})),
    )
    .await;
    assert_eq!(
        (&cleared["rankOverall"], &cleared["rankGender"]),
        (&Value::Null, &json!(3))
    );

    let missing = format!("/api/v2/race-entries/{}", Uuid::new_v4());
    for (method, body) in [
        ("GET", None),
        ("PATCH", Some(json!({"status": "dns"}))),
        ("DELETE", None),
    ] {
        let found = send(&app, method, &path, &other, body.clone()).await;
        assert_eq!(found.0, StatusCode::NOT_FOUND, "{method}");
        assert_eq!(
            found,
            send(&app, method, &missing, &other, body).await,
            "{method}"
        );
    }
    let theirs = ok(&app, "GET", "/api/v2/race-entries", &other, None).await;
    assert_eq!(theirs["entries"], json!([]));
}

#[tokio::test]
async fn an_entered_event_stands_out_in_the_calendar() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let date = past();
    let entered = event(&app, &who, &date, &[5_000]).await;
    let not_entered = event(&app, &who, &date, &[5_000]).await;
    enter(&app, &who, &entered, 0, json!({})).await;
    let day = ok(
        &app,
        "GET",
        &format!("/api/v2/race-events?from={date}&to={date}"),
        &who,
        None,
    )
    .await;
    let mine = |id: &Value| {
        day["events"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| &e["id"] == id)
            .unwrap()["mine"]
            .clone()
    };
    assert_eq!(
        (mine(&entered["id"]), mine(&not_entered["id"])),
        (json!(true), json!(false))
    );
}

#[tokio::test]
async fn deleting_the_run_or_the_entry_leaves_the_other() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let date = past();
    let event = event(&app, &who, &date, &[10_000]).await;
    let run = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    let (status, body) = confirm(&app, &who, &run, &event, false).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let path = format!("/api/v2/race-entries/{}", body["entryId"].as_str().unwrap());
    ok(
        &app,
        "PATCH",
        &path,
        &who,
        Some(json!({"officialTimeSeconds": 2990, "bib": "7"})),
    )
    .await;

    let (status, _) = send(&app, "DELETE", &format!("/api/v2/runs/{run}"), &who, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let kept = ok(&app, "GET", &path, &who, None).await;
    assert_eq!(
        (
            &kept["activityId"],
            &kept["status"],
            &kept["officialTimeSeconds"],
            &kept["bib"]
        ),
        (&Value::Null, &json!("finished"), &json!(2990), &json!("7"))
    );

    let second = race(&app, &pool, &who, &date, 10_000.0, 3_100.0).await;
    confirm(&app, &who, &second, &event, false).await;
    let (status, _) = send(&app, "DELETE", &path, &who, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    ok(&app, "GET", &format!("/api/v2/runs/{second}"), &who, None).await;
    assert_eq!(
        send(&app, "GET", &path, &who, None).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn deleting_the_account_removes_its_entries() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let other = runner(&pool).await;
    let event = event(&app, &other, &past(), &[10_000]).await;
    ok(
        &app,
        "PATCH",
        "/api/v2/race-cabinet",
        &who,
        Some(json!({"name": "Leaving"})),
    )
    .await;
    enter(&app, &who, &event, 0, json!({})).await;
    let page = format!("/api/v2/race-events/{}", event["id"].as_str().unwrap());
    assert_eq!(
        ok(&app, "GET", &page, &other, None).await["runners"][0]["name"],
        "Leaving"
    );
    let (status, body) = send(
        &app,
        "DELETE",
        "/api/v1/auth/account",
        &who,
        Some(json!({"confirmEmail": who.email()})),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        ok(&app, "GET", &page, &other, None).await["runners"],
        json!([])
    );
}

#[tokio::test]
async fn pbs_take_the_official_time_and_only_finishes() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let date = past();
    let official = event(&app, &who, &date, &[21_100]).await;
    let watch = event(&app, &who, &past(), &[21_000]).await;
    let unfinished = event(&app, &who, &past(), &[21_100]).await;
    let absent = event(&app, &who, &past(), &[42_195]).await;

    // The watch says 6000 s, the organiser 6500 s: 6500 counts.
    let run = race(&app, &pool, &who, &date, 21_200.0, 6_000.0).await;
    let (status, body) = confirm(&app, &who, &run, &official, false).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let first = body["entryId"].clone();
    let path = format!("/api/v2/race-entries/{}", first.as_str().unwrap());
    ok(
        &app,
        "PATCH",
        &path,
        &who,
        Some(json!({"officialTimeSeconds": 6500})),
    )
    .await;
    let second = enter(
        &app,
        &who,
        &watch,
        0,
        json!({"status": "finished", "officialTimeSeconds": 6400}),
    )
    .await;
    enter(
        &app,
        &who,
        &unfinished,
        0,
        json!({"status": "dnf", "officialTimeSeconds": 100}),
    )
    .await;
    enter(
        &app,
        &who,
        &absent,
        0,
        json!({"status": "dns", "officialTimeSeconds": 100}),
    )
    .await;

    let mine = ok(&app, "GET", "/api/v2/race-entries", &who, None).await;
    assert_eq!(
        mine["pbs"],
        json!([{"label": "HALF", "meters": 21_000, "timeSeconds": 6400, "entryId": second["id"]}])
    );
    let holders: Vec<&Value> = mine["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["isPb"] == true)
        .map(|e| &e["id"])
        .collect();
    assert_eq!(holders, [&second["id"]]);

    ok(
        &app,
        "PATCH",
        &format!("/api/v2/race-entries/{}", second["id"].as_str().unwrap()),
        &who,
        Some(json!({"status": "dnf"})),
    )
    .await;
    let mine = ok(&app, "GET", "/api/v2/race-entries", &who, None).await;
    assert_eq!(
        (&mine["pbs"][0]["entryId"], &mine["pbs"][0]["timeSeconds"]),
        (&first, &json!(6500))
    );
}

#[tokio::test]
async fn races_on_no_event_are_listed_until_confirmed() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let empty = ok(&app, "GET", "/api/v2/race-entries", &who, None).await;
    assert_eq!(
        (&empty["entries"], &empty["unlinkedRaces"], &empty["pbs"]),
        (&json!([]), &json!([]), &json!([]))
    );
    assert_eq!(empty["usage"]["bytes"], 0);
    assert_eq!(empty["cabinet"]["name"], Value::Null);

    let date = past();
    let run = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    seed_run(&pool, &who, &date, None, 5_000.0, 1_800.0).await; // not a Race
    let mine = ok(&app, "GET", "/api/v2/race-entries", &who, None).await;
    let listed = mine["unlinkedRaces"].as_array().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(
        (
            &listed[0]["activityId"],
            &listed[0]["localDate"],
            &listed[0]["distanceMeters"],
            &listed[0]["timerSeconds"]
        ),
        (&json!(run), &json!(date), &json!(10_000.0), &json!(3_000.0))
    );
    let event = event(&app, &who, &date, &[10_000]).await;
    let (status, body) = confirm(&app, &who, &run, &event, false).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mine = ok(&app, "GET", "/api/v2/race-entries", &who, None).await;
    assert_eq!(mine["unlinkedRaces"], json!([]));
}

async fn entries(app: &Router, who: &Runner) -> Vec<Value> {
    let mine = ok(app, "GET", "/api/v2/race-entries", who, None).await;
    mine["entries"].as_array().unwrap().clone()
}

async fn unlink(app: &Router, who: &Runner, run: &str) {
    ok(
        app,
        "DELETE",
        &format!("/api/v2/runs/{run}/race"),
        who,
        None,
    )
    .await;
}

#[tokio::test]
async fn correcting_a_wrong_choice_leaves_no_race_nobody_ran() {
    let (app, pool) = app().await;
    let (who, viewer) = (runner(&pool).await, runner(&pool).await);
    let cabinet = ok(
        &app,
        "PATCH",
        "/api/v2/race-cabinet",
        &who,
        Some(json!({"name": format!("ตู้ {}", Uuid::new_v4().simple())})),
    )
    .await;
    let theirs = format!("/api/v2/race-cabinets/{}", cabinet["id"].as_str().unwrap());
    let date = past();
    let wrong = event(&app, &who, &date, &[10_000]).await;
    let right = event(&app, &who, &date, &[10_000]).await;
    let run = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;

    confirm(&app, &who, &run, &wrong, false).await;
    confirm(&app, &who, &run, &right, false).await;
    let mine = entries(&app, &who).await;
    assert_eq!(mine.len(), 1, "{mine:?}");
    assert_eq!(mine[0]["event"]["id"], right["id"]);
    let seen = ok(&app, "GET", &theirs, &viewer, None).await;
    assert_eq!(seen["entries"].as_array().unwrap().len(), 1, "{seen}");

    unlink(&app, &who, &run).await;
    assert_eq!(entries(&app, &who).await, Vec::<Value>::new());
    let seen = ok(&app, "GET", &theirs, &viewer, None).await;
    assert_eq!(seen["entries"], json!([]), "{seen}");
}

#[tokio::test]
async fn unlinking_keeps_what_the_runner_made_or_said() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let date = past();

    // Entered beforehand: only the finish that confirming set is undone.
    let planned = event(&app, &who, &date, &[10_000]).await;
    let entry = enter(&app, &who, &planned, 0, json!({})).await;
    let run = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    confirm(&app, &who, &run, &planned, false).await;
    unlink(&app, &who, &run).await;
    let path = format!("/api/v2/race-entries/{}", entry["id"].as_str().unwrap());
    let kept = ok(&app, "GET", &path, &who, None).await;
    assert_eq!(
        (&kept["status"], &kept["activityId"]),
        (&json!("planned"), &Value::Null)
    );

    // A typed result is the runner's word, the finish with it.
    let typed = event(&app, &who, &date, &[10_000]).await;
    let run = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    let (_, link) = confirm(&app, &who, &run, &typed, false).await;
    let path = format!("/api/v2/race-entries/{}", link["entryId"].as_str().unwrap());
    let result = json!({"officialTimeSeconds": 2990});
    ok(&app, "PATCH", &path, &who, Some(result)).await;
    unlink(&app, &who, &run).await;
    let kept = ok(&app, "GET", &path, &who, None).await;
    assert_eq!(
        (&kept["status"], &kept["officialTimeSeconds"]),
        (&json!("finished"), &json!(2990))
    );

    // A BIB or a choice about who sees it keeps the entry, but it was not run.
    let hidden = event(&app, &who, &date, &[10_000]).await;
    let run = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    let (_, link) = confirm(&app, &who, &run, &hidden, false).await;
    let path = format!("/api/v2/race-entries/{}", link["entryId"].as_str().unwrap());
    ok(
        &app,
        "PATCH",
        &path,
        &who,
        Some(json!({"isPublic": false, "bib": "12"})),
    )
    .await;
    unlink(&app, &who, &run).await;
    assert_eq!(
        ok(&app, "GET", &path, &who, None).await["status"],
        "planned"
    );
}

#[tokio::test]
async fn a_replaced_run_keeps_the_entry_and_a_deleted_run_keeps_the_finish() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let date = past();
    let event = event(&app, &who, &date, &[10_000]).await;
    let full = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    let short = race(&app, &pool, &who, &date, 4_000.0, 1_500.0).await;
    let (_, link) = confirm(&app, &who, &full, &event, false).await;
    let path = format!("/api/v2/race-entries/{}", link["entryId"].as_str().unwrap());
    // Sending what is stored says nothing new.
    ok(
        &app,
        "PATCH",
        &path,
        &who,
        Some(json!({"status": "finished"})),
    )
    .await;

    let (status, body) = confirm(&app, &who, &short, &event, true).await;
    assert_eq!(
        (status, &body["entryId"]),
        (StatusCode::OK, &link["entryId"])
    );
    assert_eq!(
        ok(&app, "GET", &path, &who, None).await["status"],
        "planned"
    );
    unlink(&app, &who, &short).await;
    assert_eq!(
        send(&app, "GET", &path, &who, None).await.0,
        StatusCode::NOT_FOUND
    );

    let again = race(&app, &pool, &who, &date, 10_000.0, 3_000.0).await;
    confirm(&app, &who, &again, &event, false).await;
    delete_run(&app, &pool, &who, &again).await;
    let mine = entries(&app, &who).await;
    assert_eq!(mine.len(), 1, "{mine:?}");
    assert_eq!(
        (&mine[0]["status"], &mine[0]["activityId"]),
        (&json!("finished"), &Value::Null)
    );
}

#[tokio::test]
async fn a_race_not_yet_run_cannot_be_finished() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let event = event(&app, &who, "2099-06-01", &[10_000]).await;
    let body = json!({"eventId": event["id"], "status": "finished"});
    let (status, answer) = send(&app, "POST", "/api/v2/race-entries", &who, Some(body)).await;
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::CONFLICT, &json!("RACE_NOT_YET"))
    );
    let entry = enter(&app, &who, &event, 0, json!({})).await;
    let path = format!("/api/v2/race-entries/{}", entry["id"].as_str().unwrap());
    let (status, answer) = send(&app, "PATCH", &path, &who, Some(json!({"status": "dnf"}))).await;
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::CONFLICT, &json!("RACE_NOT_YET"))
    );
    let dns = ok(&app, "PATCH", &path, &who, Some(json!({"status": "dns"}))).await;
    assert_eq!(dns["status"], "dns");
}

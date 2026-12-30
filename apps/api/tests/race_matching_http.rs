//! Matching runs to Race Events, as a client sees it (ADR 0022). Every test uses its own random date,
//! so no test meets another's events.
mod race_support;

use axum::{Router, http::StatusCode};
use chrono::{Days, NaiveDate};
use race_support::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

/// Inland of Bang Saen, in Chon Buri (TH-20), the province of `event_body`.
const BANGSAEN: (f64, f64) = (13.2850, 100.9300);
const TOKYO: (f64, f64) = (35.6812, 139.7671);
const HALF: f64 = 21_100.0;

fn day() -> NaiveDate {
    let offset = (Uuid::new_v4().as_u128() % 250_000) as u64;
    NaiveDate::from_ymd_opt(2100, 1, 1).unwrap() + Days::new(offset)
}

fn north(from: (f64, f64), km: f64) -> (f64, f64) {
    (from.0 + km / 111.195, from.1)
}

fn pinned(mut body: Value, at: (f64, f64)) -> Value {
    body["pin"] = json!({"lat": at.0, "lon": at.1});
    body
}

fn id(value: &Value) -> String {
    value["id"].as_str().unwrap().to_owned()
}

async fn run(pool: &PgPool, who: &Runner, date: &str, start: Option<(f64, f64)>, m: f64) -> String {
    seed_run(pool, who, date, start, m, 7_200.0).await
}

async fn race_run(
    app: &Router,
    pool: &PgPool,
    who: &Runner,
    date: &str,
    start: Option<(f64, f64)>,
    m: f64,
) -> String {
    let activity = run(pool, who, date, start, m).await;
    make_race(app, who, &activity).await;
    activity
}

async fn shown(app: &Router, who: &Runner, activity: &str) -> Value {
    let path = format!("/api/v2/runs/{activity}/race");
    let (status, body) = send(app, "GET", &path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn confirm(app: &Router, who: &Runner, activity: &str, event: &Value) -> Value {
    let path = format!("/api/v2/runs/{activity}/race");
    let body = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"]});
    let (status, answer) = send(app, "PUT", &path, who, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    answer
}

async fn turn_down(app: &Router, who: &Runner, activity: &str) -> Value {
    let path = format!("/api/v2/runs/{activity}/race");
    let (status, body) = send(app, "DELETE", &path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn detail(app: &Router, who: &Runner, activity: &str) -> Value {
    let (status, body) = send(app, "GET", &format!("/api/v2/runs/{activity}"), who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn row(app: &Router, who: &Runner, date: &str, activity: &str) -> Value {
    let path = format!("/api/v2/runs/summary?from={date}&to={date}");
    let (status, body) = send(app, "GET", &path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == activity)
        .unwrap()
        .clone()
}

fn chosen(race: &Value, event: &Value) -> bool {
    race["link"] == "auto" && race["event"]["id"] == event["id"]
}

/// Ids of the suggested events, in order, after checking that nothing was chosen.
fn suggested(race: &Value) -> Vec<String> {
    assert_eq!(race["link"], Value::Null, "{race}");
    assert_eq!(race["event"], Value::Null, "{race}");
    race["suggestions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| id(&s["event"]))
        .collect()
}

#[tokio::test]
async fn strong_evidence_chooses_the_event_and_names_the_race_without_entering_it() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (date, at) = (day().to_string(), spot());
    let body = pinned(event_body("Chosen Run", &date, &[10_000, 21_100]), at);
    let event = add_event(&app, &me, body).await;
    let half = event["distances"][1]["id"].clone();
    // About 21.3 km, as watches record a half.
    let activity = race_run(&app, &pool, &me, &date, Some(north(at, 0.4)), 21_340.0).await;

    let race = shown(&app, &me, &activity).await;
    assert!(chosen(&race, &event), "{race}");
    assert_eq!(race["distanceId"], half);
    assert_eq!(race["entryId"], Value::Null);
    assert_eq!(
        race["raceName"],
        json!({"name": "Chosen Run", "source": "event"})
    );
    let linked = json!({"id": event["id"], "distanceMeters": 21_100, "link": "auto"});
    for answer in [
        detail(&app, &me, &activity).await,
        row(&app, &me, &date, &activity).await,
    ] {
        assert_eq!(answer["raceName"], race["raceName"], "{answer}");
        assert_eq!(answer["raceEvent"], linked, "{answer}");
    }

    // The other distance of the same event.
    let ten = race_run(&app, &pool, &me, &date, Some(at), 10_100.0).await;
    let race = shown(&app, &me, &ten).await;
    assert_eq!(race["distanceId"], event["distances"][0]["id"], "{race}");

    let other = runner(&pool).await;
    let path = format!("/api/v2/race-events/{}", id(&event));
    let (_, mine) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(mine["entry"], Value::Null, "{mine}");
    let (_, theirs) = send(&app, "GET", &path, &other, None).await;
    assert_eq!(theirs["runners"], json!([]), "{theirs}");
    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v2/runs/{activity}/race"),
        &other,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn weak_evidence_only_suggests_with_fixed_reasons() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let date = day();
    let on = date.to_string();
    // Known only by province: never chosen.
    let placed = add_event(&app, &me, event_body("Province Run", &on, &[21_100])).await;
    let activity = race_run(&app, &pool, &me, &on, Some(BANGSAEN), HALF).await;
    let race = shown(&app, &me, &activity).await;
    assert_eq!(suggested(&race), [id(&placed)]);
    assert_eq!(
        race["suggestions"][0]["reasons"],
        json!(["วันตรงกัน", "ระยะใกล้เคียง", "จังหวัดเดียวกัน"])
    );
    assert_eq!(race["raceName"], Value::Null);
    let answer = detail(&app, &me, &activity).await;
    assert_eq!(answer["raceName"], Value::Null);
    assert_eq!(answer["raceEvent"], Value::Null);

    // A run without GPS is never chosen for, even with a pinned event.
    let date = day().to_string();
    let at = spot();
    let event = add_event(
        &app,
        &me,
        pinned(event_body("No GPS Run", &date, &[21_100]), at),
    )
    .await;
    let blind = race_run(&app, &pool, &me, &date, None, HALF).await;
    assert_eq!(suggested(&shown(&app, &me, &blind).await), [id(&event)]);

    // A runner who did not finish still gets the event offered.
    let stopped = race_run(&app, &pool, &me, &date, Some(at), 5_000.0).await;
    let race = shown(&app, &me, &stopped).await;
    assert_eq!(suggested(&race), [id(&event)]);
    assert_eq!(
        race["suggestions"][0]["distanceId"],
        event["distances"][0]["id"]
    );
}

#[tokio::test]
async fn the_date_may_be_a_day_off_only_as_a_suggestion() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (date, at) = (day(), spot());
    let on = date.to_string();
    let mut body = pinned(event_body("Midnight Run", &on, &[21_100]), at);
    body["distances"][0]["startDate"] = json!(on);
    body["distances"][0]["startTime"] = json!("00:00");
    let event = add_event(&app, &me, body).await;

    let at_midnight = race_run(&app, &pool, &me, &on, Some(at), HALF).await;
    assert!(chosen(&shown(&app, &me, &at_midnight).await, &event));
    let before = (date - Days::new(1)).to_string();
    let early = race_run(&app, &pool, &me, &before, Some(at), HALF).await;
    assert_eq!(suggested(&shown(&app, &me, &early).await), [id(&event)]);
    let long_before = (date - Days::new(2)).to_string();
    let unrelated = race_run(&app, &pool, &me, &long_before, Some(at), HALF).await;
    assert!(suggested(&shown(&app, &me, &unrelated).await).is_empty());
}

#[tokio::test]
async fn an_event_abroad_needs_a_start_to_be_found_and_trail_allows_more_distance() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let date = day().to_string();
    let mut body = event_body("Tokyo Run", &date, &[21_100]);
    body["province"] = Value::Null;
    body["country"] = json!("Japan");
    body["city"] = json!("Tokyo");
    let event = add_event(&app, &me, pinned(body, TOKYO)).await;
    let activity = race_run(&app, &pool, &me, &date, Some(TOKYO), HALF).await;
    assert!(chosen(&shown(&app, &me, &activity).await, &event));

    for (surface, strong) in [("road", false), ("trail", true)] {
        let (date, at) = (day().to_string(), spot());
        let mut body = pinned(event_body("Surface Run", &date, &[20_000]), at);
        body["surface"] = json!(surface);
        let event = add_event(&app, &me, body).await;
        let activity = race_run(&app, &pool, &me, &date, Some(at), 21_600.0).await;
        let race = shown(&app, &me, &activity).await;
        assert_eq!(chosen(&race, &event), strong, "{surface} {race}");
    }
}

#[tokio::test]
async fn two_events_that_both_qualify_are_offered_and_the_plan_title_ranks_them() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (date, at) = (day().to_string(), spot());
    let plain = add_event(
        &app,
        &me,
        pinned(event_body("Pattaya Night Run", &date, &[21_100]), at),
    )
    .await;
    let titled = add_event(
        &app,
        &me,
        pinned(event_body("บางแสน21 Half Marathon", &date, &[21_100]), at),
    )
    .await;
    let activity = race_run(&app, &pool, &me, &date, Some(at), HALF).await;
    let untitled = suggested(&shown(&app, &me, &activity).await);
    assert_eq!(untitled.len(), 2);

    sqlx::query("INSERT INTO planned_workouts(id,owner_id,date,kind,title,author,matched_run_activity_id,match_source) VALUES($1,$2,$3::date,'Run','บางแสน 21','User',$4,'Manual')")
        .bind(Uuid::new_v4().to_string()).bind(me.id.to_string()).bind(&date).bind(&activity)
        .execute(&pool).await.unwrap();
    let race = shown(&app, &me, &activity).await;
    assert_eq!(suggested(&race), [id(&titled), id(&plain)]);
    let reasons = race["suggestions"][0]["reasons"].as_array().unwrap();
    assert!(reasons.contains(&json!("ชื่อตรงกับแผนซ้อม")), "{race}");
    assert_eq!(detail(&app, &me, &activity).await["raceName"], Value::Null);
}

#[tokio::test]
async fn a_run_that_is_not_a_race_is_asked_about_and_changes_only_on_yes() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (date, at) = (day().to_string(), spot());
    let event = add_event(
        &app,
        &me,
        pinned(event_body("Asked Run", &date, &[21_100]), at),
    )
    .await;
    let activity = run(&pool, &me, &date, Some(at), HALF).await;

    let race = shown(&app, &me, &activity).await;
    assert_eq!(race["question"]["event"]["id"], event["id"], "{race}");
    assert_eq!(race["question"]["distanceId"], event["distances"][0]["id"]);
    assert_eq!(race["link"], Value::Null);
    assert_eq!(race["raceName"], Value::Null);
    let before = detail(&app, &me, &activity).await;
    assert_eq!(before["raceEvent"], Value::Null);
    assert_eq!(before["runType"], Value::Null);

    let race = confirm(&app, &me, &activity, &event).await;
    assert_eq!(race["link"], "confirmed");
    assert!(race["entryId"].is_string(), "{race}");
    assert_eq!(
        race["raceName"],
        json!({"name": "Asked Run", "source": "event"})
    );
    assert_eq!(detail(&app, &me, &activity).await["runType"], "Race");

    // Turning the question down ends it without touching the Run Type.
    let other = run(&pool, &me, &date, Some(at), HALF).await;
    let race = turn_down(&app, &me, &other).await;
    assert_eq!(race["question"], Value::Null, "{race}");
    assert_eq!(detail(&app, &me, &other).await["runType"], Value::Null);
    assert_eq!(shown(&app, &me, &other).await["question"], Value::Null);
}

#[tokio::test]
async fn a_rejection_outlives_run_type_and_event_changes() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (date, at) = (day().to_string(), spot());
    let event = add_event(
        &app,
        &me,
        pinned(event_body("Rejected Run", &date, &[21_100]), at),
    )
    .await;
    let activity = race_run(&app, &pool, &me, &date, Some(at), HALF).await;
    assert!(chosen(&shown(&app, &me, &activity).await, &event));
    let race = turn_down(&app, &me, &activity).await;
    assert!(suggested(&race).is_empty(), "{race}");

    let path = format!("/api/v2/runs/{activity}/run-type");
    let (status, _) = send(&app, "PUT", &path, &me, Some(json!({"runTypeId": null}))).await;
    assert_eq!(status, StatusCode::OK);
    make_race(&app, &me, &activity).await;
    let path = format!("/api/v2/race-events/{}", id(&event));
    let edit = json!({"version": event["version"], "name": "Renamed Run"});
    let (status, body) = send(&app, "PATCH", &path, &me, Some(edit)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(suggested(&shown(&app, &me, &activity).await).is_empty());
    assert_eq!(detail(&app, &me, &activity).await["raceName"], Value::Null);
}

#[tokio::test]
async fn the_runner_confirms_moves_replaces_and_unlinks() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    let (date, at) = (day().to_string(), spot());
    let first = add_event(&app, &me, event_body("First Event", &date, &[21_100])).await;
    let second = add_event(&app, &me, event_body("Second Event", &date, &[21_100])).await;
    let (status, entry) = send(
        &app,
        "POST",
        "/api/v2/race-entries",
        &me,
        Some(json!({"eventId": first["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{entry}");

    let activity = race_run(&app, &pool, &me, &date, Some(at), HALF).await;
    let race = confirm(&app, &me, &activity, &first).await;
    assert_eq!(race["entryId"], entry["id"], "joins the entry already made");
    assert_eq!(race["distanceId"], first["distances"][0]["id"]);

    // A second run of the same event needs the runner's say-so.
    let again = race_run(&app, &pool, &me, &date, Some(at), HALF).await;
    let path = format!("/api/v2/runs/{again}/race");
    let mut body = json!({"eventId": first["id"]});
    let (status, reply) = send(&app, "PUT", &path, &me, Some(body.clone())).await;
    assert_eq!(status, StatusCode::CONFLICT, "{reply}");
    assert_eq!(reply["error"]["code"], "RACE_ENTRY_HAS_RUN");
    body["replace"] = json!(true);
    let (status, reply) = send(&app, "PUT", &path, &me, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{reply}");
    assert_eq!(shown(&app, &me, &activity).await["link"], Value::Null);

    let moved = confirm(&app, &me, &again, &second).await;
    assert_eq!(moved["event"]["id"], second["id"]);
    let row = row(&app, &me, &date, &again).await;
    assert_eq!(row["raceName"]["name"], "Second Event");
    assert_eq!(row["raceEvent"]["link"], "confirmed");

    let race = turn_down(&app, &me, &again).await;
    assert_eq!(race["link"], Value::Null, "{race}");
    assert_eq!(detail(&app, &me, &again).await["raceEvent"], Value::Null);

    // Nobody else's run, and no deleted one.
    let link = json!({"eventId": first["id"]});
    for method in ["PUT", "DELETE"] {
        let body = (method == "PUT").then(|| link.clone());
        let (status, _) = send(&app, method, &path, &other, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method}");
    }
    delete_run(&app, &pool, &me, &again).await;
    let (status, _) = send(&app, "PUT", &path, &me, Some(link)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, reply) = send(&app, "PUT", &path, &me, Some(json!({"event": 1}))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{reply}");
    assert_eq!(reply["error"]["code"], "INVALID_RACE_MATCH");
}

#[tokio::test]
async fn confirmed_runs_teach_the_start_and_their_median_beats_a_wrong_pin() {
    let (app, pool) = app().await;
    let (teacher, later) = (runner(&pool).await, runner(&pool).await);
    let (date, truth) = (day().to_string(), spot());
    let wrong = (north(truth, 10.0).0, truth.1 + 0.02);
    let body = pinned(event_body("Learned Run", &date, &[21_100]), wrong);
    let event = add_event(&app, &teacher, body).await;
    let mine = race_run(&app, &pool, &later, &date, Some(truth), HALF).await;
    let at_pin = race_run(&app, &pool, &later, &date, Some(wrong), HALF).await;
    assert!(!chosen(&shown(&app, &later, &mine).await, &event));

    // An automatic choice teaches nothing.
    assert!(chosen(&shown(&app, &later, &at_pin).await, &event));
    assert!(!chosen(&shown(&app, &later, &mine).await, &event));

    for start in [truth, north(truth, 0.1), north(truth, 30.0)] {
        let teacher = runner(&pool).await;
        let activity = race_run(&app, &pool, &teacher, &date, Some(start), HALF).await;
        confirm(&app, &teacher, &activity, &event).await;
    }
    let race = shown(&app, &later, &mine).await;
    assert!(chosen(&race, &event), "{race}");
    assert!(!chosen(&shown(&app, &later, &at_pin).await, &event));

    // Nothing answered carries the learned start: the only place in an event is its pin.
    let event_path = format!("/api/v2/race-events/{}", id(&event));
    let (_, page) = send(&app, "GET", &event_path, &later, None).await;
    let pin = json!({"lat": wrong.0, "lon": wrong.1});
    assert_eq!(race["event"]["pin"], pin);
    assert_eq!(page["event"]["pin"], pin);
    for answer in [&race, &page] {
        for learned in [truth.0, north(truth, 0.1).0, truth.1] {
            assert!(!holds_number(answer, learned), "{answer}");
        }
    }
}

/// Whether any number in the answer is within about ten metres of this latitude or longitude.
fn holds_number(value: &Value, degrees: f64) -> bool {
    match value {
        Value::Number(n) => n.as_f64().is_some_and(|n| (n - degrees).abs() < 0.0001),
        Value::Array(items) => items.iter().any(|v| holds_number(v, degrees)),
        Value::Object(fields) => fields.values().any(|v| holds_number(v, degrees)),
        _ => false,
    }
}

#[tokio::test]
async fn a_learned_start_stops_with_its_link_run_account_or_standing() {
    let (app, pool) = app().await;
    let later = runner(&pool).await;
    for ending in ["unlink", "delete", "account", "suspended", "policy"] {
        let donor = runner(&pool).await;
        let (date, at) = (day().to_string(), spot());
        let event = add_event(&app, &later, event_body(ending, &date, &[21_100])).await;
        // Province events are never chosen, so a choice here comes from the learned start alone.
        let theirs = race_run(&app, &pool, &donor, &date, Some(at), HALF).await;
        confirm(&app, &donor, &theirs, &event).await;
        let mine = race_run(&app, &pool, &later, &date, Some(at), HALF).await;
        assert!(
            chosen(&shown(&app, &later, &mine).await, &event),
            "{ending}"
        );

        match ending {
            "unlink" => {
                turn_down(&app, &donor, &theirs).await;
            }
            "delete" => {
                let path = format!("/api/v2/runs/{theirs}");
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
                let change = if ending == "suspended" {
                    "UPDATE users SET status='Suspended' WHERE id=$1"
                } else {
                    "UPDATE users SET privacy_version='2000-01-01' WHERE id=$1"
                };
                sqlx::query(change)
                    .bind(donor.id.to_string())
                    .execute(&pool)
                    .await
                    .unwrap();
            }
        }
        let race = shown(&app, &later, &mine).await;
        assert!(!chosen(&race, &event), "{ending} {race}");
    }

    let tester = test_account(&pool).await;
    let (date, at) = (day().to_string(), spot());
    let event = add_event(&app, &later, event_body("Tester", &date, &[21_100])).await;
    let theirs = race_run(&app, &pool, &tester, &date, Some(at), HALF).await;
    confirm(&app, &tester, &theirs, &event).await;
    let mine = race_run(&app, &pool, &later, &date, Some(at), HALF).await;
    assert!(!chosen(&shown(&app, &later, &mine).await, &event));
}

#[tokio::test]
async fn the_calendar_lists_entered_events_then_the_provinces_run_most() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let yesterday = (chrono::Utc::now() - chrono::TimeDelta::days(1))
        .date_naive()
        .to_string();
    // Chiang Mai.
    run(&pool, &me, &yesterday, Some((18.7883, 98.9853)), HALF).await;
    let date = day().to_string();
    let other = add_event(&app, &me, event_body("A Elsewhere", &date, &[10_000])).await;
    let mut body = event_body("B Near", &date, &[10_000]);
    body["province"] = json!("TH-50");
    let near = add_event(&app, &me, body).await;
    let entered = add_event(&app, &me, event_body("C Entered", &date, &[10_000])).await;
    let (status, entry) = send(
        &app,
        "POST",
        "/api/v2/race-entries",
        &me,
        Some(json!({"eventId": entered["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{entry}");

    let path = format!("/api/v2/race-events?from={date}&to={date}");
    let (status, body) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let order: Vec<String> = body["events"].as_array().unwrap().iter().map(id).collect();
    assert_eq!(order, [id(&entered), id(&near), id(&other)]);
}

#[tokio::test]
async fn two_moves_of_one_run_take_turns() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let date = day().to_string();
    let first = add_event(&app, &me, event_body("Left Event", &date, &[21_100])).await;
    let second = add_event(&app, &me, event_body("Right Event", &date, &[21_100])).await;
    // Without GPS both are offered by their date, unless turned down.
    let activity = race_run(&app, &pool, &me, &date, None, HALF).await;
    confirm(&app, &me, &activity, &first).await;

    // The move to the second event is held up there, and the runner unlinks meanwhile.
    let mut held = pool.begin().await.unwrap();
    sqlx::query("SELECT 1 FROM race_events WHERE id=$1 FOR UPDATE")
        .bind(id(&second))
        .execute(&mut *held)
        .await
        .unwrap();
    let moving = confirm(&app, &me, &activity, &second);
    tokio::pin!(moving);
    let wait = std::time::Duration::from_millis(500);
    assert!(tokio::time::timeout(wait, &mut moving).await.is_err());
    let unlinking = turn_down(&app, &me, &activity);
    tokio::pin!(unlinking);
    assert!(tokio::time::timeout(wait, &mut unlinking).await.is_err());
    held.commit().await.unwrap();
    let (_, race) = tokio::join!(moving, unlinking);

    // The unlink came second, so it is the second event the runner turned down.
    assert_eq!(suggested(&race), [id(&first)]);
}

#[tokio::test]
async fn runs_months_apart_in_one_list_each_get_the_event_of_their_day() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (first, at) = (day(), spot());
    let last = first + Days::new(200);
    let mut expected = Vec::new();
    for date in [first.to_string(), last.to_string()] {
        let body = pinned(event_body("Far Apart", &date, &[21_100]), at);
        let event = add_event(&app, &me, body).await;
        let activity = race_run(&app, &pool, &me, &date, Some(at), HALF).await;
        expected.push((activity, id(&event)));
    }
    let path = format!("/api/v2/runs/summary?from={first}&to={last}");
    let (status, body) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for (activity, event) in expected {
        let row = body["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == activity)
            .unwrap();
        assert_eq!(row["raceEvent"]["id"], event, "{row}");
    }
}

#[tokio::test]
async fn another_province_is_suggested_within_30_km_and_three_events_at_most() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (date, at) = (day().to_string(), spot());
    // Chiang Mai, where no `spot` lies.
    let away = |km: f64| {
        let mut body = pinned(event_body("Over There", &date, &[21_100]), north(at, km));
        body["province"] = json!("TH-50");
        body
    };
    let within = add_event(&app, &me, away(29.0)).await;
    add_event(&app, &me, away(31.0)).await;
    let activity = race_run(&app, &pool, &me, &date, Some(at), HALF).await;
    assert_eq!(suggested(&shown(&app, &me, &activity).await), [id(&within)]);

    let mut nearest = Vec::new();
    for km in [5.0, 10.0, 15.0] {
        nearest.push(id(&add_event(&app, &me, away(km)).await));
    }
    assert_eq!(suggested(&shown(&app, &me, &activity).await), nearest);
}

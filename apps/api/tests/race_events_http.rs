mod race_support;

use axum::{Router, http::StatusCode};
use chrono::{Days, NaiveDate, Utc};
use garmin_fit_extractor_api::races::events;
use race_support::{
    Runner, add_event, app, event_body, make_editor, runner, seed_run, send, test_account,
};
use serde_json::{Value, json};
use std::time::Duration;
use uuid::Uuid;

/// A future date no other test is likely to use, so calendars and similar events hold only this test's rows.
fn some_day() -> NaiveDate {
    let offset = (Uuid::new_v4().as_u128() % 2_000_000) as u64;
    NaiveDate::from_ymd_opt(2100, 1, 1).unwrap() + Days::new(offset)
}

fn tag() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_owned()
}

fn id(event: &Value) -> &str {
    event["id"].as_str().unwrap()
}

fn path(event: &Value) -> String {
    format!("/api/v2/race-events/{}", id(event))
}

async fn page(app: &Router, who: &Runner, event: &Value) -> Value {
    let (status, page) = send(app, "GET", &path(event), who, None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    page
}

async fn calendar(app: &Router, who: &Runner, day: &str) -> Vec<Value> {
    let url = format!("/api/v2/race-events?from={day}&to={day}");
    let (status, body) = send(app, "GET", &url, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["events"].as_array().unwrap().clone()
}

async fn enter(app: &Router, who: &Runner, event: &Value, distance: usize) {
    let body = json!({"eventId": id(event), "distanceId": event["distances"][distance]["id"]});
    let (status, entry) = send(app, "POST", "/api/v2/race-entries", who, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{entry}");
}

async fn rename(app: &Router, who: &Runner, event: &Value, name: &str) -> (StatusCode, Value) {
    let body = json!({"version": event["version"], "name": name});
    send(app, "PATCH", &path(event), who, Some(body)).await
}

fn assert_error(answer: (StatusCode, Value), status: StatusCode, code: &str) {
    assert_eq!(answer.0, status, "{}", answer.1);
    assert_eq!(answer.1["error"]["code"], code, "{}", answer.1);
}

#[tokio::test]
async fn an_added_event_reaches_every_runner_without_naming_who_added_it() {
    let (app, pool) = app().await;
    let (adder, other) = (runner(&pool).await, runner(&pool).await);
    let day = some_day();
    let (first, last) = (day.to_string(), (day + Days::new(1)).to_string());
    let event = add_event(
        &app,
        &adder,
        json!({
            "name": "  Bangsaen   Trail ",
            "firstDate": first,
            "lastDate": last,
            "province": "TH-20",
            "venue": "หาดบางแสน",
            "pin": {"lat": 13.28, "lon": 100.92},
            "surface": "trail",
            "link": "https://example.test/race",
            "distances": [
                {"meters": 50000, "name": "Ultra", "startDate": first, "startTime": "23:30"},
                {"meters": 10000, "startDate": last, "startTime": "06:00"},
            ],
        }),
    )
    .await;
    assert_eq!(event["name"], "Bangsaen Trail");

    let seen = page(&app, &other, &event).await;
    assert_eq!(seen["event"], event);
    assert_eq!(seen["event"]["venue"], "หาดบางแสน");
    assert_eq!(seen["event"]["pin"], json!({"lat": 13.28, "lon": 100.92}));
    assert_eq!(seen["event"]["surface"], "trail");
    assert_eq!(seen["event"]["link"], "https://example.test/race");
    assert_eq!(seen["event"]["distances"][0]["name"], "Ultra");
    assert_eq!(seen["event"]["distances"][0]["startTime"], "23:30");
    assert_eq!(seen["canEditDirectly"], false);
    assert_eq!(page(&app, &adder, &event).await["canEditDirectly"], true);
    // Both days of the event are on the calendar.
    for day in [&first, &last] {
        let listed = calendar(&app, &other, day).await;
        assert!(listed.iter().any(|e| e["id"] == event["id"]), "{listed:?}");
        let text = format!("{seen}{listed:?}");
        assert!(!text.contains(&adder.id.to_string()), "{text}");
        assert!(!text.contains(&adder.email()), "{text}");
    }
}

#[tokio::test]
async fn events_are_searched_by_part_of_a_thai_name() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let tag = tag();
    let day = some_day().to_string();
    let name = format!("วิ่งชมเมือง{tag}บางแสน");
    let event = add_event(&app, &who, event_body(&name, &day, &[10000])).await;
    let url = format!(
        "/api/v2/race-events/search?q={}&around={day}",
        url::form_urlencoded::byte_serialize(format!("เมือง{tag}บาง").as_bytes())
            .collect::<String>()
    );
    let (status, found) = send(&app, "GET", &url, &who, None).await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(found["events"], json!([event]));
}

#[tokio::test]
async fn an_event_that_breaks_a_rule_is_refused() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let cases = [
        ("name", json!(" "), "INVALID_RACE_EVENT_NAME"),
        ("name", json!("ก".repeat(101)), "INVALID_RACE_EVENT_NAME"),
        ("lastDate", json!("2030-03-31"), "INVALID_RACE_EVENT_DATES"),
        ("lastDate", json!("2030-04-15"), "INVALID_RACE_EVENT_DATES"),
        ("province", json!(null), "INVALID_RACE_EVENT_PLACE"),
        ("province", json!("TH-00"), "INVALID_RACE_EVENT_PLACE"),
        ("country", json!("Japan"), "INVALID_RACE_EVENT_PLACE"),
        ("distances", json!([]), "INVALID_RACE_DISTANCES"),
        (
            "distances",
            json!(vec![json!({"meters": 10000}); 11]),
            "INVALID_RACE_DISTANCES",
        ),
        (
            "distances",
            json!([{"meters": 499}]),
            "INVALID_RACE_DISTANCES",
        ),
        (
            "distances",
            json!([{"meters": 500001}]),
            "INVALID_RACE_DISTANCES",
        ),
        ("link", json!("javascript:alert(1)"), "INVALID_RACE_LINK"),
        (
            "link",
            json!("ftp://example.test/race"),
            "INVALID_RACE_LINK",
        ),
        ("addedBy", json!("x"), "INVALID_RACE_EVENT"),
    ];
    for (field, value, code) in cases {
        let mut body = event_body("Refused", "2030-04-01", &[10000]);
        body[field] = value;
        let answer = send(&app, "POST", "/api/v2/race-events", &who, Some(body)).await;
        assert_error(answer, StatusCode::BAD_REQUEST, code);
    }
    // The limits themselves are accepted, as is a race abroad over 14 days.
    let mut body = event_body(&"ก".repeat(100), "2030-04-01", &[500, 500000]);
    body["lastDate"] = json!("2030-04-14");
    body["province"] = json!(null);
    body["country"] = json!("Japan");
    body["city"] = json!("Tokyo");
    add_event(&app, &who, body).await;
}

#[tokio::test]
async fn the_test_accounts_events_stay_with_it() {
    let (app, pool) = app().await;
    let (test, other) = (test_account(&pool).await, runner(&pool).await);
    make_editor(&pool, &other).await;
    let day = some_day().to_string();
    let event = add_event(&app, &test, event_body("Made up", &day, &[10000])).await;
    assert_eq!(calendar(&app, &test, &day).await.len(), 1);
    assert!(calendar(&app, &other, &day).await.is_empty());
    let answer = send(&app, "GET", &path(&event), &other, None).await;
    assert_error(answer, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (_, found) = send(
        &app,
        "POST",
        "/api/v2/race-events/similar",
        &other,
        Some(event_body("Made up", &day, &[10000])),
    )
    .await;
    assert_eq!(found["events"], json!([]));

    let real = add_event(&app, &other, event_body("Real", &day, &[10000])).await;
    let answer = rename(&app, &test, &real, "Changed").await;
    assert_error(answer, StatusCode::FORBIDDEN, "TEST_ACCOUNT_LIMITED");
}

#[tokio::test]
async fn the_adder_changes_an_event_directly_only_while_nobody_else_entered() {
    let (app, pool) = app().await;
    let (adder, other) = (runner(&pool).await, runner(&pool).await);
    let day = some_day().to_string();
    let event = add_event(&app, &adder, event_body("Mine", &day, &[10000])).await;

    let (status, answer) = rename(&app, &other, &event, "Theirs").await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["result"], "proposed");
    let (_, answer) = send(&app, "DELETE", &path(&event), &other, None).await;
    assert_eq!(answer["result"], "proposed");
    let seen = page(&app, &other, &event).await;
    assert_eq!(seen["event"], event);
    assert_eq!(seen["proposal"]["kind"], "delete");
    assert_eq!(seen["proposal"]["status"], "pending");

    // The adder's own entry does not take the right away.
    enter(&app, &adder, &event, 0).await;
    let (_, answer) = rename(&app, &adder, &event, "Mine, fixed").await;
    assert_eq!(answer["result"], "applied", "{answer}");
    assert_eq!(answer["event"]["name"], "Mine, fixed");
    let event = answer["event"].clone();

    enter(&app, &other, &event, 0).await;
    assert_eq!(page(&app, &adder, &event).await["canEditDirectly"], false);
    let (_, answer) = rename(&app, &adder, &event, "Too late").await;
    assert_eq!(answer["result"], "proposed", "{answer}");
    let (status, answer) = send(&app, "DELETE", &path(&event), &adder, None).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["result"], "proposed");
    assert_eq!(page(&app, &adder, &event).await["event"], event);
}

#[tokio::test]
async fn an_unused_event_is_deleted_by_its_adder() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let day = some_day().to_string();
    let event = add_event(&app, &who, event_body("Short-lived", &day, &[10000])).await;
    let (status, answer) = send(&app, "DELETE", &path(&event), &who, None).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer, json!({"result": "deleted"}));
    let answer = send(&app, "GET", &path(&event), &who, None).await;
    assert_error(answer, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn an_edit_waits_for_an_entry_being_made_at_the_same_moment() {
    let (app, pool) = app().await;
    let (adder, other) = (runner(&pool).await, runner(&pool).await);
    let day = some_day().to_string();
    let event = add_event(&app, &adder, event_body("Contested", &day, &[10000])).await;

    // The other runner's entry, written as every writer does it, but not committed yet.
    let mut entering = pool.begin().await.unwrap();
    events::lock(&mut entering, &[id(&event)]).await.unwrap();
    sqlx::query("INSERT INTO race_entries(id,owner_id,event_id) VALUES($1,$2,$3)")
        .bind(Uuid::new_v4().to_string())
        .bind(other.id.to_string())
        .bind(id(&event))
        .execute(&mut *entering)
        .await
        .unwrap();

    let edit = rename(&app, &adder, &event, "Moved");
    tokio::pin!(edit);
    assert!(
        tokio::time::timeout(Duration::from_millis(500), &mut edit)
            .await
            .is_err(),
        "the edit did not wait for the entry"
    );
    entering.commit().await.unwrap();
    let (status, answer) = edit.await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["result"], "proposed");
    assert_eq!(
        page(&app, &adder, &event).await["event"]["name"],
        "Contested"
    );
}

#[tokio::test]
async fn what_race_entries_use_cannot_be_removed() {
    let (app, pool) = app().await;
    let (editor, other) = (runner(&pool).await, runner(&pool).await);
    make_editor(&pool, &editor).await;
    let day = some_day().to_string();
    let event = add_event(
        &app,
        &other,
        event_body("Entered", &day, &[5000, 10000, 21100]),
    )
    .await;
    enter(&app, &other, &event, 1).await;

    let without = |remove: usize| {
        let mut distances = event["distances"].as_array().unwrap().clone();
        distances.remove(remove);
        json!({"version": event["version"], "distances": distances})
    };
    let answer = send(&app, "PATCH", &path(&event), &editor, Some(without(1))).await;
    assert_error(answer, StatusCode::CONFLICT, "RACE_DISTANCE_IN_USE");
    let answer = send(&app, "DELETE", &path(&event), &editor, None).await;
    assert_error(answer, StatusCode::CONFLICT, "RACE_EVENT_IN_USE");

    let (status, answer) = send(&app, "PATCH", &path(&event), &editor, Some(without(0))).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(
        answer["event"]["distances"],
        json!([event["distances"][1], event["distances"][2]])
    );
}

#[tokio::test]
async fn the_test_accounts_entry_holds_nothing_back() {
    let (app, pool) = app().await;
    let (who, tester) = (runner(&pool).await, test_account(&pool).await);
    let day = some_day().to_string();
    let event = add_event(&app, &who, event_body("Tried out", &day, &[5000, 10000])).await;
    let body = json!({"eventId": id(&event), "distanceId": event["distances"][1]["id"]});
    let (status, entry) = send(&app, "POST", "/api/v2/race-entries", &tester, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{entry}");
    let entry = format!("/api/v2/race-entries/{}", id(&entry));

    let edit = json!({"version": event["version"], "distances": [event["distances"][0]]});
    let (status, answer) = send(&app, "PATCH", &path(&event), &who, Some(edit)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["result"], "applied");
    let (_, theirs) = send(&app, "GET", &entry, &tester, None).await;
    assert_eq!(theirs["distance"], Value::Null, "{theirs}");

    let (status, answer) = send(&app, "DELETE", &path(&event), &who, None).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer, json!({"result": "deleted"}));
    let answer = send(&app, "GET", &entry, &tester, None).await;
    assert_error(answer, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn a_write_that_read_an_old_version_is_refused() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let day = some_day().to_string();
    let event = add_event(&app, &who, event_body("First", &day, &[10000])).await;
    let (status, answer) = rename(&app, &who, &event, "Second").await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let answer = rename(&app, &who, &event, "Third").await;
    assert_error(answer, StatusCode::CONFLICT, "RACE_EVENT_CHANGED");
    assert_eq!(page(&app, &who, &event).await["event"]["name"], "Second");
}

#[tokio::test]
async fn deleting_the_adders_account_keeps_the_event() {
    let (app, pool) = app().await;
    let (adder, other) = (runner(&pool).await, runner(&pool).await);
    let day = some_day().to_string();
    let event = add_event(&app, &adder, event_body("Stays", &day, &[10000])).await;
    let (status, body) = send(
        &app,
        "DELETE",
        "/api/v1/auth/account",
        &adder,
        Some(json!({"confirmEmail": adder.email()})),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(page(&app, &other, &event).await["event"], event);
    make_editor(&pool, &other).await;
    let review = format!("/api/v2/race-moderation/events/{}", id(&event));
    let (status, review) = send(&app, "GET", &review, &other, None).await;
    assert_eq!(status, StatusCode::OK, "{review}");
    assert_eq!(review["adder"], Value::Null, "{review}");
}

#[tokio::test]
async fn similar_events_are_those_nearby_in_time_with_the_province_or_the_name() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let day = some_day();
    let on = |days: u64| (day + Days::new(days)).to_string();
    let abroad = |name: &str, date: &str| {
        let mut body = event_body(name, date, &[10000]);
        body["province"] = json!(null);
        body["country"] = json!("Japan");
        body["city"] = json!("Tokyo");
        body
    };
    let same_province = add_event(&app, &who, event_body("Khao Yai Trail", &on(1), &[10000])).await;
    let same_name = add_event(&app, &who, abroad("Bangsaen21 Half Marathon", &on(0))).await;
    add_event(&app, &who, abroad("Kyoto Night Run", &on(0))).await;
    add_event(
        &app,
        &who,
        event_body("Bangsaen 21 Half Marathon", &on(3), &[21100]),
    )
    .await;

    let new = event_body("Bangsaen 21 half marathon", &on(0), &[21100]);
    let (status, found) = send(
        &app,
        "POST",
        "/api/v2/race-events/similar",
        &who,
        Some(new.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(found["events"], json!([same_name, same_province]));
    // A warning, never a refusal.
    add_event(&app, &who, new).await;
}

#[tokio::test]
async fn the_calendar_puts_entered_events_first_then_those_where_the_runner_runs() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let today = Utc::now().date_naive().to_string();
    // Pattaya, in Chon Buri (TH-20).
    seed_run(&pool, &who, &today, Some((12.93, 100.88)), 5000.0, 1800.0).await;
    let day = some_day().to_string();
    let elsewhere = |name: &str| {
        let mut body = event_body(name, &day, &[10000]);
        body["province"] = json!("TH-50");
        body
    };
    add_event(&app, &who, elsewhere("A far")).await;
    add_event(&app, &who, event_body("B near", &day, &[10000])).await;
    let entered = add_event(&app, &who, elsewhere("C entered")).await;
    enter(&app, &who, &entered, 0).await;

    let listed: Vec<_> = calendar(&app, &who, &day)
        .await
        .iter()
        .map(|e| (e["name"].clone(), e["mine"].clone(), e["near"].clone()))
        .collect();
    assert_eq!(
        listed,
        [
            (json!("C entered"), json!(true), json!(false)),
            (json!("B near"), json!(false), json!(true)),
            (json!("A far"), json!(false), json!(false)),
        ]
    );
}

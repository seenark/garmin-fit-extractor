mod race_support;

use axum::{
    Router,
    body::{Body, to_bytes},
    extract::ConnectInfo,
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    admin::{AdminConfig, hash_password},
    app::{AppState, Services, router_with},
    auth::AuthState,
    races::files::{Limits, RaceFiles},
};
use object_store::memory::InMemory;
use race_support::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const PASSWORD: &str = "correct horse battery staple";
const PNG: &[u8] = b"\x89\x50\x4e\x47\x0d\x0a\x1a\x0a\x00\x00\x00\x0d\x49\x48\x44\x52\x00\x00\x00\x02\x00\x00\x00\x02\x08\x02\x00\x00\x00\xfd\xd4\x9a\x73\x00\x00\x00\x0f\x49\x44\x41\x54\x78\x9c\x63\x68\x00\x03\x06\x05\x30\x00\x00\x22\x2e\x03\xc1\x22\x60\x09\x43\x00\x00\x00\x00\x49\x45\x4e\x44\xae\x42\x60\x82";

/// The app with the Admin configured and race files in memory.
async fn admin_app() -> (Router, PgPool, String) {
    let (_, pool) = app().await;
    let admin = AdminConfig::new("owner".into(), hash_password(PASSWORD).unwrap()).unwrap();
    let app = router_with(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None).with_admin(Some(admin))),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
        Services {
            race_files: RaceFiles::new(Arc::new(InMemory::new()), Limits::default()),
            ..Default::default()
        },
    );
    // The lockout table is shared by every test in the database: a fresh client address each.
    let n = Uuid::new_v4().as_u128();
    let ip = format!("10.{}.{}.{}", n as u8, (n >> 8) as u8, (n >> 16) as u8);
    let mut login = Request::post("/api/admin/login")
        .header("sec-fetch-site", "same-origin")
        .header("cf-connecting-ip", ip)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"username": "owner", "password": PASSWORD}).to_string(),
        ))
        .unwrap();
    login
        .extensions_mut()
        .insert(ConnectInfo("127.0.0.1:4000".parse::<SocketAddr>().unwrap()));
    let response = app.clone().oneshot(login).await.unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    let set = response.headers()[header::SET_COOKIE].to_str().unwrap();
    let cookie = set.split(';').next().unwrap().to_owned();
    (app, pool, cookie)
}

async fn request(app: &Router, request: Request<Body>) -> (StatusCode, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 10 * 1024 * 1024)
        .await
        .unwrap();
    (status, bytes.to_vec())
}

async fn admin(
    app: &Router,
    cookie: &str,
    method: &str,
    path: &str,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, cookie)
        .header("sec-fetch-site", "same-origin");
    if payload.is_some() {
        builder = builder.header(header::CONTENT_TYPE, "application/json");
    }
    let body = Body::from(payload.map(|p| p.to_string()).unwrap_or_default());
    let (status, bytes) = request(app, builder.body(body).unwrap()).await;
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// One `file` part, as a runner (session) or the Admin (cookie) uploads it.
async fn upload(app: &Router, path: &str, cookie: &str, name: &str, bytes: &[u8]) -> Value {
    let mut body = format!(
        "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(b"\r\n--x--\r\n");
    let builder = Request::post(path)
        .header(header::COOKIE, cookie)
        .header("sec-fetch-site", "same-origin")
        .header(header::CONTENT_TYPE, "multipart/form-data; boundary=x");
    let (status, answer) = request(app, builder.body(Body::from(body)).unwrap()).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "{}",
        String::from_utf8_lossy(&answer)
    );
    serde_json::from_slice(&answer).unwrap()
}

/// A past day that other tests are unlikely to use.
fn day() -> String {
    let n = Uuid::new_v4().as_u128();
    format!(
        "{}-{:02}-{:02}",
        1980 + n % 40,
        1 + (n >> 16) % 12,
        1 + (n >> 32) % 28
    )
}

fn name() -> String {
    format!("Race {}", Uuid::new_v4().simple())
}

fn id(value: &Value) -> &str {
    value["id"].as_str().unwrap()
}

async fn ok(app: &Router, method: &str, path: &str, who: &Runner, body: Option<Value>) -> Value {
    let (status, answer) = send(app, method, path, who, body).await;
    assert!(status.is_success(), "{method} {path}: {status} {answer}");
    answer
}

async fn event(app: &Router, who: &Runner, event: &str) -> Value {
    ok(
        app,
        "GET",
        &format!("/api/v2/race-events/{event}"),
        who,
        None,
    )
    .await
}

async fn patch(app: &Router, who: &Runner, id: &str, mut changes: Value) -> Value {
    changes["version"] = event(app, who, id).await["event"]["version"].clone();
    let path = format!("/api/v2/race-events/{id}");
    ok(app, "PATCH", &path, who, Some(changes)).await
}

async fn enter(app: &Router, who: &Runner, event: &Value, more: Value) -> Value {
    let mut body = more;
    body["eventId"] = event["id"].clone();
    body["distanceId"] = event["distances"][0]["id"].clone();
    ok(app, "POST", "/api/v2/race-entries", who, Some(body)).await
}

/// The queued proposals on one event.
async fn queued(app: &Router, editor: &Runner, event: &str) -> Vec<Value> {
    let queue = ok(
        app,
        "GET",
        "/api/v2/race-moderation/proposals",
        editor,
        None,
    )
    .await;
    queue["proposals"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|proposal| proposal["event"]["id"] == event)
        .cloned()
        .collect()
}

async fn decide(
    app: &Router,
    editor: &Runner,
    proposal: &Value,
    decision: &str,
) -> (StatusCode, Value) {
    let path = format!("/api/v2/race-moderation/proposals/{}", id(proposal));
    send(
        app,
        "POST",
        &path,
        editor,
        Some(json!({"decision": decision})),
    )
    .await
}

async fn merge(app: &Router, editor: &Runner, from: &str, into: &str) -> Value {
    let path = format!("/api/v2/race-moderation/events/{from}/merge");
    ok(app, "POST", &path, editor, Some(json!({"into": into}))).await
}

async fn editor(app: &Router, pool: &PgPool) -> Runner {
    let who = runner(pool).await;
    make_editor(pool, &who).await;
    // The role is read from the account, not from the session.
    let (status, _) = send(app, "GET", "/api/v2/race-moderation/proposals", &who, None).await;
    assert_eq!(status, StatusCode::OK);
    who
}

#[tokio::test]
async fn a_runner_is_refused_on_every_moderation_route() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let added = add_event(&app, &who, event_body(&name(), &day(), &[10000])).await;
    let base = "/api/v2/race-moderation";
    let at = format!("{base}/events/{}", id(&added));
    for (method, path, body) in [
        ("GET", format!("{base}/proposals"), None),
        (
            "POST",
            format!("{base}/proposals/x"),
            Some(json!({"decision": "approve"})),
        ),
        ("GET", format!("{base}/events"), None),
        ("GET", at.clone(), None),
        (
            "POST",
            format!("{at}/hidden"),
            Some(json!({"hidden": true})),
        ),
        ("POST", format!("{at}/merge"), Some(json!({"into": "x"}))),
        (
            "POST",
            format!("{at}/restore"),
            Some(json!({"historyId": "x"})),
        ),
    ] {
        let (status, answer) = send(&app, method, &path, &who, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {answer}");
        assert_eq!(
            answer["error"]["code"], "NOT_RACE_EDITOR",
            "{method} {path}"
        );
    }
}

#[tokio::test]
async fn only_the_admin_grants_the_role_and_removal_works_on_the_next_request() {
    let (app, pool, cookie) = admin_app().await;
    let who = runner(&pool).await;
    let other = runner(&pool).await;
    let grant = |user: &Runner| format!("/api/admin/races/users/{}/race-editor", user.id);
    let queue = "/api/v2/race-moderation/proposals";

    let (status, user) = admin(
        &app,
        &cookie,
        "PUT",
        &grant(&who),
        Some(json!({"raceEditor": true})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{user}");
    assert_eq!(user["raceEditor"], true);
    ok(&app, "GET", queue, &who, None).await;

    // A Race Editor has a runner session only: no role granting, no accounts.
    let session = format!("garmin_fit_session={}", who.token);
    for (method, path, body) in [
        ("PUT", grant(&other), Some(json!({"raceEditor": true}))),
        ("GET", "/api/admin/users".to_owned(), None),
        (
            "POST",
            format!("/api/admin/users/{}/suspend", other.id),
            None,
        ),
    ] {
        let (status, _) = admin(&app, &session, method, &path, body).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {path}");
    }

    let (status, list) = admin(&app, &cookie, "GET", "/api/admin/users", None).await;
    assert_eq!(status, StatusCode::OK);
    let listed = |user: &Runner| {
        list["users"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == user.id.to_string())
            .unwrap()["raceEditor"]
            .clone()
    };
    assert_eq!(listed(&who), true);
    assert_eq!(listed(&other), false);

    let (status, _) = admin(
        &app,
        &cookie,
        "PUT",
        &grant(&who),
        Some(json!({"raceEditor": false})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, answer) = send(&app, "GET", queue, &who, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(answer["error"]["code"], "NOT_RACE_EDITOR");

    let (_, audit) = admin(&app, &cookie, "GET", "/api/admin/audit?limit=200", None).await;
    let changes: Vec<(&str, &str)> = audit["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["userId"] == who.id.to_string())
        .map(|row| {
            (
                row["fromStatus"].as_str().unwrap(),
                row["toStatus"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        changes,
        [
            ("RaceEditor:on", "RaceEditor:off"),
            ("RaceEditor:off", "RaceEditor:on"),
        ]
    );
}

#[tokio::test]
async fn a_proposal_changes_nothing_until_a_race_editor_approves_it() {
    let (app, pool) = app().await;
    let (adder, entrant) = (runner(&pool).await, runner(&pool).await);
    let editor = editor(&app, &pool).await;
    let title = name();
    let added = add_event(&app, &adder, event_body(&title, &day(), &[10000])).await;
    let event_id = id(&added);
    enter(&app, &entrant, &added, json!({})).await;

    let first = patch(&app, &adder, event_id, json!({"venue": "Pier"})).await;
    assert_eq!(first["result"], "proposed", "{first}");
    let second = patch(&app, &adder, event_id, json!({"venue": "Beach"})).await;
    assert_eq!(second["result"], "proposed");
    assert_eq!(
        event(&app, &entrant, event_id).await["event"]["venue"],
        Value::Null
    );

    let queue = queued(&app, &editor, event_id).await;
    assert_eq!(queue.len(), 1, "a new proposal replaces the pending one");
    assert_eq!(queue[0]["proposer"]["email"], adder.email());
    assert_eq!(
        queue[0]["changes"],
        json!({"venue": {"from": null, "to": "Beach"}})
    );

    // Another change made meanwhile survives the approval.
    let link = "https://example.test/race";
    assert_eq!(
        patch(&app, &editor, event_id, json!({"link": link})).await["result"],
        "applied"
    );
    let (status, answer) = decide(&app, &editor, &queue[0], "approve").await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    let page = event(&app, &adder, event_id).await;
    assert_eq!(page["event"]["venue"], "Beach");
    assert_eq!(page["event"]["link"], link);
    assert_eq!(page["proposal"]["status"], "approved");

    patch(&app, &adder, event_id, json!({"venue": "Hall"})).await;
    let queue = queued(&app, &editor, event_id).await;
    let (status, _) = decide(&app, &editor, &queue[0], "reject").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let page = event(&app, &adder, event_id).await;
    assert_eq!(page["event"]["venue"], "Beach");
    assert_eq!(page["proposal"]["status"], "rejected");
    let (status, answer) = decide(&app, &editor, &queue[0], "approve").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(answer["error"]["code"], "RACE_PROPOSAL_DECIDED");
}

#[tokio::test]
async fn approving_after_the_event_was_deleted_says_so() {
    let (app, pool) = app().await;
    let (adder, other) = (runner(&pool).await, runner(&pool).await);
    let editor = editor(&app, &pool).await;
    let added = add_event(&app, &adder, event_body(&name(), &day(), &[10000])).await;
    let event_id = id(&added);
    patch(&app, &other, event_id, json!({"venue": "Pier"})).await;
    let queue = queued(&app, &editor, event_id).await;
    let path = format!("/api/v2/race-events/{event_id}");
    assert_eq!(
        ok(&app, "DELETE", &path, &adder, None).await["result"],
        "deleted"
    );
    let (status, answer) = decide(&app, &editor, &queue[0], "approve").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(answer["error"]["code"], "RACE_PROPOSAL_NOT_FOUND");
}

#[tokio::test]
async fn a_hidden_event_stays_visible_only_to_those_who_entered_it() {
    let (app, pool) = app().await;
    let (entrant, stranger) = (runner(&pool).await, runner(&pool).await);
    let editor = editor(&app, &pool).await;
    let (title, date, spot) = (name(), day(), spot());
    let mut body = event_body(&title, &date, &[10000]);
    body["pin"] = json!({"lat": spot.0, "lon": spot.1});
    let added = add_event(&app, &entrant, body).await;
    let event_id = id(&added);
    enter(&app, &entrant, &added, json!({})).await;
    let run = seed_run(&pool, &stranger, &date, Some(spot), 10000.0, 3600.0).await;
    make_race(&app, &stranger, &run).await;
    let race = format!("/api/v2/runs/{run}/race");
    assert_eq!(
        ok(&app, "GET", &race, &stranger, None).await["event"]["id"],
        event_id
    );

    let hidden = format!("/api/v2/race-moderation/events/{event_id}/hidden");
    ok(
        &app,
        "POST",
        &hidden,
        &editor,
        Some(json!({"hidden": true})),
    )
    .await;

    let calendar = format!("/api/v2/race-events?from={date}&to={date}");
    let search = format!("/api/v2/race-events/search?q={}", &title[5..]);
    let shows = |answer: Value| {
        answer["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["id"] == event_id)
    };
    assert!(!shows(ok(&app, "GET", &calendar, &stranger, None).await));
    assert!(!shows(ok(&app, "GET", &search, &stranger, None).await));
    assert!(!shows(ok(&app, "GET", &search, &entrant, None).await));
    let path = format!("/api/v2/race-events/{event_id}");
    assert_eq!(
        send(&app, "GET", &path, &stranger, None).await.0,
        StatusCode::NOT_FOUND
    );
    let after = ok(&app, "GET", &race, &stranger, None).await;
    assert_eq!(after["event"], Value::Null, "{after}");
    assert_eq!(after["suggestions"], json!([]));
    assert!(shows(ok(&app, "GET", &calendar, &entrant, None).await));
    event(&app, &entrant, event_id).await;

    let listed = format!("/api/v2/race-moderation/events?hidden=1&q={}", &title[5..]);
    assert!(shows(ok(&app, "GET", &listed, &editor, None).await));
    ok(
        &app,
        "POST",
        &hidden,
        &editor,
        Some(json!({"hidden": false})),
    )
    .await;
    assert!(shows(ok(&app, "GET", &search, &stranger, None).await));
}

#[tokio::test]
async fn an_earlier_version_can_be_restored_and_the_restore_is_recorded() {
    let (app, pool) = app().await;
    let adder = runner(&pool).await;
    let editor = editor(&app, &pool).await;
    let (title, date) = (name(), day());
    let added = add_event(&app, &adder, event_body(&title, &date, &[10000])).await;
    let event_id = id(&added);
    patch(
        &app,
        &adder,
        event_id,
        json!({"name": name(), "venue": "Pier"}),
    )
    .await;

    let path = format!("/api/v2/race-moderation/events/{event_id}");
    let review = ok(&app, "GET", &path, &editor, None).await;
    assert_eq!(review["adder"]["email"], adder.email());
    let history = review["history"].as_array().unwrap();
    assert_eq!(history[0]["action"], "edited");
    assert_eq!(history[1]["action"], "added");
    assert_eq!(history[1]["actor"]["email"], adder.email());
    assert!(history[1]["at"].is_string());

    let restore = format!("{path}/restore");
    let restored = ok(
        &app,
        "POST",
        &restore,
        &editor,
        Some(json!({"historyId": history[1]["id"]})),
    )
    .await;
    assert_eq!(restored["event"]["name"], title);
    assert_eq!(restored["event"]["venue"], Value::Null);
    let review = ok(&app, "GET", &path, &editor, None).await;
    assert_eq!(review["history"][0]["action"], "reverted");
    assert_eq!(review["history"][0]["actor"]["email"], editor.email());
    assert_eq!(review["history"].as_array().unwrap().len(), 3);

    let other = add_event(&app, &adder, event_body(&name(), &date, &[10000])).await;
    let foreign = format!("/api/v2/race-moderation/events/{}/restore", id(&other));
    let (status, answer) = send(
        &app,
        "POST",
        &foreign,
        &editor,
        Some(json!({"historyId": history[1]["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(answer["error"]["code"], "RACE_HISTORY_NOT_FOUND");
}

#[tokio::test]
async fn merging_combines_entries_and_files_and_old_links_follow_the_chain() {
    let (app, pool, _) = admin_app().await;
    let (both, lone) = (runner(&pool).await, runner(&pool).await);
    let editor = editor(&app, &pool).await;
    let date = day();
    let add = |meters: &'static [i32]| event_body(&name(), &date, meters);
    let loser = add_event(&app, &both, add(&[10000, 21100])).await;
    let survivor = add_event(&app, &both, add(&[10000])).await;
    let last = add_event(&app, &both, add(&[10000])).await;

    let lose = enter(
        &app,
        &both,
        &loser,
        json!({"officialTimeSeconds": 3600, "bib": "12"}),
    )
    .await;
    let keep = enter(&app, &both, &survivor, json!({"officialTimeSeconds": 3500})).await;
    let session = format!("garmin_fit_session={}", both.token);
    for entry in [&lose, &keep] {
        let files = format!("/api/v2/race-entries/{}/files", id(entry));
        upload(&app, &files, &session, "doc.pdf", b"%PDF-1.4\n%%EOF\n").await;
    }
    // A confirmed run on the distance the survivor does not have.
    let run = seed_run(&pool, &lone, &date, None, 21100.0, 7200.0).await;
    make_race(&app, &lone, &run).await;
    let race = format!("/api/v2/runs/{run}/race");
    let choice = json!({"eventId": loser["id"], "distanceId": loser["distances"][1]["id"]});
    ok(&app, "PUT", &race, &lone, Some(choice)).await;

    let merged = merge(&app, &editor, id(&loser), id(&survivor)).await;
    assert_eq!(merged["event"]["id"], survivor["id"]);
    assert_eq!(merged["conflicts"], 1, "only the official time differs");

    let mine = ok(&app, "GET", "/api/v2/race-entries", &both, None).await;
    let entries = mine["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["event"]["id"], survivor["id"]);
    assert_eq!(entries[0]["officialTimeSeconds"], 3500);
    assert_eq!(entries[0]["bib"], "12");
    assert_eq!(entries[0]["files"].as_array().unwrap().len(), 2);
    let linked = ok(&app, "GET", &race, &lone, None).await;
    assert_eq!(linked["event"]["id"], survivor["id"]);
    assert_eq!(linked["link"], "confirmed");
    let theirs = ok(&app, "GET", "/api/v2/race-entries", &lone, None).await;
    assert_eq!(theirs["entries"][0]["distance"]["meters"], 21100);
    assert_eq!(theirs["entries"][0]["activityId"], run);
    assert_eq!(
        event(&app, &lone, id(&loser)).await["event"]["id"],
        survivor["id"]
    );

    merge(&app, &editor, id(&survivor), id(&last)).await;
    for old in [&loser, &survivor] {
        assert_eq!(event(&app, &lone, id(old)).await["event"]["id"], last["id"]);
    }
    let mine = ok(&app, "GET", "/api/v2/race-entries", &both, None).await;
    assert_eq!(mine["entries"][0]["event"]["id"], last["id"]);
    assert_eq!(mine["entries"][0]["files"].as_array().unwrap().len(), 2);

    let path = format!("/api/v2/race-moderation/events/{}/merge", id(&loser));
    let (status, answer) = send(
        &app,
        "POST",
        &path,
        &editor,
        Some(json!({"into": last["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(answer["error"]["code"], "RACE_MERGE_SAME");
}

#[tokio::test]
async fn a_rejected_event_stays_rejected_after_it_is_merged_away() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let editor = editor(&app, &pool).await;
    let (date, spot) = (day(), spot());
    let pinned = || {
        let mut body = event_body(&name(), &date, &[10000]);
        body["pin"] = json!({"lat": spot.0, "lon": spot.1});
        body
    };
    let loser = add_event(&app, &editor, pinned()).await;
    let run = seed_run(&pool, &who, &date, Some(spot), 10000.0, 3600.0).await;
    make_race(&app, &who, &run).await;
    let race = format!("/api/v2/runs/{run}/race");
    assert_eq!(
        ok(&app, "GET", &race, &who, None).await["event"]["id"],
        loser["id"]
    );
    ok(&app, "DELETE", &race, &who, None).await;
    let survivor = add_event(&app, &editor, pinned()).await;

    merge(&app, &editor, id(&loser), id(&survivor)).await;
    let after = ok(&app, "GET", &race, &who, None).await;
    assert_eq!(after["event"], Value::Null, "{after}");
    assert_eq!(after["suggestions"], json!([]));
}

#[tokio::test]
async fn admin_race_routes_refuse_cross_site_writes_and_answer_no_entry_or_file() {
    let (app, pool, cookie) = admin_app().await;
    let (adder, entrant) = (runner(&pool).await, runner(&pool).await);
    let date = day();
    let added = add_event(&app, &adder, event_body(&name(), &date, &[10000])).await;
    let event_id = id(&added);
    let entry = enter(&app, &entrant, &added, json!({"bib": "B-77"})).await;
    let session = format!("garmin_fit_session={}", entrant.token);
    let files = format!("/api/v2/race-entries/{}/files", id(&entry));
    let file = upload(&app, &files, &session, "secret.pdf", b"%PDF-1.4\n%%EOF\n").await;
    patch(&app, &adder, event_id, json!({"venue": "Pier"})).await;

    let cross = Request::post(format!("/api/admin/races/events/{event_id}/hidden"))
        .header(header::COOKIE, &cookie)
        .header("sec-fetch-site", "same-site")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"hidden":true}"#))
        .unwrap();
    let (status, answer) = request(&app, cross).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(String::from_utf8_lossy(&answer).contains("CROSS_SITE_REQUEST"));

    let at = format!("/api/admin/races/events/{event_id}");
    let mut seen = String::new();
    for path in [
        "/api/admin/races/proposals".to_owned(),
        format!(
            "/api/admin/races/events?q={}",
            &added["name"].as_str().unwrap()[5..]
        ),
        at.clone(),
    ] {
        let (status, answer) = admin(&app, &cookie, "GET", &path, None).await;
        assert_eq!(status, StatusCode::OK, "{path}: {answer}");
        seen += &answer.to_string();
    }
    assert!(seen.contains(&adder.email()), "the Admin sees who added");
    for private in [
        entrant.email().as_str(),
        &entrant.id.to_string(),
        id(&entry),
        id(&file),
        "secret.pdf",
        "B-77",
    ] {
        assert!(!seen.contains(private), "{private}");
    }

    // The Admin's own changes apply at once, and an event with entries stays.
    let (_, review) = admin(&app, &cookie, "GET", &at, None).await;
    let change = json!({"version": review["event"]["version"], "venue": "Hall"});
    let (status, changed) = admin(&app, &cookie, "PATCH", &at, Some(change)).await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["result"], "applied");
    let (status, refused) = admin(&app, &cookie, "DELETE", &at, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["error"]["code"], "RACE_EVENT_IN_USE");

    let image = upload(&app, "/api/admin/races/images", &cookie, "cover.png", PNG).await;
    let mut body = event_body(&name(), &date, &[10000]);
    body["coverId"] = image["id"].clone();
    let (status, own) = admin(&app, &cookie, "POST", "/api/admin/races/events", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{own}");
    let url = own["cover"]["url"].as_str().unwrap();
    assert_eq!(url, format!("/api/admin/races/images/{}", id(&image)));
    let get = Request::get(url)
        .header(header::COOKIE, &cookie)
        .body(Body::empty())
        .unwrap();
    assert_eq!(request(&app, get).await.0, StatusCode::OK);
    let path = format!("/api/admin/races/events/{}", id(&own));
    let (_, deleted) = admin(&app, &cookie, "DELETE", &path, None).await;
    assert_eq!(deleted["result"], "deleted");
}

#[tokio::test]
async fn a_write_through_an_old_id_waits_out_another_merge() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let editor = editor(&app, &pool).await;
    let date = day();
    let add = || event_body(&name(), &date, &[10000]);
    let old = add_event(&app, &who, add()).await;
    let middle = add_event(&app, &who, add()).await;
    let last = add_event(&app, &who, add()).await;
    merge(&app, &editor, id(&old), id(&middle)).await;

    // A second merge is held up at its target while a write still names the first event.
    let mut held = pool.begin().await.unwrap();
    sqlx::query("SELECT 1 FROM race_events WHERE id=$1 FOR UPDATE")
        .bind(id(&last))
        .execute(&mut *held)
        .await
        .unwrap();
    let wait = std::time::Duration::from_millis(500);
    let merging = merge(&app, &editor, id(&middle), id(&last));
    tokio::pin!(merging);
    assert!(tokio::time::timeout(wait, &mut merging).await.is_err());
    let body = json!({"eventId": old["id"]});
    let entering = send(&app, "POST", "/api/v2/race-entries", &who, Some(body));
    tokio::pin!(entering);
    assert!(tokio::time::timeout(wait, &mut entering).await.is_err());
    held.commit().await.unwrap();

    let (_, (status, entry)) = tokio::join!(merging, entering);
    assert_eq!(status, StatusCode::CREATED, "{entry}");
    assert_eq!(entry["event"]["id"], last["id"]);
}

#[tokio::test]
async fn a_restore_the_entered_distances_do_not_fit_is_refused() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let editor = editor(&app, &pool).await;
    let date = day();
    let next = (date.parse::<chrono::NaiveDate>().unwrap() + chrono::Days::new(1)).to_string();
    let ten: Vec<i32> = (1..=10).map(|km| km * 1000).collect();

    // Ten distances with one swapped makes eleven on restore; a second day's distance falls outside one day.
    for (meters, added, last) in [
        (ten, json!({"meters": 21100}), &date),
        (
            vec![10000],
            json!({"meters": 5000, "startDate": next}),
            &next,
        ),
    ] {
        let event_id =
            id(&add_event(&app, &who, event_body(&name(), &date, &meters)).await).to_owned();
        let path = format!("/api/v2/race-moderation/events/{event_id}");
        let review = ok(&app, "GET", &path, &editor, None).await;
        let first = review["history"][0]["id"].clone();
        let mut distances = review["event"]["distances"].as_array().unwrap().clone();
        distances[0] = added;
        if distances.len() == 1 {
            distances.push(review["event"]["distances"][0].clone());
        }
        let change = json!({"lastDate": last, "distances": distances});
        let changed = patch(&app, &editor, &event_id, change).await;
        enter(&app, &who, &changed["event"], json!({})).await;

        let restore = format!("{path}/restore");
        let body = json!({"historyId": first});
        let (status, answer) = send(&app, "POST", &restore, &editor, Some(body)).await;
        assert_eq!(status, StatusCode::CONFLICT, "{answer}");
        assert_eq!(answer["error"]["code"], "RACE_RESTORE_CONFLICT");
        assert_eq!(
            event(&app, &who, &event_id).await["event"],
            changed["event"]
        );
    }
}

#[tokio::test]
async fn an_approved_deletion_removes_only_an_event_without_entries() {
    let (app, pool) = app().await;
    let (adder, other) = (runner(&pool).await, runner(&pool).await);
    let editor = editor(&app, &pool).await;
    let unused = add_event(&app, &adder, event_body(&name(), &day(), &[10000])).await;
    let used = add_event(&app, &adder, event_body(&name(), &day(), &[10000])).await;
    enter(&app, &other, &used, json!({})).await;
    for event in [&unused, &used] {
        let path = format!("/api/v2/race-events/{}", id(event));
        let answer = ok(&app, "DELETE", &path, &other, None).await;
        assert_eq!(answer["result"], "proposed", "{answer}");
    }

    let proposal = queued(&app, &editor, id(&unused)).await.remove(0);
    let (status, answer) = decide(&app, &editor, &proposal, "approve").await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    let path = format!("/api/v2/race-events/{}", id(&unused));
    let (status, _) = send(&app, "GET", &path, &adder, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let proposal = queued(&app, &editor, id(&used)).await.remove(0);
    let (status, answer) = decide(&app, &editor, &proposal, "approve").await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    assert_eq!(answer["error"]["code"], "RACE_EVENT_IN_USE");
    assert_eq!(event(&app, &adder, id(&used)).await["event"], used);
    assert_eq!(queued(&app, &editor, id(&used)).await.len(), 1);
}

#[tokio::test]
async fn an_editor_deletes_another_runners_unused_event_at_once() {
    let (app, pool) = app().await;
    let adder = runner(&pool).await;
    let editor = editor(&app, &pool).await;
    let added = add_event(&app, &adder, event_body(&name(), &day(), &[10000])).await;
    let path = format!("/api/v2/race-events/{}", id(&added));
    let answer = ok(&app, "DELETE", &path, &editor, None).await;
    assert_eq!(answer, json!({"result": "deleted"}));
    let (status, _) = send(&app, "GET", &path, &adder, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

//! Who sees what of a Medal Cabinet, through the public routes only.
mod race_support;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use race_support::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

/// A 1×1 PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x78, 0xDA, 0x63, 0x38, 0x61, 0x64, 0x04,
    0x00, 0x02, 0xF2, 0x01, 0x2D, 0x92, 0x97, 0xF4, 0x47, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
    0x44, 0xAE, 0x42, 0x60, 0x82,
];
const PDF: &[u8] = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n";

fn past() -> String {
    let n = Uuid::new_v4().as_u128();
    format!(
        "{}-{:02}-{:02}",
        2001 + n % 20,
        1 + (n >> 16) % 12,
        1 + (n >> 32) % 28
    )
}
fn future() -> String {
    let n = Uuid::new_v4().as_u128();
    format!(
        "{}-{:02}-{:02}",
        2070 + n % 20,
        1 + (n >> 16) % 12,
        1 + (n >> 32) % 28
    )
}
fn tag() -> String {
    Uuid::new_v4().simple().to_string()[..12].to_owned()
}

async fn ok(app: &Router, method: &str, path: &str, who: &Runner, body: Option<Value>) -> Value {
    let (status, answer) = send(app, method, path, who, body).await;
    assert!(status.is_success(), "{method} {path}: {status} {answer}");
    answer
}

/// Status and exact bytes, so that "hidden" can be held to "missing".
async fn raw(app: &Router, path: &str, who: Option<&Runner>) -> (StatusCode, Vec<u8>) {
    let mut request = Request::builder().uri(path);
    if let Some(who) = who {
        request = request.header(header::COOKIE, format!("garmin_fit_session={}", who.token));
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, bytes.to_vec())
}

async fn upload(app: &Router, who: &Runner, entry: &str, name: &str, bytes: &[u8]) -> Value {
    let mut body = format!(
        "--race\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(b"\r\n--race--\r\n");
    let request = Request::post(format!("/api/v2/race-entries/{entry}/files"))
        .header(header::COOKIE, format!("garmin_fit_session={}", who.token))
        .header(header::CONTENT_TYPE, "multipart/form-data; boundary=race")
        .body(Body::from(body))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let answer = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    let answer: Value = serde_json::from_slice(&answer).unwrap_or(Value::Null);
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    answer
}

/// Names the owner's cabinet and returns its id.
async fn name_cabinet(app: &Router, owner: &Runner, name: &str) -> String {
    let cabinet = ok(
        app,
        "PATCH",
        "/api/v2/race-cabinet",
        owner,
        Some(json!({"name": name})),
    )
    .await;
    cabinet["id"].as_str().unwrap().to_owned()
}

/// A finished (past) or planned entry on a new event: (event id, entry id).
async fn enter(app: &Router, owner: &Runner, date: &str, extra: Value) -> (String, String) {
    let event = add_event(
        app,
        owner,
        event_body(&format!("งาน {}", tag()), date, &[21_100]),
    )
    .await;
    let mut body = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"]});
    for (key, value) in extra.as_object().unwrap() {
        body[key] = value.clone();
    }
    let entry = ok(app, "POST", "/api/v2/race-entries", owner, Some(body)).await;
    (
        event["id"].as_str().unwrap().to_owned(),
        entry["id"].as_str().unwrap().to_owned(),
    )
}

struct World {
    owner: Runner,
    cabinet: String,
    event: String,
    entry: String,
    upcoming: String,
    photo: String,
    certificate: String,
    document: String,
}

async fn world(app: &Router, pool: &PgPool) -> World {
    let owner = runner(pool).await;
    let cabinet = name_cabinet(app, &owner, &format!("ตู้ {}", tag())).await;
    let (event, entry) = enter(
        app,
        &owner,
        &past(),
        json!({"status": "finished", "bib": "A123", "officialTimeSeconds": 6000}),
    )
    .await;
    let (_, upcoming) = enter(app, &owner, &future(), json!({})).await;
    let id = |file: Value| file["id"].as_str().unwrap().to_owned();
    let photo = id(upload(app, &owner, &entry, "medal.png", PNG).await);
    // A PDF starts as a private pre-race document; this one is made a public certificate.
    let certificate = id(upload(app, &owner, &entry, "cert.pdf", PDF).await);
    ok(
        app,
        "PATCH",
        &format!("/api/v2/race-files/{certificate}"),
        &owner,
        Some(json!({"category": "certificate", "isPublic": true})),
    )
    .await;
    let document = id(upload(app, &owner, &entry, "invoice.pdf", PDF).await);
    ok(
        app,
        "PATCH",
        &format!("/api/v2/race-entries/{entry}"),
        &owner,
        Some(json!({"coverFileId": photo})),
    )
    .await;
    World {
        owner,
        cabinet,
        event,
        entry,
        upcoming,
        photo,
        certificate,
        document,
    }
}

#[derive(Clone, Copy)]
enum Viewer {
    Owner,
    Other,
    TestAccount,
    SignedOut,
}

/// What one row of the matrix expects, in this order.
const TARGETS: [&str; 9] = [
    "cabinet",
    "entry",
    "public file",
    "private file",
    "original of a public file",
    "BIB",
    "upcoming entry",
    "cover",
    "event runners",
];

#[tokio::test]
async fn the_visibility_matrix_holds_and_hidden_answers_like_missing() {
    let (app, pool, _) = app_with_store().await;
    use Viewer::*;
    const Y: bool = true;
    const N: bool = false;
    // (row, viewer, what happened to the owner, expected per TARGETS)
    let rows: [(&str, Viewer, Option<&str>, [bool; 9]); 6] = [
        // The owner gets their own files as their owner; the cabinet routes show them what others see.
        ("owner", Owner, None, [Y, Y, Y, Y, Y, N, N, Y, Y]),
        ("other runner", Other, None, [Y, Y, Y, N, N, N, N, Y, Y]),
        (
            "Test Account",
            TestAccount,
            None,
            [Y, Y, Y, N, N, N, N, Y, Y],
        ),
        ("signed out", SignedOut, None, [N; 9]),
        (
            "suspended owner",
            Other,
            Some("UPDATE users SET status='Suspended' WHERE id=$1"),
            [N; 9],
        ),
        (
            "owner without consent",
            Other,
            Some("UPDATE users SET privacy_version='2000-01-01' WHERE id=$1"),
            [N; 9],
        ),
    ];
    for (row, viewer, change, expected) in rows {
        let w = world(&app, &pool).await;
        let other = runner(&pool).await;
        let test = test_account(&pool).await;
        if let Some(change) = change {
            sqlx::query(sqlx::AssertSqlSafe(change.to_owned()))
                .bind(w.owner.id.to_string())
                .execute(&pool)
                .await
                .unwrap();
        }
        let who = match viewer {
            Owner => Some(&w.owner),
            Other => Some(&other),
            TestAccount => Some(&test),
            SignedOut => None,
        };
        let missing = Uuid::new_v4().to_string();
        let cabinet = |id: &str| format!("/api/v2/race-cabinets/{id}");
        let entry = |id: &str| format!("/api/v2/race-cabinets/{}/entries/{id}", w.cabinet);
        let file = |id: &str| format!("/api/v2/race-files/{id}");
        let original = |id: &str| format!("/api/v2/race-files/{id}?original=1");
        let paths = [
            (0, cabinet(&w.cabinet), cabinet(&missing)),
            (1, entry(&w.entry), entry(&missing)),
            (2, file(&w.certificate), file(&missing)),
            (3, file(&w.document), file(&missing)),
            (4, original(&w.photo), original(&missing)),
            (6, entry(&w.upcoming), entry(&missing)),
            (7, file(&w.photo), file(&missing)),
        ];
        for (target, real, absent) in paths {
            let found = raw(&app, &real, who).await;
            let case = format!("{row}: {}", TARGETS[target]);
            if expected[target] {
                assert_eq!(found.0, StatusCode::OK, "{case}");
            } else {
                assert_eq!(found, raw(&app, &absent, who).await, "{case}");
                assert!(
                    found.0 == StatusCode::NOT_FOUND || found.0 == StatusCode::UNAUTHORIZED,
                    "{case}: {}",
                    found.0
                );
            }
        }
        let seen: Value =
            serde_json::from_slice(&raw(&app, &entry(&w.entry), who).await.1).unwrap();
        assert_eq!(
            seen["bib"].is_string(),
            expected[5],
            "{row}: {}",
            TARGETS[5]
        );
        assert_eq!(
            seen["coverUrl"] == json!(file(&w.photo)),
            expected[7],
            "{row}: cover url"
        );
        let page = raw(&app, &format!("/api/v2/race-events/{}", w.event), who)
            .await
            .1;
        let page: Value = serde_json::from_slice(&page).unwrap();
        let listed = page["runners"]
            .as_array()
            .is_some_and(|all| all.iter().any(|r| r["cabinetId"] == json!(w.cabinet)));
        assert_eq!(listed, expected[8], "{row}: {}", TARGETS[8]);
    }
}

#[tokio::test]
async fn others_get_only_the_race_and_the_owner_chooses_more() {
    let (app, pool, _) = app_with_store().await;
    let w = world(&app, &pool).await;
    let other = runner(&pool).await;
    let path = format!("/api/v2/race-cabinets/{}", w.cabinet);
    let cabinet = ok(&app, "GET", &path, &other, None).await;
    let entry = &cabinet["entries"][0];
    for secret in [
        "activityId",
        "isPublic",
        "showBib",
        "showBeforeRace",
        "coverFileId",
        "officialTimeSeconds",
    ] {
        assert!(entry.get(secret).is_none(), "{secret}");
    }
    let text = cabinet.to_string();
    for secret in [
        w.owner.email(),
        w.owner.id.to_string(),
        "A123".into(),
        "medal.png".into(),
        "sizeBytes".into(),
    ] {
        assert!(!text.contains(&secret), "{secret}");
    }
    assert_eq!(entry["timeSeconds"], 6000);
    assert_eq!(entry["paceSecondsPerKm"], 284);
    assert_eq!(cabinet["pbs"][0]["label"], "HALF");

    let entry_path = format!("/api/v2/race-entries/{}", w.entry);
    ok(
        &app,
        "PATCH",
        &entry_path,
        &w.owner,
        Some(json!({"showBib": true})),
    )
    .await;
    let upcoming_path = format!("/api/v2/race-entries/{}", w.upcoming);
    ok(
        &app,
        "PATCH",
        &upcoming_path,
        &w.owner,
        Some(json!({"showBeforeRace": true})),
    )
    .await;
    let cabinet = ok(&app, "GET", &path, &other, None).await;
    assert_eq!(cabinet["entries"].as_array().unwrap().len(), 2);
    assert_eq!(cabinet["entries"][1]["bib"], "A123");

    // A private entry takes its files, its PB and its place with it.
    ok(
        &app,
        "PATCH",
        &entry_path,
        &w.owner,
        Some(json!({"isPublic": false})),
    )
    .await;
    let cabinet = ok(&app, "GET", &path, &other, None).await;
    assert_eq!(cabinet["entries"].as_array().unwrap().len(), 1);
    assert_eq!(cabinet["pbs"], json!([]));
    let photo = format!("/api/v2/race-files/{}", w.photo);
    assert_eq!(
        raw(&app, &photo, Some(&other)).await.0,
        StatusCode::NOT_FOUND
    );

    ok(
        &app,
        "PATCH",
        "/api/v2/race-cabinet",
        &w.owner,
        Some(json!({"isPublic": false})),
    )
    .await;
    let gone = raw(&app, &path, Some(&other)).await;
    let missing = format!("/api/v2/race-cabinets/{}", Uuid::new_v4());
    assert_eq!(gone, raw(&app, &missing, Some(&other)).await);
}

#[tokio::test]
async fn nothing_is_visible_before_the_cabinet_has_a_name() {
    let (app, pool) = app().await;
    let owner = runner(&pool).await;
    let other = runner(&pool).await;
    enter(&app, &owner, &past(), json!({"status": "finished"})).await;
    let mine = ok(&app, "GET", "/api/v2/race-cabinet", &owner, None).await;
    assert_eq!(
        (&mine["name"], &mine["isPublic"]),
        (&Value::Null, &json!(true))
    );
    let path = format!("/api/v2/race-cabinets/{}", mine["id"].as_str().unwrap());
    assert_eq!(
        raw(&app, &path, Some(&other)).await.0,
        StatusCode::NOT_FOUND
    );
    for name in ["ก", &"ก".repeat(41), "  "] {
        let (status, body) = send(
            &app,
            "PATCH",
            "/api/v2/race-cabinet",
            &owner,
            Some(json!({"name": name})),
        )
        .await;
        assert_eq!(
            (status, &body["error"]["code"]),
            (StatusCode::BAD_REQUEST, &json!("INVALID_RACE_CABINET")),
            "{name:?}"
        );
    }
    name_cabinet(&app, &owner, "  ชื่อ   ของฉัน ").await;
    let seen = ok(&app, "GET", &path, &other, None).await;
    assert_eq!(seen["cabinet"]["name"], "ชื่อ ของฉัน");
}

/// The row of one cabinet in a search for its name, if listed.
async fn row(app: &Router, viewer: &Runner, name: &str, cabinet: &str) -> Option<Value> {
    let list = ok(
        app,
        "GET",
        &format!("/api/v2/race-cabinets?q={name}"),
        viewer,
        None,
    )
    .await;
    list["cabinets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == cabinet)
        .cloned()
}

#[tokio::test]
async fn search_matches_part_of_a_name_and_takes_wildcards_literally() {
    let (app, pool) = app().await;
    let owner = runner(&pool).await;
    let other = runner(&pool).await;
    let token = tag();
    let cabinet = name_cabinet(&app, &owner, &format!("Run_{token}%x")).await;
    // Empty, so not listed.
    assert!(row(&app, &other, &token, &cabinet).await.is_none());
    enter(&app, &owner, &past(), json!({"status": "finished"})).await;
    assert!(
        row(&app, &other, &token.to_uppercase(), &cabinet)
            .await
            .is_some()
    );
    assert!(
        row(&app, &other, &format!("_{token}%25"), &cabinet)
            .await
            .is_some()
    );
    for wildcard in [
        format!("Run%25{token}"),
        format!("{token}_x"),
        "%25%25".into(),
    ] {
        assert!(
            row(&app, &other, &wildcard, &cabinet).await.is_none(),
            "{wildcard}"
        );
    }
    let (status, body) = send(&app, "GET", "/api/v2/race-cabinets?q=a", &other, None).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (StatusCode::BAD_REQUEST, &json!("INVALID_RACE_SEARCH"))
    );
}

#[tokio::test]
async fn the_list_follows_public_changes_and_race_days_only() {
    let (app, pool) = app().await;
    let viewer = runner(&pool).await;
    let token = tag();
    let (first, second) = (runner(&pool).await, runner(&pool).await);
    let a = name_cabinet(&app, &first, &format!("{token} a")).await;
    let (_, entry) = enter(
        &app,
        &first,
        &past(),
        json!({"status": "finished", "officialTimeSeconds": 7000}),
    )
    .await;
    let b = name_cabinet(&app, &second, &format!("{token} b")).await;
    enter(&app, &second, &past(), json!({"status": "finished"})).await;
    let order = async || {
        let list = ok(
            &app,
            "GET",
            &format!("/api/v2/race-cabinets?q={token}"),
            &viewer,
            None,
        )
        .await;
        list["cabinets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(order().await, [b.clone(), a.clone()]);
    let before = row(&app, &viewer, &token, &a).await.unwrap();

    // Private: a hidden entry with a faster time, and an upcoming one.
    enter(
        &app,
        &first,
        &past(),
        json!({"status": "finished", "officialTimeSeconds": 4000, "isPublic": false}),
    )
    .await;
    enter(&app, &first, &future(), json!({})).await;
    assert_eq!(order().await, [b.clone(), a.clone()]);
    assert_eq!(row(&app, &viewer, &token, &a).await.unwrap(), before);
    assert_eq!(
        (&before["finishedCount"], &before["pbs"][0]["timeSeconds"]),
        (&json!(1), &json!(7000))
    );

    // Taking something away is no news; adding a result is.
    let path = format!("/api/v2/race-entries/{entry}");
    ok(
        &app,
        "PATCH",
        &path,
        &first,
        Some(json!({"officialTimeSeconds": null})),
    )
    .await;
    assert_eq!(order().await, [b.clone(), a.clone()]);
    ok(
        &app,
        "PATCH",
        &path,
        &first,
        Some(json!({"rankOverall": 9})),
    )
    .await;
    assert_eq!(order().await, [a.clone(), b.clone()]);

    // An entry shown early counts when it is shown; its race day, once passed, counts at its own date.
    let day: String =
        sqlx::query_scalar("SELECT ((now() AT TIME ZONE 'Asia/Bangkok')::date - 1)::text")
            .fetch_one(&pool)
            .await
            .unwrap();
    let third = runner(&pool).await;
    let c = name_cabinet(&app, &third, &format!("{token} c")).await;
    enter(&app, &third, &day, json!({})).await;
    // As if everything had been entered long ago: only the race days can order now.
    sqlx::query("UPDATE race_entries SET public_changed_at='2000-01-01', created_at='2000-01-01' WHERE owner_id=ANY($1)")
        .bind(vec![first.id.to_string(), second.id.to_string(), third.id.to_string()])
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(order().await[0], c);
    let listed = row(&app, &viewer, &token, &c).await.unwrap();
    assert!(listed["updatedAt"].as_str().unwrap() < format!("{day}T00:00:00").as_str());
    assert!(listed["updatedAt"].as_str().unwrap() > "2020");
}

#[tokio::test]
async fn the_list_pages_without_repeating() {
    let (app, pool) = app().await;
    let viewer = runner(&pool).await;
    let token = tag();
    let date = past();
    let owner = runner(&pool).await;
    let event = add_event(
        &app,
        &owner,
        event_body(&format!("งาน {token}"), &date, &[10_000]),
    )
    .await;
    let mut made = Vec::new();
    for index in 0..21 {
        let owner = runner(&pool).await;
        made.push(name_cabinet(&app, &owner, &format!("{token} {index}")).await);
        ok(
            &app,
            "POST",
            "/api/v2/race-entries",
            &owner,
            Some(json!({"eventId": event["id"]})),
        )
        .await;
    }
    let first = ok(
        &app,
        "GET",
        &format!("/api/v2/race-cabinets?q={token}"),
        &viewer,
        None,
    )
    .await;
    let cursor = first["nextCursor"].as_str().unwrap();
    let second = ok(
        &app,
        "GET",
        &format!("/api/v2/race-cabinets?q={token}&cursor={cursor}"),
        &viewer,
        None,
    )
    .await;
    assert_eq!(second["nextCursor"], Value::Null);
    let ids: Vec<&str> = [&first, &second]
        .iter()
        .flat_map(|page| page["cabinets"].as_array().unwrap())
        .map(|c| c["id"].as_str().unwrap())
        .collect();
    made.reverse();
    assert_eq!(ids, made);
}

#[tokio::test]
async fn the_test_accounts_cabinet_is_its_own() {
    let (app, pool) = app().await;
    let test = test_account(&pool).await;
    let other = runner(&pool).await;
    let token = tag();
    let cabinet = name_cabinet(&app, &test, &format!("ทดสอบ {token}")).await;
    let event = add_event(
        &app,
        &test,
        event_body(&format!("ทดสอบ {token}"), &past(), &[10_000]),
    )
    .await;
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/race-entries",
        &test,
        Some(json!({"eventId": event["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert!(row(&app, &test, &token, &cabinet).await.is_some());
    assert!(row(&app, &other, &token, &cabinet).await.is_none());
    let path = format!("/api/v2/race-cabinets/{cabinet}");
    assert_eq!(
        raw(&app, &path, Some(&other)).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn a_list_row_shows_two_most_raced_bests_three_covers_and_no_picture() {
    let (app, pool) = app().await;
    let (owner, viewer) = (runner(&pool).await, runner(&pool).await);
    let token = tag();
    let cabinet = name_cabinet(&app, &owner, &format!("{token} shelf")).await;
    // Half three times, 10K twice, 5K once, a year apart.
    let races = [
        (2010, 5_000),
        (2011, 10_000),
        (2012, 10_000),
        (2013, 21_100),
        (2014, 21_100),
        (2015, 21_100),
    ];
    let mut entries = Vec::new();
    for (year, meters) in races {
        let event = add_event(
            &app,
            &owner,
            event_body(
                &format!("{token} {year}"),
                &format!("{year}-05-05"),
                &[meters],
            ),
        )
        .await;
        let body = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"],
            "status": "finished", "officialTimeSeconds": 6000});
        let entry = ok(&app, "POST", "/api/v2/race-entries", &owner, Some(body)).await;
        entries.push(entry["id"].clone());
    }

    let listed = row(&app, &viewer, &token, &cabinet).await.unwrap();
    assert_eq!(listed["picture"], Value::Null, "{listed}");
    assert_eq!(listed["finishedCount"], 6);
    let bests: Vec<&Value> = listed["pbs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|best| &best["label"])
        .collect();
    assert_eq!(bests, ["HALF", "10K"]);
    let covers: Vec<&Value> = listed["covers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|cover| &cover["entryId"])
        .collect();
    assert_eq!(covers, [&entries[5], &entries[4], &entries[3]]);
    assert_eq!(
        listed["latest"],
        json!({"name": format!("{token} 2015"), "date": "2015-05-05"})
    );
}

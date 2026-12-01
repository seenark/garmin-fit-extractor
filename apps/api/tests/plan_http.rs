use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

async fn user(pool: &PgPool) -> String {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(id.to_string())
    .bind(format!("plan-http:{id}"))
    .bind(format!("{id}@example.test"))
    .bind(db::created_at_now())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(id.to_string()).bind(db::created_at_now()).execute(pool).await.unwrap();
    token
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

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        request = request.header(header::COOKIE, format!("garmin_fit_session={token}"));
    }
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

const RANGE: &str = "/api/v2/plan?from=2026-12-01&to=2026-12-31";

#[tokio::test]
async fn workout_and_phase_crud_round_trip() {
    let (app, pool) = app().await;
    let t = user(&pool).await;
    let (s, _) = send(&app, "GET", RANGE, None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);

    let (s, w) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        Some(&t),
        Some(json!({
        "date":"2026-12-02","kind":"Run","slot":"เช้ามืด","title":"Easy 30 นาที",
        "targetDurationSeconds":1800,"intensity":"Z2","purpose":"  สร้างฐานแอโรบิก "})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    assert_eq!(
        (
            w["author"].as_str(),
            w["matchSource"].as_str(),
            w["completedManually"].as_bool()
        ),
        (Some("User"), Some("None"), Some(false))
    );
    assert_eq!(w["purpose"], "สร้างฐานแอโรบิก");
    let wid = w["id"].as_str().unwrap().to_owned();
    // A second workout on the same day is allowed.
    let (s, _) = send(&app, "POST", "/api/v2/plan/workouts", Some(&t), Some(json!({
        "date":"2026-12-02","kind":"Strength","slot":"สาย","title":"ส่วนบน","completedManually":true}))).await;
    assert_eq!(s, StatusCode::CREATED);

    let (s, p) = send(
        &app,
        "POST",
        "/api/v2/plan/phases",
        Some(&t),
        Some(json!({
        "name":"ฟื้นตัว","startDate":"2026-12-01","endDate":"2026-12-06","notes":"เบา ๆ"})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let pid = p["id"].as_str().unwrap().to_owned();

    let (s, list) = send(&app, "GET", RANGE, Some(&t), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(list["workouts"].as_array().unwrap().len(), 2);
    assert!(
        list["workouts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|x| x["purpose"] == "สร้างฐานแอโรบิก")
    );
    assert_eq!(list["phases"][0]["name"], "ฟื้นตัว");
    // Range filter: phase overlapping only by its last day still shows; outside range hides both.
    let (_, edge) = send(
        &app,
        "GET",
        "/api/v2/plan?from=2026-12-06&to=2026-12-06",
        Some(&t),
        None,
    )
    .await;
    assert_eq!(
        (
            edge["workouts"].as_array().unwrap().len(),
            edge["phases"].as_array().unwrap().len()
        ),
        (0, 1)
    );
    let (_, none) = send(
        &app,
        "GET",
        "/api/v2/plan?from=2027-01-01&to=2027-01-31",
        Some(&t),
        None,
    )
    .await;
    assert!(
        none["workouts"].as_array().unwrap().is_empty()
            && none["phases"].as_array().unwrap().is_empty()
    );

    let (s, w) = send(
        &app,
        "PUT",
        &format!("/api/v2/plan/workouts/{wid}"),
        Some(&t),
        Some(json!({
        "date":"2026-12-03","kind":"Run","title":"Easy 40","targetDistanceMeters":6000,"purpose":"ซ้อมเบา"})),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(w["purpose"], "ซ้อมเบา");
    let (_, after) = send(&app, "GET", RANGE, Some(&t), None).await;
    assert!(
        after["workouts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|x| x["purpose"] == "ซ้อมเบา")
    );
    assert_eq!(
        (
            w["date"].as_str(),
            w["slot"].is_null(),
            w["targetDurationSeconds"].is_null(),
            w["targetDistanceMeters"].as_i64()
        ),
        (Some("2026-12-03"), true, true, Some(6000))
    );
    let (s, p) = send(
        &app,
        "PUT",
        &format!("/api/v2/plan/phases/{pid}"),
        Some(&t),
        Some(json!({
        "name":"ฟื้นตัว+","startDate":"2026-12-01","endDate":"2026-12-07"})),
    )
    .await;
    assert_eq!(
        (s, p["endDate"].as_str(), p["notes"].is_null()),
        (StatusCode::OK, Some("2026-12-07"), true)
    );

    assert_eq!(
        send(
            &app,
            "DELETE",
            &format!("/api/v2/plan/workouts/{wid}"),
            Some(&t),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(
            &app,
            "DELETE",
            &format!("/api/v2/plan/phases/{pid}"),
            Some(&t),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(
            &app,
            "DELETE",
            &format!("/api/v2/plan/workouts/{wid}"),
            Some(&t),
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (_, list) = send(&app, "GET", RANGE, Some(&t), None).await;
    assert_eq!(
        (
            list["workouts"].as_array().unwrap().len(),
            list["phases"].as_array().unwrap().len()
        ),
        (1, 0)
    );
}

#[tokio::test]
async fn owners_cannot_see_or_change_each_others_plan() {
    let (app, pool) = app().await;
    let (a, b) = (user(&pool).await, user(&pool).await);
    let (_, w) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        Some(&a),
        Some(json!({"date":"2026-12-02","kind":"Rest","title":"พัก"})),
    )
    .await;
    let (_, p) = send(
        &app,
        "POST",
        "/api/v2/plan/phases",
        Some(&a),
        Some(json!({"name":"A","startDate":"2026-12-01","endDate":"2026-12-02"})),
    )
    .await;
    let (wid, pid) = (w["id"].as_str().unwrap(), p["id"].as_str().unwrap());

    let (_, list) = send(&app, "GET", RANGE, Some(&b), None).await;
    assert!(
        list["workouts"].as_array().unwrap().is_empty()
            && list["phases"].as_array().unwrap().is_empty()
    );
    let wb = json!({"date":"2026-12-02","kind":"Rest","title":"hijack"});
    let pb = json!({"name":"hijack","startDate":"2026-12-01","endDate":"2026-12-02"});
    for (method, path, payload) in [
        ("PUT", format!("/api/v2/plan/workouts/{wid}"), Some(wb)),
        ("DELETE", format!("/api/v2/plan/workouts/{wid}"), None),
        ("PUT", format!("/api/v2/plan/phases/{pid}"), Some(pb)),
        ("DELETE", format!("/api/v2/plan/phases/{pid}"), None),
    ] {
        assert_eq!(
            send(&app, method, &path, Some(&b), payload).await.0,
            StatusCode::NOT_FOUND,
            "{method} {path}"
        );
    }
    let (_, list) = send(&app, "GET", RANGE, Some(&a), None).await;
    assert_eq!(list["workouts"][0]["title"], "พัก");
    assert_eq!(list["phases"][0]["name"], "A");
}

#[tokio::test]
async fn invalid_input_is_rejected_with_400() {
    let (app, pool) = app().await;
    let t = user(&pool).await;
    let good = json!({"date":"2026-12-02","kind":"Run","title":"x"});
    let bad = |patch: Value| {
        let mut v = good.clone();
        v.as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
        v
    };
    for payload in [
        bad(json!({"date":"2026-02-30"})),
        bad(json!({"kind":"Swim"})),
        bad(json!({"title":"  "})),
        bad(json!({"targetDurationSeconds":0})),
        bad(json!({"targetDistanceMeters":-5})),
        bad(json!({"completedManually":true})),
        bad(json!({"author":"AI"})),
        bad(json!({"notes":"x".repeat(2001)})),
        bad(json!({"purpose":"x".repeat(201)})),
    ] {
        let (s, body) = send(
            &app,
            "POST",
            "/api/v2/plan/workouts",
            Some(&t),
            Some(payload.clone()),
        )
        .await;
        assert_eq!(
            (s, body["error"]["code"].as_str()),
            (StatusCode::BAD_REQUEST, Some("INVALID_PLAN_REQUEST")),
            "{payload}"
        );
    }
    let (s, _) = send(
        &app,
        "POST",
        "/api/v2/plan/phases",
        Some(&t),
        Some(json!({"name":"x","startDate":"2026-12-05","endDate":"2026-12-01"})),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    for q in [
        "",
        "?from=2026-12-05&to=2026-12-01",
        "?from=2020-01-01&to=2026-12-01",
        "?from=nope&to=2026-12-01",
    ] {
        let (s, _) = send(&app, "GET", &format!("/api/v2/plan{q}"), Some(&t), None).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{q}");
    }
    assert_eq!(
        send(
            &app,
            "PUT",
            "/api/v2/plan/workouts/not-a-uuid",
            Some(&t),
            Some(good)
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn two_week_plan_round_trips_without_losing_meaning() {
    let (app, pool) = app().await;
    let t = user(&pool).await;
    // (date, kind, slot, title, minutes, intensity, notes)
    type Row = (
        &'static str,
        &'static str,
        Option<&'static str>,
        &'static str,
        Option<i32>,
        Option<&'static str>,
        Option<&'static str>,
    );
    let plan: Vec<Row> = vec![
        (
            "2026-12-01",
            "Strength",
            Some("สาย"),
            "ส่วนบน+แกนกลางลำตัว",
            None,
            None,
            None,
        ),
        (
            "2026-12-02",
            "Run",
            Some("เช้ามืด"),
            "Easy 30 นาที",
            Some(30),
            Some("Z2"),
            None,
        ),
        (
            "2026-12-03",
            "Run",
            None,
            "Easy 30 นาที + stride 4 ครั้ง",
            Some(30),
            None,
            Some("ถ้าขาสด"),
        ),
        (
            "2026-12-04",
            "Strength",
            None,
            "ขาแบบเบา + ส่วนบน",
            None,
            Some("60%"),
            None,
        ),
        (
            "2026-12-05",
            "Run",
            None,
            "Easy 45 นาที",
            Some(45),
            Some("Z2"),
            None,
        ),
        ("2026-12-06", "Rest", None, "พัก", None, None, None),
        (
            "2026-12-07",
            "Run",
            None,
            "Easy 40 นาที + stride 6",
            Some(40),
            None,
            None,
        ),
        ("2026-12-07", "Strength", None, "ขาหนัก", None, None, None),
        (
            "2026-12-08",
            "Run",
            None,
            "Easy 30 นาที เบามาก",
            Some(30),
            None,
            Some("ถ้าขาตึงจากเวท ข้ามได้"),
        ),
        (
            "2026-12-09",
            "Run",
            None,
            "Easy 40 นาที + stride 4",
            Some(40),
            None,
            None,
        ),
        (
            "2026-12-09",
            "Strength",
            None,
            "ส่วนบน+แกนกลางลำตัว",
            None,
            None,
            None,
        ),
        ("2026-12-10", "Rest", None, "พัก", None, None, None),
        (
            "2026-12-11",
            "Run",
            None,
            "30-min time trial",
            Some(30),
            None,
            None,
        ),
        (
            "2026-12-12",
            "Rest",
            None,
            "พัก หรือจ๊อกเบาๆ 20–25 นาที",
            None,
            None,
            None,
        ),
        (
            "2026-12-12",
            "Strength",
            None,
            "ส่วนบน",
            None,
            None,
            Some("ถ้าอยากเล่น"),
        ),
        (
            "2026-12-13",
            "Run",
            None,
            "Long run 75 นาที",
            Some(75),
            Some("Z2"),
            None,
        ),
    ];
    for (date, kind, slot, title, minutes, intensity, notes) in &plan {
        let (s, _) = send(
            &app,
            "POST",
            "/api/v2/plan/workouts",
            Some(&t),
            Some(json!({
            "date":date,"kind":kind,"slot":slot,"title":title,
            "targetDurationSeconds":minutes.map(|m| m * 60),"intensity":intensity,"notes":notes})),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED, "{title}");
    }
    for (name, start, end) in [
        ("ฟื้นตัว", "2026-12-01", "2026-12-06"),
        ("ทดสอบ", "2026-12-07", "2026-12-13"),
    ] {
        let (s, _) = send(
            &app,
            "POST",
            "/api/v2/plan/phases",
            Some(&t),
            Some(json!({"name":name,"startDate":start,"endDate":end})),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED);
    }
    let (_, list) = send(
        &app,
        "GET",
        "/api/v2/plan?from=2026-12-01&to=2026-12-13",
        Some(&t),
        None,
    )
    .await;
    let got = list["workouts"].as_array().unwrap();
    assert_eq!(got.len(), plan.len());
    for (w, (date, kind, slot, title, minutes, intensity, notes)) in got.iter().zip(&plan) {
        assert_eq!(
            (
                w["date"].as_str(),
                w["kind"].as_str(),
                w["slot"].as_str(),
                w["title"].as_str(),
                w["targetDurationSeconds"].as_i64(),
                w["intensity"].as_str(),
                w["notes"].as_str(),
                w["author"].as_str()
            ),
            (
                Some(*date),
                Some(*kind),
                *slot,
                Some(*title),
                minutes.map(|m| i64::from(m) * 60),
                *intensity,
                *notes,
                Some("User")
            ),
            "{title}"
        );
    }
    let phases = list["phases"].as_array().unwrap();
    assert_eq!(
        (phases[0]["name"].as_str(), phases[0]["endDate"].as_str()),
        (Some("ฟื้นตัว"), Some("2026-12-06"))
    );
    assert_eq!(
        (phases[1]["name"].as_str(), phases[1]["startDate"].as_str()),
        (Some("ทดสอบ"), Some("2026-12-07"))
    );
}

#[tokio::test]
async fn range_carries_the_zone_edges_of_the_chosen_source() {
    let (app, pool) = app().await;
    let token = user(&pool).await;
    let zones = || async {
        let (status, plan) = send(&app, "GET", RANGE, Some(&token), None).await;
        assert_eq!(status, StatusCode::OK);
        plan["hrZones"].clone()
    };

    // No run, no custom edges, no threshold: nothing to read and nothing invented.
    assert_eq!(
        zones().await,
        json!({"source":"unknown","boundariesBpm":null})
    );

    // Custom edges win as soon as they are saved.
    let custom = json!({"boundariesBpm":[100,120,140,160,180]});
    send(
        &app,
        "PUT",
        "/api/v2/settings/hr-zones",
        Some(&token),
        Some(custom),
    )
    .await;
    assert_eq!(
        zones().await,
        json!({"source":"user","boundariesBpm":[100,120,140,160,180]})
    );

    // Choosing LTHR gives the four percentage edges of the current threshold (160 bpm).
    let manual = json!({"source":"manual","lthrBpm":160,"reason":"test"});
    let (status, _) = send(
        &app,
        "PUT",
        "/api/v2/lt/current",
        Some(&token),
        Some(manual),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(
        &app,
        "PUT",
        "/api/v2/settings/hr-zone-source",
        Some(&token),
        Some(json!({"source":"lthr"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        zones().await,
        json!({"source":"lthr","boundariesBpm":[136,144,152,160]})
    );

    // Back to the device with no run to read: unknown again, not the custom edges.
    send(
        &app,
        "PUT",
        "/api/v2/settings/hr-zone-source",
        Some(&token),
        Some(json!({"source":"device"})),
    )
    .await;
    assert_eq!(
        zones().await,
        json!({"source":"unknown","boundariesBpm":null})
    );
}

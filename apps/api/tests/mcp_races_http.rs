//! The race tools of `/mcp` through the real router: permissions, the confirmation rule, the batch writes,
//! upload links, moderation, and cabinets answering exactly as the web does.

mod race_support;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, Services, router_with},
    auth::{AuthState, hash_token},
    db,
    races::files::{Limits, RaceFiles},
    routes::oauth::mcp_resource,
    runs::{jobs, store},
};
use image::{DynamicImage, ImageFormat, RgbImage};
use object_store::memory::InMemory;
use race_support::{
    Runner, add_event, make_editor, make_race, runner, seed_run, send, spot, test_account,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{io::Cursor, path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const ORIGIN: &str = "https://runner.test";
const WRITE: &str = "activities:read races:write";
const PDF: &[u8] = b"%PDF-1.7\n%%EOF\n";

struct Server {
    app: Router,
    pool: PgPool,
}

async fn server() -> Server {
    let (_, pool) = race_support::app().await;
    let state = AppState {
        db: pool.clone(),
        auth: Arc::new(AuthState::new(None)),
        app_origin: Some(ORIGIN.to_owned()),
    };
    let services = Services {
        race_files: RaceFiles::new(Arc::new(InMemory::new()), Limits::default()),
        ..Default::default()
    };
    let app = router_with(state, PathBuf::from("nonexistent-test-static"), services);
    Server { app, pool }
}

/// An access token as the consent page would have issued it.
async fn token(server: &Server, who: &Runner, scope: &str) -> String {
    let token = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO oauth_access_tokens(token_hash,client_id,user_id,scope,resource,created_at,expires_at) VALUES($1,'mcp-races-test',$2,$3,$4,$5,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token))
        .bind(who.id.to_string())
        .bind(scope)
        .bind(mcp_resource(ORIGIN))
        .bind(db::timestamp_now())
        .execute(&server.pool)
        .await
        .unwrap();
    token
}

async fn rpc(server: &Server, token: &str, method: &str, mut params: Value) -> (StatusCode, Value) {
    let version = "2026-07-28";
    let name = params["name"].as_str().map(str::to_owned);
    params["_meta"] = json!({
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
        "io.modelcontextprotocol/clientCapabilities": {},
    });
    let mut request = Request::post("/mcp")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::HOST, "runner.test")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "application/json, text/event-stream")
        .header("MCP-Protocol-Version", version)
        .header("Mcp-Method", method);
    if let Some(name) = name {
        request = request.header("Mcp-Name", name);
    }
    let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    answer(server, request.body(Body::from(body.to_string())).unwrap()).await
}

async fn answer(server: &Server, request: Request<Body>) -> (StatusCode, Value) {
    let response = server.app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn run_at(server: &Server, who: &Runner, date: &str, at: (f64, f64)) -> String {
    seed_run(&server.pool, who, date, Some(at), 10_000.0, 3_000.0).await
}

async fn tool(server: &Server, token: &str, name: &str, arguments: Value) -> Value {
    let params = json!({"name": name, "arguments": arguments});
    let (status, mut body) = rpc(server, token, "tools/call", params).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["result"].take()
}

async fn ok(server: &Server, token: &str, name: &str, arguments: Value) -> Value {
    let result = tool(server, token, name, arguments).await;
    assert_eq!(result["isError"], false, "{name}: {result}");
    result["structuredContent"].clone()
}

async fn err(server: &Server, token: &str, name: &str, arguments: Value) -> String {
    let result = tool(server, token, name, arguments).await;
    assert_eq!(result["isError"], true, "{name}: {result}");
    result["content"][0]["text"].as_str().unwrap().to_owned()
}

async fn apply(server: &Server, token: &str, operations: Value) -> Value {
    let arguments = json!({"operations": operations});
    ok(server, token, "apply_race_changes", arguments).await["results"].take()
}

async fn refused(server: &Server, token: &str, operations: Value) -> String {
    let arguments = json!({"operations": operations});
    err(server, token, "apply_race_changes", arguments).await
}

fn digits(shift: u32) -> u128 {
    Uuid::new_v4().as_u128() >> shift
}

/// A past day no other test is likely to use, so that no event of another test looks similar.
fn day(century: u32) -> String {
    format!(
        "{century}{:02}-{:02}-{:02}",
        digits(0) % 100,
        digits(8) % 12 + 1,
        digits(16) % 28 + 1
    )
}

fn unique(prefix: &str) -> String {
    format!("{prefix} {}", &Uuid::new_v4().simple().to_string()[20..])
}

fn event_fields(name: &str, date: &str) -> Value {
    race_support::event_body(name, date, &[10_000])
}

/// An event added by `who` on a day of its own.
async fn event(server: &Server, who: &Runner) -> Value {
    add_event(&server.app, who, event_fields(&unique("งาน"), &day(19))).await
}

fn id(value: &Value) -> String {
    value["id"].as_str().unwrap().to_owned()
}

async fn web(
    server: &Server,
    method: &str,
    path: &str,
    who: &Runner,
    body: Option<Value>,
) -> Value {
    let (status, answer) = send(&server.app, method, path, who, body).await;
    assert!(status.is_success(), "{method} {path}: {status} {answer}");
    answer
}

async fn enter(server: &Server, who: &Runner, event: &Value) -> String {
    let body = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"],
        "status": "finished", "officialTimeSeconds": 3000, "bib": "A12"});
    id(&web(server, "POST", "/api/v2/race-entries", who, Some(body)).await)
}

async fn run_on(server: &Server, who: &Runner, event: &Value) -> String {
    let date = event["firstDate"].as_str().unwrap();
    seed_run(&server.pool, who, date, Some(spot()), 10_000.0, 3_000.0).await
}

fn jpeg() -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(RgbImage::new(40, 20))
        .write_to(&mut bytes, ImageFormat::Jpeg)
        .unwrap();
    bytes.into_inner()
}

/// The path of a link's upload URL.
fn upload_path(link: &Value) -> String {
    let url = link["uploadUrl"].as_str().unwrap();
    assert!(link["command"].as_str().unwrap().contains(url));
    url.strip_prefix(ORIGIN).unwrap().to_owned()
}

/// What a client with the link does: no session, the raw bytes.
async fn upload(server: &Server, path: &str, bytes: &[u8]) -> (StatusCode, Value) {
    let request = Request::post(path)
        .header("x-file-name", "file")
        .body(Body::from(bytes.to_vec()))
        .unwrap();
    answer(server, request).await
}

async fn attach(server: &Server, token: &str, entry: &str, category: &str, bytes: &[u8]) -> String {
    let arguments = json!({"entryId": entry, "category": category});
    let link = ok(server, token, "create_race_upload_link", arguments).await;
    let (status, file) = upload(server, &upload_path(&link), bytes).await;
    assert_eq!(status, StatusCode::CREATED, "{file}");
    id(&file)
}

#[tokio::test(flavor = "multi_thread")]
async fn race_writing_needs_its_own_scope_and_reading_does_not() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let event = event(&server, &me).await;
    let entry = enter(&server, &me, &event).await;
    let reader = token(&server, &me, "activities:read plan:write").await;
    let writer = token(&server, &me, WRITE).await;

    let names = |listed: &Value| -> Vec<String> {
        listed["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|tool| tool["name"].as_str())
            .filter(|name| name.contains("race"))
            .map(str::to_owned)
            .collect()
    };
    let (_, listed) = rpc(&server, &reader, "tools/list", json!({})).await;
    assert_eq!(names(&listed), ["find_races", "get_race_cabinet"]);
    let (_, listed) = rpc(&server, &writer, "tools/list", json!({})).await;
    assert_eq!(
        names(&listed),
        [
            "find_races",
            "get_race_cabinet",
            "apply_race_changes",
            "create_race_upload_link"
        ]
    );
    for name in ["apply_race_changes", "create_race_upload_link"] {
        let params = json!({"name": name, "arguments": {}});
        let (status, _) = rpc(&server, &reader, "tools/call", params).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{name}");
    }

    let found = ok(&server, &reader, "find_races", json!({"q": event["name"]})).await;
    assert_eq!(found["events"][0]["id"], event["id"]);
    let date = json!({"from": event["firstDate"]});
    let found = ok(&server, &reader, "find_races", date).await;
    assert!(
        found["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["id"] == event["id"])
    );
    let page = ok(
        &server,
        &reader,
        "find_races",
        json!({"eventId": event["id"]}),
    )
    .await;
    assert_eq!(page["entry"]["id"], json!(entry));
    let mine = ok(&server, &reader, "get_race_cabinet", json!({})).await;
    assert_eq!(mine["entries"][0]["id"], json!(entry));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_batch_saves_all_or_nothing_and_later_operations_use_refs() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let friend = runner(&server.pool).await;
    let token_ = token(&server, &me, WRITE).await;
    let (name, date) = (unique("งาน"), day(19));
    let mut add = event_fields(&name, &date);
    add["op"] = json!("add_event");
    add["ref"] = json!("new");

    let bad = json!({"op": "update_entry", "entryId": "nothing", "bib": "1"});
    let unknown = json!({"op": "delete_entry", "entryId": "nothing", "extra": 1, "confirm": true});
    let text = refused(&server, &token_, json!([add, bad, unknown])).await;
    assert!(
        text.starts_with("INVALID_RACE_BATCH: nothing was saved."),
        "{text}"
    );
    let errors: Value = serde_json::from_str(&text[text.find('{').unwrap()..]).unwrap();
    assert_eq!(errors["errors"][0]["index"], 1);
    assert_eq!(errors["errors"][1]["index"], 2);
    let found = ok(&server, &token_, "find_races", json!({"q": name})).await;
    assert_eq!(found["events"], json!([]));

    let results = apply(
        &server,
        &token_,
        json!([
            add,
            {"op": "enter_race", "eventId": "new", "ref": "mine"},
            {"op": "update_entry", "entryId": "mine", "status": "finished", "officialTimeSeconds": 2900, "rankOverall": 7},
        ]),
    )
    .await;
    let (event, entry) = (id(&results[0]), id(&results[1]));
    let shown = web(
        &server,
        "GET",
        &format!("/api/v2/race-entries/{entry}"),
        &me,
        None,
    )
    .await;
    assert_eq!(shown["event"]["id"], json!(event));
    assert_eq!(shown["officialTimeSeconds"], 2900);
    assert_eq!(shown["rankOverall"], 7);

    // The same race again comes back as similar until the caller says it is another one.
    add.as_object_mut().unwrap().remove("ref");
    let text = refused(&server, &token_, json!([add])).await;
    assert!(
        text.contains("SIMILAR_RACE_EVENTS") && text.contains(&event),
        "{text}"
    );
    add["notDuplicate"] = json!(true);
    let second = apply(&server, &token_, json!([add])).await;
    assert_ne!(second[0]["id"], json!(event));

    // An event others use is changed by proposal, as on the web.
    let theirs = token(&server, &friend, WRITE).await;
    let results = apply(
        &server,
        &theirs,
        json!([{"op": "edit_event", "eventId": event, "version": 1, "venue": "สนามกีฬา"}]),
    )
    .await;
    assert_eq!(results[0]["result"], "proposed");
    let page = ok(&server, &theirs, "find_races", json!({"eventId": event})).await;
    assert_eq!(page["proposal"]["status"], "pending");
    assert_eq!(page["event"]["venue"], Value::Null);
}

#[tokio::test(flavor = "multi_thread")]
async fn every_confirmation_rule_refuses_without_the_flag_and_applies_with_it() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let friend = runner(&server.pool).await;
    make_editor(&server.pool, &me).await;
    let token_ = token(&server, &me, WRITE).await;

    let unused = event(&server, &me).await;
    let doomed = enter(&server, &me, &event(&server, &me).await).await;
    let shared = enter(&server, &me, &event(&server, &me).await).await;
    let photo = attach(&server, &token_, &shared, "photo", &jpeg()).await;
    let paper = attach(&server, &token_, &shared, "document", PDF).await;
    let hidden = event(&server, &me).await;
    let (duplicate, survivor) = (event(&server, &me).await, event(&server, &me).await);
    let versioned = event(&server, &me).await;
    let path = format!("/api/v2/race-events/{}", id(&versioned));
    web(
        &server,
        "PATCH",
        &path,
        &me,
        Some(json!({"version": 1, "venue": "ใหม่"})),
    )
    .await;
    let page = ok(
        &server,
        &token_,
        "find_races",
        json!({"eventId": versioned["id"]}),
    )
    .await;
    let first = page["moderation"]["history"]
        .as_array()
        .unwrap()
        .iter()
        .find(|h| h["action"] == "added")
        .unwrap()["id"]
        .clone();
    let proposed = event(&server, &me).await;
    let path = format!("/api/v2/race-events/{}", id(&proposed));
    let proposal = web(
        &server,
        "PATCH",
        &path,
        &friend,
        Some(json!({"version": 1, "venue": "เสนอ"})),
    )
    .await;

    // A run confirmed elsewhere, an entry holding another run, a rejected event, a Run Type the runner set.
    let (from, to) = (event(&server, &me).await, event(&server, &me).await);
    let moved = run_on(&server, &me, &from).await;
    let held = event(&server, &me).await;
    let (old, new) = (
        run_on(&server, &me, &held).await,
        run_on(&server, &me, &held).await,
    );
    let turned = event(&server, &me).await;
    let rejected = run_on(&server, &me, &turned).await;
    let typed_event = event(&server, &me).await;
    let typed = run_on(&server, &me, &typed_event).await;
    let linked_event = event(&server, &me).await;
    let linked = run_on(&server, &me, &linked_event).await;
    apply(
        &server,
        &token_,
        json!([
            {"op": "link_run", "activityId": moved, "eventId": from["id"]},
            {"op": "link_run", "activityId": old, "eventId": held["id"]},
            {"op": "link_run", "activityId": rejected, "eventId": turned["id"]},
            {"op": "link_run", "activityId": linked, "eventId": linked_event["id"]},
            {"op": "reject_run", "activityId": rejected, "confirm": true},
        ]),
    )
    .await;
    let types = web(&server, "GET", "/api/v2/run-types", &me, None).await;
    let easy = types["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] != "Race")
        .unwrap()["id"]
        .clone();
    let path = format!("/api/v2/runs/{typed}/run-type");
    web(&server, "PUT", &path, &me, Some(json!({"runTypeId": easy}))).await;

    let enter_with = |event: &Value, field: &str| {
        let mut op = json!({"op": "enter_race", "eventId": event["id"]});
        op[field] = json!(true);
        op
    };
    let update = |field: &str, value: Value| {
        let mut op = json!({"op": "update_entry", "entryId": shared});
        op[field] = value;
        op
    };
    let cabinet = unique("ตู้");
    let operations = [
        json!({"op": "delete_event", "eventId": unused["id"]}),
        json!({"op": "delete_entry", "entryId": doomed}),
        json!({"op": "delete_file", "fileId": paper}),
        json!({"op": "decide_proposal", "proposalId": proposal["proposal"]["id"], "decision": "reject"}),
        json!({"op": "hide_event", "eventId": hidden["id"]}),
        json!({"op": "hide_event", "eventId": hidden["id"], "hidden": false}),
        json!({"op": "merge_events", "eventId": duplicate["id"], "into": survivor["id"]}),
        json!({"op": "restore_event", "eventId": versioned["id"], "historyId": first}),
        enter_with(&event(&server, &me).await, "isPublic"),
        enter_with(&event(&server, &me).await, "showBib"),
        enter_with(&event(&server, &me).await, "showBeforeRace"),
        update("isPublic", json!(true)),
        update("isPublic", Value::Null),
        update("showBib", json!(true)),
        update("showBeforeRace", json!(true)),
        json!({"op": "update_file", "fileId": photo, "isPublic": true}),
        json!({"op": "update_cabinet", "name": cabinet}),
        json!({"op": "update_cabinet", "isPublic": true}),
        json!({"op": "link_run", "activityId": moved, "eventId": to["id"]}),
        json!({"op": "link_run", "activityId": new, "eventId": held["id"]}),
        json!({"op": "link_run", "activityId": rejected, "eventId": turned["id"]}),
        json!({"op": "link_run", "activityId": typed, "eventId": typed_event["id"]}),
        json!({"op": "reject_run", "activityId": linked}),
    ];
    for mut operation in operations {
        let text = refused(&server, &token_, json!([operation])).await;
        assert!(
            text.contains("CONFIRM_REQUIRED") && text.contains("Ask the runner"),
            "{operation}: {text}"
        );
        operation["confirm"] = json!(true);
        apply(&server, &token_, json!([operation])).await;
    }

    // What makes nothing public and replaces nothing needs no flag.
    apply(
        &server,
        &token_,
        json!([
            {"op": "update_entry", "entryId": shared, "isPublic": false, "showBib": false, "coverFileId": photo, "bib": "7"},
            {"op": "update_file", "fileId": photo, "isPublic": false},
            {"op": "update_cabinet", "name": unique("ตู้"), "isPublic": false, "pictureId": null},
        ]),
    )
    .await;
    let mine = ok(
        &server,
        &token_,
        "get_race_cabinet",
        json!({"entryId": shared}),
    )
    .await;
    assert_eq!(mine["coverFileId"], json!(photo));
    assert_eq!(mine["bib"], "7");
}

#[tokio::test(flavor = "multi_thread")]
async fn activities_carry_the_race_of_the_runners_own_runs() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let token_ = token(&server, &me, WRITE).await;
    let bytes = include_bytes!("fixtures/runs/garmin_run.fit");
    let admission = jobs::import_admission(&server.pool).await.unwrap();
    let mut document = jobs::decode_import(
        &server.pool,
        bytes,
        std::future::pending(),
        Some(admission.decoder_hold().unwrap()),
    )
    .await
    .unwrap();
    document.protect_cpu(&admission);
    let accepted = store::accept_spool(&server.pool, me.id, bytes, document, admission.holder())
        .await
        .unwrap();
    drop(admission);
    for _ in 0..64 {
        if !jobs::run_once(&server.pool).await.unwrap() {
            break;
        }
    }
    let run = accepted.activity_id.to_string();
    let date: String =
        sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
            .bind(&run)
            .fetch_one(&server.pool)
            .await
            .unwrap();
    let name = unique("งาน");
    let mut add = event_fields(&name, &date);
    add["province"] = Value::Null;
    add["country"] = json!("ญี่ปุ่น");
    add["city"] = json!("โตเกียว");
    let event = add_event(&server.app, &me, add).await;

    let before = ok(&server, &token_, "get_activity", json!({"activityId": run})).await;
    assert!(before["activities"][0].get("raceName").is_none());
    let link = json!([{"op": "link_run", "activityId": run, "eventId": event["id"]}]);
    apply(&server, &token_, link).await;

    let state = ok(&server, &token_, "find_races", json!({"activityId": run})).await;
    assert_eq!(state["race"]["link"], "confirmed");
    let listed = ok(&server, &token_, "list_activities", json!({})).await;
    let detail = ok(&server, &token_, "get_activity", json!({"activityId": run})).await;
    for activity in [&listed["activities"][0], &detail["activities"][0]] {
        assert_eq!(
            activity["raceName"],
            json!({"name": name, "source": "event"})
        );
        assert_eq!(activity["raceEvent"]["id"], event["id"]);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_upload_link_is_single_use_short_lived_and_bound_to_its_account() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let friend = runner(&server.pool).await;
    let mine = event(&server, &me).await;
    let entry = enter(&server, &me, &mine).await;
    let token_ = token(&server, &me, WRITE).await;
    let theirs = token(&server, &friend, WRITE).await;
    let certificate = json!({"entryId": entry, "category": "certificate"});

    let text = err(
        &server,
        &theirs,
        "create_race_upload_link",
        certificate.clone(),
    )
    .await;
    assert!(text.contains("NOT_FOUND"), "{text}");

    let link = ok(
        &server,
        &token_,
        "create_race_upload_link",
        certificate.clone(),
    )
    .await;
    // For an AI that cannot send files.
    assert_eq!(link["pageUrl"], format!("{ORIGIN}/cabinet/entries/{entry}"));
    let lifetime = chrono::DateTime::parse_from_rfc3339(link["expiresAt"].as_str().unwrap())
        .unwrap()
        .signed_duration_since(chrono::Utc::now());
    assert!((590..=600).contains(&lifetime.num_seconds()), "{lifetime}");
    let path = upload_path(&link);
    let (status, _) = upload(&server, &path, b"not a picture").await;
    assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
    let (status, file) = upload(&server, &path, PDF).await;
    assert_eq!(status, StatusCode::CREATED, "{file}");
    assert_eq!(file["category"], "certificate");
    assert_eq!(upload(&server, &path, PDF).await.0, StatusCode::NOT_FOUND);

    let link = ok(
        &server,
        &token_,
        "create_race_upload_link",
        certificate.clone(),
    )
    .await;
    let path = upload_path(&link);
    let secret = path.rsplit('/').next().unwrap();
    sqlx::query(
        "UPDATE race_upload_links SET expires_at=now() - interval '1 second' WHERE token_hash=$1",
    )
    .bind(hash_token(secret))
    .execute(&server.pool)
    .await
    .unwrap();
    assert_eq!(upload(&server, &path, PDF).await.0, StatusCode::NOT_FOUND);

    let cover = ok(
        &server,
        &token_,
        "create_race_upload_link",
        json!({"eventId": mine["id"]}),
    )
    .await;
    let (status, applied) = upload(&server, &upload_path(&cover), &jpeg()).await;
    assert_eq!(status, StatusCode::CREATED, "{applied}");
    let picture = json!({"cabinetPicture": true});
    let link = ok(&server, &token_, "create_race_upload_link", picture).await;
    let (status, _) = upload(&server, &upload_path(&link), &jpeg()).await;
    assert_eq!(status, StatusCode::CREATED);
    let own = ok(&server, &token_, "get_race_cabinet", json!({})).await;
    assert!(own["cabinet"]["picture"]["id"].is_string());

    let link = ok(&server, &token_, "create_race_upload_link", certificate).await;
    sqlx::query("UPDATE users SET status='Suspended' WHERE id=$1")
        .bind(me.id.to_string())
        .execute(&server.pool)
        .await
        .unwrap();
    assert_eq!(
        upload(&server, &upload_path(&link), PDF).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn cabinets_answer_over_mcp_exactly_as_the_web_answers_the_same_runner() {
    let server = server().await;
    let owner = runner(&server.pool).await;
    let viewer = runner(&server.pool).await;
    let write = token(&server, &owner, WRITE).await;
    let read = token(&server, &viewer, "activities:read").await;

    let public = enter(&server, &owner, &event(&server, &owner).await).await;
    let private = enter(&server, &owner, &event(&server, &owner).await).await;
    let future = add_event(&server.app, &owner, event_fields(&unique("งาน"), &day(29))).await;
    // Not run yet, so it is entered as planned.
    let body = json!({"eventId": future["id"]});
    let upcoming = id(&web(&server, "POST", "/api/v2/race-entries", &owner, Some(body)).await);
    let name = unique("ตู้");
    apply(
        &server,
        &write,
        json!([
            {"op": "update_entry", "entryId": private, "isPublic": false},
            {"op": "update_cabinet", "name": name, "confirm": true},
        ]),
    )
    .await;

    let own = ok(&server, &write, "get_race_cabinet", json!({})).await;
    let shown = web(&server, "GET", "/api/v2/race-entries", &owner, None).await;
    // Race Replay is drawn only in the web app, so MCP leaves out its flag.
    let mut shown = shown;
    for entry in shown["entries"].as_array_mut().unwrap() {
        assert_eq!(
            entry.as_object_mut().unwrap().remove("raceReplay"),
            Some(json!(false))
        );
    }
    for unlinked in shown["unlinkedRaces"].as_array_mut().unwrap() {
        unlinked["race"]
            .as_object_mut()
            .unwrap()
            .remove("raceReplay");
    }
    for key in ["entries", "pbs", "cabinet", "usage", "unlinkedRaces"] {
        assert_eq!(own[key], shown[key], "{key}");
    }
    let cabinet = own["cabinet"]["id"].as_str().unwrap().to_owned();

    let found = ok(&server, &read, "get_race_cabinet", json!({"q": name})).await;
    let path = format!(
        "/api/v2/race-cabinets?q={}",
        url::form_urlencoded::byte_serialize(name.as_bytes()).collect::<String>()
    );
    assert_eq!(found, web(&server, "GET", &path, &viewer, None).await);
    assert_eq!(found["cabinets"][0]["id"], json!(cabinet));

    let view = ok(
        &server,
        &read,
        "get_race_cabinet",
        json!({"cabinetId": cabinet}),
    )
    .await;
    let path = format!("/api/v2/race-cabinets/{cabinet}");
    let page = web(&server, "GET", &path, &viewer, None).await;
    for key in ["cabinet", "entries", "pbs"] {
        assert_eq!(view[key], page[key], "{key}");
    }
    assert_eq!(view["entries"].as_array().unwrap().len(), 1);
    assert_eq!(view["entries"][0]["id"], json!(public));
    assert_eq!(view["entries"][0]["bib"], Value::Null);

    // A photo turned into a pre-race document through MCP leaves what others see.
    let photo = attach(&server, &write, &public, "photo", &jpeg()).await;
    let one = json!({"cabinetId": cabinet, "entryId": public});
    let seen = ok(&server, &read, "get_race_cabinet", one.clone()).await;
    assert_eq!(seen["files"].as_array().unwrap().len(), 1, "{seen}");
    let document = json!([{"op": "update_file", "fileId": photo, "category": "document"}]);
    apply(&server, &write, document).await;
    let seen = ok(&server, &read, "get_race_cabinet", one).await;
    assert_eq!(seen["files"], json!([]), "{seen}");
    let one = json!({"cabinetId": cabinet, "entryId": public});
    let entry = ok(&server, &read, "get_race_cabinet", one).await;
    assert_eq!(
        entry,
        web(
            &server,
            "GET",
            &format!("{path}/entries/{public}"),
            &viewer,
            None
        )
        .await
    );
    for unseen in [&private, &upcoming] {
        let one = json!({"cabinetId": cabinet, "entryId": unseen});
        let text = err(&server, &read, "get_race_cabinet", one).await;
        assert!(text.contains("NOT_FOUND"), "{text}");
    }

    // A second listed cabinet, and the Test Account looking: the same rows in the same order as the web.
    let second = runner(&server.pool).await;
    enter(&server, &second, &event(&server, &second).await).await;
    let body = json!({"name": format!("{name} สอง")});
    let listed = web(
        &server,
        "PATCH",
        "/api/v2/race-cabinet",
        &second,
        Some(body),
    )
    .await;
    let other_cabinet = id(&listed);
    let tester = test_account(&server.pool).await;
    let tester_token = token(&server, &tester, "activities:read").await;
    let search = format!(
        "/api/v2/race-cabinets?q={}",
        url::form_urlencoded::byte_serialize(name.as_bytes()).collect::<String>()
    );
    let page_of = format!("/api/v2/race-cabinets/{cabinet}");
    for (who, its_token) in [(&viewer, &read), (&tester, &tester_token)] {
        let found = ok(&server, its_token, "get_race_cabinet", json!({"q": name})).await;
        assert_eq!(found["cabinets"].as_array().unwrap().len(), 2, "{found}");
        assert_eq!(found, web(&server, "GET", &search, who, None).await);
        let one = json!({"cabinetId": cabinet});
        let view = ok(&server, its_token, "get_race_cabinet", one).await;
        let page = web(&server, "GET", &page_of, who, None).await;
        for key in ["cabinet", "entries", "pbs"] {
            assert_eq!(view[key], page[key], "{key}");
        }
    }

    // An owner who has not accepted the current Privacy Policy is shown to no one.
    sqlx::query("UPDATE users SET privacy_version='2000-01-01' WHERE id=$1")
        .bind(second.id.to_string())
        .execute(&server.pool)
        .await
        .unwrap();
    let found = ok(&server, &read, "get_race_cabinet", json!({"q": name})).await;
    assert_eq!(found["cabinets"].as_array().unwrap().len(), 1, "{found}");
    assert_eq!(found, web(&server, "GET", &search, &viewer, None).await);
    let one = json!({"cabinetId": other_cabinet});
    let text = err(&server, &read, "get_race_cabinet", one).await;
    assert!(text.contains("NOT_FOUND"), "{text}");
    let path = format!("/api/v2/race-cabinets/{other_cabinet}");
    let (status, _) = send(&server.app, "GET", &path, &viewer, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = rpc(&server, "nobody", "tools/list", json!({})).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    sqlx::query("UPDATE users SET status='Suspended' WHERE id=$1")
        .bind(owner.id.to_string())
        .execute(&server.pool)
        .await
        .unwrap();
    let found = ok(&server, &read, "get_race_cabinet", json!({"q": name})).await;
    assert_eq!(found["cabinets"], json!([]));
    let text = err(
        &server,
        &read,
        "get_race_cabinet",
        json!({"cabinetId": cabinet}),
    )
    .await;
    assert!(text.contains("NOT_FOUND"), "{text}");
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

#[tokio::test(flavor = "multi_thread")]
async fn no_answer_holds_a_start_learned_from_another_runners_run() {
    let server = server().await;
    let donor = runner(&server.pool).await;
    let me = runner(&server.pool).await;
    let date = day(19);
    let event = add_event(&server.app, &me, event_fields(&unique("งาน"), &date)).await;
    let at = spot();
    let theirs = run_at(&server, &donor, &date, at).await;
    let path = format!("/api/v2/runs/{theirs}/race");
    let confirm = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"]});
    web(&server, "PUT", &path, &donor, Some(confirm)).await;
    let mine = run_at(&server, &me, &date, at).await;
    make_race(&server.app, &me, &mine).await;
    let token_ = token(&server, &me, WRITE).await;

    let race = ok(&server, &token_, "find_races", json!({"activityId": mine})).await;
    // Only the learned start can have chosen it: the event has no pin.
    assert_eq!(race["race"]["link"], "auto", "{race}");
    let page = ok(
        &server,
        &token_,
        "find_races",
        json!({"eventId": event["id"]}),
    )
    .await;
    assert_eq!(page["runnerCount"], 0, "{page}");
    for answer in [&race, &page] {
        for learned in [at.0, at.1] {
            assert!(!holds_number(answer, learned), "{answer}");
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_large_cabinet_comes_in_pages_under_the_result_limit() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let token_ = token(&server, &me, WRITE).await;
    let mut entered = Vec::new();
    for _ in 0..30 {
        let body = race_support::event_body(&unique("งาน"), &day(19), &[5_000; 10]);
        let event = add_event(&server.app, &me, body).await;
        entered.push(enter(&server, &me, &event).await);
    }

    let (mut seen, mut offset) = (Vec::new(), json!(0));
    while !offset.is_null() {
        let result = tool(
            &server,
            &token_,
            "get_race_cabinet",
            json!({"offset": offset}),
        )
        .await;
        assert_eq!(result["isError"], false, "{result}");
        assert!(
            result["content"][0]["text"]
                .as_str()
                .unwrap()
                .chars()
                .count()
                <= 40_000
        );
        let page = &result["structuredContent"];
        assert_eq!(page["total"], 30);
        seen.extend(page["entries"].as_array().unwrap().iter().map(id));
        offset = page["nextOffset"].clone();
    }
    seen.sort();
    entered.sort();
    assert_eq!(seen, entered);
}

#[tokio::test(flavor = "multi_thread")]
async fn moderation_follows_the_role_at_the_time_of_each_call() {
    let server = server().await;
    let editor = runner(&server.pool).await;
    let adder = runner(&server.pool).await;
    make_editor(&server.pool, &editor).await;
    let event = event(&server, &adder).await;
    let write = token(&server, &editor, WRITE).await;
    let read = token(&server, &editor, "activities:read").await;

    // Who added it is shown only to a moderator whose token may write.
    let page = ok(
        &server,
        &write,
        "find_races",
        json!({"eventId": event["id"]}),
    )
    .await;
    assert_eq!(page["moderation"]["adder"]["email"], json!(adder.email()));
    let page = ok(
        &server,
        &read,
        "find_races",
        json!({"eventId": event["id"]}),
    )
    .await;
    assert!(page.get("moderation").is_none());
    err(&server, &read, "find_races", json!({"proposals": true})).await;
    ok(&server, &write, "find_races", json!({"proposals": true})).await;

    let hide = json!([{"op": "hide_event", "eventId": event["id"], "confirm": true}]);
    apply(&server, &write, hide.clone()).await;
    let hidden = ok(
        &server,
        &write,
        "find_races",
        json!({"hidden": true, "q": event["name"]}),
    )
    .await;
    assert_eq!(hidden["events"][0]["id"], event["id"]);

    sqlx::query("UPDATE users SET race_editor=false WHERE id=$1")
        .bind(editor.id.to_string())
        .execute(&server.pool)
        .await
        .unwrap();
    let text = refused(&server, &write, hide).await;
    assert!(text.contains("NOT_RACE_EDITOR"), "{text}");
    for arguments in [json!({"proposals": true}), json!({"hidden": true})] {
        let text = err(&server, &write, "find_races", arguments).await;
        assert!(text.contains("NOT_RACE_EDITOR"), "{text}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_from_an_upload_link_keeps_an_unlinked_entry() {
    let server = server().await;
    let me = runner(&server.pool).await;
    let token_ = token(&server, &me, WRITE).await;
    let event = event(&server, &me).await;
    let run = run_on(&server, &me, &event).await;
    let link = json!([{"op": "link_run", "activityId": run, "eventId": event["id"],
        "distanceId": event["distances"][0]["id"]}]);
    let entry = id(&apply(&server, &token_, link).await[0]);
    attach(&server, &token_, &entry, "photo", &jpeg()).await;
    apply(
        &server,
        &token_,
        json!([{"op": "reject_run", "activityId": run, "confirm": true}]),
    )
    .await;
    let path = format!("/api/v2/race-entries/{entry}");
    let kept = web(&server, "GET", &path, &me, None).await;
    assert_eq!(
        (&kept["status"], &kept["activityId"]),
        (&json!("planned"), &Value::Null)
    );
    assert_eq!(kept["files"].as_array().unwrap().len(), 1, "{kept}");
}

mod race_support;

use axum::{Router, http::StatusCode};
use chrono::TimeDelta;
use garmin_fit_extractor_api::races::today;
use race_support::{
    Runner, add_event, app, event_body, make_editor, runner, seed_run, send, test_account,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::cmp::Reverse;
use uuid::Uuid;

const PHRAE: (&str, (f64, f64)) = ("TH-54", (18.1446, 100.1403));
const RANONG: (&str, (f64, f64)) = ("TH-85", (9.9658, 98.635));
const SATUN: (&str, (f64, f64)) = ("TH-91", (6.6238, 100.067));

fn tag() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_owned()
}

fn day(offset: i64) -> String {
    (today() + TimeDelta::days(offset)).to_string()
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap()
}

fn id(event: &Value) -> &str {
    text(event, "id")
}

fn ids(events: &[Value]) -> Vec<&str> {
    events.iter().map(id).collect()
}

fn names(events: &[Value]) -> Vec<&str> {
    events.iter().map(|e| text(e, "name")).collect()
}

async fn event(
    app: &Router,
    who: &Runner,
    name: &str,
    (first, last): (i64, i64),
    province: &str,
    meters: &[i32],
) -> Value {
    let mut body = event_body(name, &day(first), meters);
    body["lastDate"] = json!(day(last));
    body["province"] = json!(province);
    add_event(app, who, body).await
}

async fn get(app: &Router, who: &Runner, path: &str) -> Value {
    let (status, body) = send(app, "GET", path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn list(app: &Router, who: &Runner, params: &[(&str, &str)]) -> Value {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(params)
        .finish();
    get(app, who, &format!("/api/v2/race-events/list?{query}")).await
}

async fn all(app: &Router, who: &Runner, params: &[(&str, &str)]) -> Vec<Value> {
    let mut found = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut asked = params.to_vec();
        if let Some(cursor) = &cursor {
            asked.push(("cursor", cursor));
        }
        let page = list(app, who, &asked).await;
        found.extend(page["events"].as_array().unwrap().clone());
        cursor = page["nextCursor"].as_str().map(str::to_owned);
        if cursor.is_none() {
            return found;
        }
    }
}

async fn next(app: &Router, who: &Runner) -> Value {
    get(app, who, "/api/v2/race-events/next").await["next"].clone()
}

async fn enter(app: &Router, who: &Runner, event: &Value, distance: usize, status: &str) -> String {
    let body = json!({"eventId": id(event), "distanceId": event["distances"][distance]["id"], "status": status});
    let (code, entry) = send(app, "POST", "/api/v2/race-entries", who, Some(body)).await;
    assert_eq!(code, StatusCode::CREATED, "{entry}");
    text(&entry, "id").to_owned()
}

async fn hide(app: &Router, editor: &Runner, event: &Value) {
    let path = format!("/api/v2/race-moderation/events/{}/hidden", id(event));
    let (status, body) = send(app, "POST", &path, editor, Some(json!({"hidden": true}))).await;
    assert!(status.is_success(), "{body}");
}

async fn merge(app: &Router, editor: &Runner, event: &Value, into: &Value) {
    let path = format!("/api/v2/race-moderation/events/{}/merge", id(event));
    let body = json!({"into": id(into)});
    let (status, body) = send(app, "POST", &path, editor, Some(body)).await;
    assert!(status.is_success(), "{body}");
}

async fn run_at(pool: &PgPool, who: &Runner, (lat, lon): (f64, f64)) {
    seed_run(pool, who, &day(0), Some((lat, lon)), 5000.0, 1800.0).await;
}

async fn hide_events_in(pool: &PgPool, province: &str) {
    sqlx::query("UPDATE race_events SET hidden_at=now() WHERE province=$1")
        .bind(province)
        .execute(pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn upcoming_events_come_soonest_first_and_past_ones_only_with_a_search() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let tag = tag();
    let name = |label: &str| format!("วิ่ง{tag}บางแสน {label}");
    let add =
        async |label: &str, span| event(&app, &who, &name(label), span, "TH-30", &[10000]).await;
    let later_b = add("b", (5, 5)).await;
    let later_a = add("a", (5, 5)).await;
    let later_twin = add("a", (5, 5)).await;
    let running = add("running", (-2, 1)).await;
    let today_event = add("today", (0, 0)).await;
    let last_week = add("z last week", (-7, -7)).await;
    let yesterday = add("yesterday", (-3, -1)).await;

    let mut twins = [id(&later_a), id(&later_twin)];
    twins.sort();
    let expected = [
        id(&running),
        id(&today_event),
        twins[0],
        twins[1],
        id(&later_b),
        id(&yesterday),
        id(&last_week),
    ];
    let q = format!("{}บาง", tag.to_uppercase());
    let found = list(&app, &who, &[("q", &q)]).await;
    let events = found["events"].as_array().unwrap();
    assert_eq!(ids(events), expected);
    let past: Vec<_> = events
        .iter()
        .map(|e| e["past"].as_bool().unwrap())
        .collect();
    assert_eq!(past, [false, false, false, false, false, true, true]);
    assert_eq!(found["today"], day(0));
    assert_eq!(found["nextCursor"], Value::Null);
    let mut first = events[0].clone();
    let fields = first.as_object_mut().unwrap();
    assert_eq!(fields.remove("mine"), Some(json!(false)));
    assert_eq!(fields.remove("past"), Some(json!(false)));
    assert_eq!(first, running);

    for q in ["", "   "] {
        let found = all(&app, &who, &[("provinces", "TH-30"), ("q", q)]).await;
        let found = ids(&found);
        for event in [&running, &today_event, &later_a] {
            assert!(found.contains(&id(event)), "{found:?}");
        }
        for event in [&yesterday, &last_week] {
            assert!(!found.contains(&id(event)), "{found:?}");
        }
    }
}

#[tokio::test]
async fn pages_run_from_upcoming_into_past_events_without_a_gap() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let tag = tag();
    let mut upcoming = Vec::new();
    let mut past = Vec::new();
    for at in 0..25 {
        let span = (1 + at / 7, 1 + at / 7);
        let name = format!("{tag} {}", at % 2);
        upcoming.push(event(&app, &who, &name, span, "TH-30", &[10000]).await);
    }
    for at in 0..20 {
        let span = (-1 - at / 7, -1 - at / 7);
        let name = format!("{tag} {}", at % 2);
        past.push(event(&app, &who, &name, span, "TH-30", &[10000]).await);
    }
    let key = |e: &Value, date: &str| {
        (
            text(e, date).to_owned(),
            text(e, "name").to_owned(),
            id(e).to_owned(),
        )
    };
    upcoming.sort_by_key(|e| key(e, "firstDate"));
    past.sort_by_key(|e| {
        let (date, name, id) = key(e, "lastDate");
        (Reverse(date), name, id)
    });
    let expected: Vec<&str> = upcoming.iter().chain(&past).map(id).collect();

    let mut seen: Vec<Value> = Vec::new();
    let mut cursor: Option<String> = None;
    for (number, size) in [20, 20, 5].into_iter().enumerate() {
        let mut asked = vec![("q", tag.as_str())];
        if let Some(cursor) = &cursor {
            asked.push(("cursor", cursor));
        }
        let page = list(&app, &who, &asked).await;
        let events = page["events"].as_array().unwrap();
        assert_eq!(events.len(), size);
        assert_eq!(page["today"], day(0));
        assert_eq!(page["frequentProvinces"].is_null(), number > 0, "{page}");
        seen.extend(events.clone());
        cursor = page["nextCursor"].as_str().map(str::to_owned);
        assert_eq!(cursor.is_none(), number == 2);
    }
    assert_eq!(ids(&seen), expected);
    assert!(
        seen.iter()
            .enumerate()
            .all(|(at, e)| e["past"] == (at >= 25))
    );
}

#[tokio::test]
async fn when_past_lists_only_past_events_latest_last_day_first() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let tag = tag();
    let mut past = Vec::new();
    for at in 0..23 {
        // Every third day, and a name shared by half, so that name and id break ties.
        let span = (-4 - at / 3, -1 - at / 3);
        let name = format!("{tag} {}", at % 2);
        past.push(event(&app, &who, &name, span, "TH-30", &[10000]).await);
    }
    let other = format!("{tag} other");
    let other = event(&app, &who, &other, (-2, -2), "TH-40", &[42195]).await;
    // Neither of these is over: one starts tomorrow, one ends today.
    let soon = format!("{tag} soon");
    event(&app, &who, &soon, (1, 1), "TH-30", &[10000]).await;
    let running = format!("{tag} running");
    event(&app, &who, &running, (-1, 0), "TH-30", &[10000]).await;
    let order = |events: &mut Vec<Value>| {
        events.sort_by_key(|e| {
            (
                Reverse(text(e, "lastDate").to_owned()),
                text(e, "name").to_owned(),
                id(e).to_owned(),
            )
        })
    };

    let asked = [
        ("q", tag.as_str()),
        ("when", "past"),
        ("provinces", "TH-30"),
    ];
    let seen = all(&app, &who, &asked).await;
    order(&mut past);
    assert_eq!(ids(&seen), ids(&past));
    assert!(seen.iter().all(|e| e["past"] == true));

    let narrowed = [
        ("q", tag.as_str()),
        ("when", "past"),
        ("groups", "marathon"),
    ];
    assert_eq!(ids(&all(&app, &who, &narrowed).await), [id(&other)]);

    // Without a search too.
    let first = list(&app, &who, &[("when", "past")]).await;
    assert!(
        first["events"]
            .as_array()
            .unwrap()
            .iter()
            .all(|e| e["past"] == true)
    );

    // A cursor stays with its own list.
    let past_page = list(&app, &who, &[("q", &tag), ("when", "past")]).await;
    let past_cursor = text(&past_page, "nextCursor");
    let upcoming_page = list(&app, &who, &[("q", &tag), ("when", "upcoming")]).await;
    let upcoming_cursor = text(&upcoming_page, "nextCursor");
    for query in [
        format!("q={tag}&cursor={past_cursor}"),
        format!("q={tag}&when=past&cursor={upcoming_cursor}"),
        "when=soon".to_owned(),
        "when=".to_owned(),
    ] {
        let path = format!("/api/v2/race-events/list?{query}");
        let (status, body) = send(&app, "GET", &path, &who, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query} {body}");
    }
}

#[tokio::test]
async fn provinces_abroad_name_and_distance_groups_narrow_the_list_together() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let tag = tag();
    let name = |label: &str| format!("{tag} {label}");
    event(&app, &who, &name("korat"), (1, 1), "TH-30", &[5000]).await;
    event(&app, &who, &name("khon kaen"), (2, 2), "TH-40", &[21000]).await;
    event(&app, &who, &name("chiang mai"), (3, 3), "TH-50", &[21000]).await;
    event(&app, &who, &name("korat past"), (-1, -1), "TH-30", &[21000]).await;
    event(
        &app,
        &who,
        &name("khon kaen past"),
        (-2, -2),
        "TH-40",
        &[5000],
    )
    .await;
    let mut abroad = event_body(&name("tokyo"), &day(4), &[42195]);
    abroad["province"] = Value::Null;
    abroad["country"] = json!("Japan");
    abroad["city"] = json!("Tokyo");
    add_event(&app, &who, abroad).await;

    let cases: [(&str, &str, &[&str]); 6] = [
        (
            "TH-30,TH-40",
            "",
            &["korat", "khon kaen", "korat past", "khon kaen past"],
        ),
        ("abroad", "", &["tokyo"]),
        ("TH-30,abroad", "", &["korat", "tokyo", "korat past"]),
        ("TH-30,TH-40", "half", &["khon kaen", "korat past"]),
        ("abroad", "half", &[]),
        ("", "5k,marathon", &["korat", "tokyo", "khon kaen past"]),
    ];
    for (provinces, groups, expected) in cases {
        let params = [
            ("q", tag.as_str()),
            ("provinces", provinces),
            ("groups", groups),
        ];
        let found = all(&app, &who, &params).await;
        let expected: Vec<String> = expected.iter().map(|label| name(label)).collect();
        assert_eq!(names(&found), expected, "{provinces} {groups}");
    }
    let found = all(&app, &who, &[("provinces", "TH-30"), ("groups", "half")]).await;
    assert!(!names(&found).contains(&name("korat past").as_str()));
}

#[tokio::test]
async fn each_distance_group_holds_its_upper_bound() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let tag = tag();
    let meters = [7000, 7001, 15000, 15001, 25000, 25001, 43000, 43001];
    for (at, meters) in (1..).zip(meters) {
        let name = format!("{tag} {meters}");
        event(&app, &who, &name, (at, at), "TH-30", &[meters]).await;
    }
    let both = format!("{tag} both");
    event(&app, &who, &both, (20, 20), "TH-30", &[5000, 10000, 21000]).await;

    let cases: [(&str, &[&str]); 6] = [
        ("5k", &["7000", "both"]),
        ("10k", &["7001", "15000", "both"]),
        ("half", &["15001", "25000", "both"]),
        ("marathon", &["25001", "43000"]),
        ("ultra", &["43001"]),
        ("5k,10k", &["7000", "7001", "15000", "both"]),
    ];
    for (groups, expected) in cases {
        let found = all(&app, &who, &[("q", &tag), ("groups", groups)]).await;
        let expected: Vec<String> = expected
            .iter()
            .map(|label| format!("{tag} {label}"))
            .collect();
        assert_eq!(names(&found), expected, "{groups}");
    }
}

#[tokio::test]
async fn hidden_merged_and_test_events_are_left_out_of_the_list() {
    let (app, pool) = app().await;
    let (who, editor, test) = (
        runner(&pool).await,
        runner(&pool).await,
        test_account(&pool).await,
    );
    make_editor(&pool, &editor).await;
    let tag = tag();
    let name = |label: &str| format!("{tag} {label}");
    let kept = event(&app, &who, &name("kept"), (1, 1), "TH-30", &[10000]).await;
    let hidden = event(&app, &who, &name("hidden"), (1, 1), "TH-30", &[10000]).await;
    let merged = event(&app, &who, &name("merged"), (1, 1), "TH-30", &[10000]).await;
    let made_up = event(&app, &test, &name("test"), (2, 2), "TH-30", &[10000]).await;
    enter(&app, &who, &hidden, 0, "planned").await;
    hide(&app, &editor, &hidden).await;
    merge(&app, &editor, &merged, &kept).await;

    let found = all(&app, &who, &[("q", &tag)]).await;
    assert_eq!(ids(&found), [id(&kept)]);
    let found = all(&app, &test, &[("q", &tag)]).await;
    assert_eq!(ids(&found), [id(&kept), id(&made_up)]);
}

#[tokio::test]
async fn entered_events_are_marked_and_frequent_provinces_are_the_callers_own() {
    let (app, pool) = app().await;
    let (who, other) = (runner(&pool).await, runner(&pool).await);
    for (start, count) in [
        ((13.7563, 100.5018), 4),
        ((18.7883, 98.9853), 3),
        ((16.4322, 102.8236), 2),
        ((7.8804, 98.3923), 1),
    ] {
        for _ in 0..count {
            run_at(&pool, &who, start).await;
        }
    }
    let tag = tag();
    let first = event(&app, &who, &format!("{tag} a"), (1, 1), "TH-30", &[10000]).await;
    let entered = event(&app, &who, &format!("{tag} b"), (2, 2), "TH-30", &[10000]).await;
    enter(&app, &who, &entered, 0, "planned").await;

    let found = list(&app, &who, &[("q", &tag)]).await;
    assert_eq!(
        found["frequentProvinces"],
        json!(["TH-10", "TH-50", "TH-40"])
    );
    let marked = |page: &Value| -> Vec<(String, bool)> {
        page["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| (id(e).to_owned(), e["mine"].as_bool().unwrap()))
            .collect()
    };
    let (first, entered) = (id(&first).to_owned(), id(&entered).to_owned());
    assert_eq!(
        marked(&found),
        [(first.clone(), false), (entered.clone(), true)]
    );
    let found = list(&app, &other, &[("q", &tag)]).await;
    assert_eq!(found["frequentProvinces"], json!([]));
    assert_eq!(marked(&found), [(first, false), (entered, false)]);
}

#[tokio::test]
async fn an_unknown_province_group_or_cursor_is_refused() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    for query in [
        "provinces=TH-00",
        "provinces=TH-10,japan",
        "groups=3k",
        "groups=5k,all",
        "cursor=",
        "cursor=nonsense",
        "cursor=WyIyMDMwLTEzLTAxIixmYWxzZSwwLCJhIiwiMDAwMDAwMDAtMDAwMC0wMDAwLTAwMDAtMDAwMDAwMDAwMDAwIl0",
    ] {
        let path = format!("/api/v2/race-events/list?{query}");
        let (status, body) = send(&app, "GET", &path, &who, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {body}");
        assert_eq!(body["error"]["code"], "INVALID_RACE_EVENT", "{query}");
    }
}

#[tokio::test]
async fn home_shows_the_runners_own_soonest_race_first() {
    let (app, pool) = app().await;
    let (who, editor) = (runner(&pool).await, runner(&pool).await);
    make_editor(&pool, &editor).await;
    let tag = tag();
    let name = |label: &str| format!("{tag} {label}");
    let two_days = async |label: &str| {
        let mut body = event_body(&name(label), &day(-1), &[5000, 10000]);
        body["lastDate"] = json!(day(6));
        body["distances"] = json!([
            {"meters": 5000, "startDate": day(-1)},
            {"meters": 10000, "startDate": day(5)},
        ]);
        add_event(&app, &who, body).await
    };
    let over = event(&app, &who, &name("over"), (-1, -1), "TH-20", &[10000]).await;
    enter(&app, &who, &over, 0, "planned").await;
    let run_already = two_days("run already").await;
    enter(&app, &who, &run_already, 0, "planned").await;
    event(&app, &who, &name("sooner"), (1, 1), "TH-20", &[10000]).await;
    assert_ne!(next(&app, &who).await["reason"], "entered");

    let later = two_days("later").await;
    let entry = enter(&app, &who, &later, 1, "planned").await;
    let found = next(&app, &who).await;
    assert_eq!(found["reason"], "entered", "{found}");
    assert_eq!(found["event"], later);
    assert_eq!(found["entry"], json!({"id": entry, "raceDate": day(5)}));

    let single = event(&app, &who, &name("single"), (3, 3), "TH-20", &[10000]).await;
    let entry = enter(&app, &who, &single, 0, "planned").await;
    let found = next(&app, &who).await;
    assert_eq!(found["event"], single);
    assert_eq!(found["entry"], json!({"id": entry, "raceDate": day(3)}));

    let open = event(&app, &who, &name("open"), (0, 2), "TH-20", &[5000, 10000]).await;
    let body = json!({"eventId": id(&open)});
    let (status, entry) = send(&app, "POST", "/api/v2/race-entries", &who, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{entry}");
    hide(&app, &editor, &open).await;
    let found = next(&app, &who).await;
    assert_eq!(found["event"]["id"], open["id"], "{found}");
    assert_eq!(
        found["entry"],
        json!({"id": entry["id"], "raceDate": day(2)})
    );
}

#[tokio::test]
async fn home_then_picks_the_soonest_visible_race_where_the_runner_runs() {
    let (app, pool) = app().await;
    let (who, editor, test) = (
        runner(&pool).await,
        runner(&pool).await,
        test_account(&pool).await,
    );
    make_editor(&pool, &editor).await;
    let (province, start) = PHRAE;
    run_at(&pool, &who, start).await;
    hide_events_in(&pool, province).await;
    let tag = tag();
    let name = |label: &str| format!("0 {tag} {label}");
    let add = async |who: &Runner, label: &str, offset| {
        event(
            &app,
            who,
            &name(label),
            (offset, offset),
            province,
            &[10000],
        )
        .await
    };
    let tomorrow = add(&who, "tomorrow", 1).await;
    let today_event = add(&who, "z today", 0).await;
    let hidden = add(&who, "hidden", 0).await;
    hide(&app, &editor, &hidden).await;
    let merged = add(&who, "merged", 0).await;
    merge(&app, &editor, &merged, &tomorrow).await;
    add(&test, "test", 0).await;

    let found = next(&app, &who).await;
    assert_eq!(found["reason"], "near", "{found}");
    assert_eq!(found["event"], today_event);
    assert_eq!(found["entry"], Value::Null);

    enter(&app, &who, &today_event, 0, "dns").await;
    let found = next(&app, &who).await;
    assert_eq!(found["reason"], "near", "{found}");
    assert_eq!(found["event"]["id"], tomorrow["id"]);
}

#[tokio::test]
async fn home_skips_a_running_event_that_already_has_a_result() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let (province, start) = RANONG;
    run_at(&pool, &who, start).await;
    hide_events_in(&pool, province).await;
    let tag = tag();
    let running = event(
        &app,
        &who,
        &format!("0 {tag} a"),
        (0, 1),
        province,
        &[10000],
    )
    .await;
    let after = event(
        &app,
        &who,
        &format!("0 {tag} b"),
        (1, 1),
        province,
        &[10000],
    )
    .await;
    enter(&app, &who, &running, 0, "finished").await;
    let found = next(&app, &who).await;
    assert_eq!(found["reason"], "near", "{found}");
    assert_eq!(found["event"]["id"], after["id"]);
}

#[tokio::test]
async fn home_falls_back_to_a_race_anywhere() {
    let (app, pool) = app().await;
    let (who, runs_nowhere_near) = (runner(&pool).await, runner(&pool).await);
    let added = event(&app, &who, &tag(), (0, 0), "TH-20", &[10000]).await;
    let (province, start) = SATUN;
    run_at(&pool, &runs_nowhere_near, start).await;
    hide_events_in(&pool, province).await;
    event(&app, &who, &tag(), (-1, -1), province, &[10000]).await;

    for who in [&who, &runs_nowhere_near] {
        let found = next(&app, who).await;
        assert_eq!(found["reason"], "anywhere", "{found}");
        assert_eq!(found["entry"], Value::Null);
        assert!(
            text(&found["event"], "firstDate") <= text(&added, "firstDate"),
            "{found}"
        );
        assert!(
            text(&found["event"], "lastDate") >= day(0).as_str(),
            "{found}"
        );
    }
}

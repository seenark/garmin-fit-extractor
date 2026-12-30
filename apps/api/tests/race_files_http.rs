//! Race files and images through the real router: what is accepted, who is shown what, the limits,
//! the upload links and that no bytes outlive their rows.

mod race_support;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use futures_util::{TryStreamExt, future::join_all};
use garmin_fit_extractor_api::{
    app::{AppState, Services, router_with},
    auth::{AuthState, hash_token},
    db,
    races::{
        files::{self, Limits, LinkTarget, RaceFiles},
        store,
    },
};
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use object_store::{ObjectStore, ObjectStoreExt, memory::InMemory, path::Path};
use race_support::{Runner, add_event, event_body, make_editor, runner, send};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{io::Cursor, path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::oneshot;
use tower::ServiceExt;
use uuid::Uuid;

/// The trash queue is one table for every test's store, so tests that empty it take turns.
static TRASH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const PDF: &[u8] = b"%PDF-1.7\n%%EOF\n";

struct Server {
    app: Router,
    pool: PgPool,
    memory: Arc<InMemory>,
    files: RaceFiles,
}

impl Server {
    async fn new(limits: Limits) -> Self {
        let (_, pool) = race_support::app().await;
        let memory = Arc::new(InMemory::new());
        let files = RaceFiles::new(memory.clone(), limits);
        let state = AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        };
        let services = Services {
            race_files: files.clone(),
            ..Default::default()
        };
        let app = router_with(state, PathBuf::from("nonexistent-test-static"), services);
        Self {
            app,
            pool,
            memory,
            files,
        }
    }

    async fn objects(&self) -> usize {
        let all: Vec<_> = self.memory.list(None).try_collect().await.unwrap();
        all.len()
    }

    async fn drain(&self) {
        let store = self.files.0.as_ref().unwrap();
        store::drain_trash(&self.pool, store).await.unwrap();
    }

    async fn sweep(&self, orphan_age: Duration) {
        let store = self.files.0.as_ref().unwrap();
        store::sweep(&self.pool, store, orphan_age).await.unwrap();
        self.drain().await;
    }
}

fn past_date() -> String {
    let random = Uuid::new_v4().as_u128();
    format!(
        "{}-{:02}-{:02}",
        2001 + random % 19,
        1 + (random >> 16) % 12,
        1 + (random >> 32) % 28
    )
}

/// A new Race Entry of `who` for a race long over; returns its id.
async fn entry(server: &Server, who: &Runner) -> String {
    let body = event_body(
        &format!("Files {}", Uuid::new_v4()),
        &past_date(),
        &[10_000],
    );
    let event = add_event(&server.app, who, body).await;
    let (status, entry) = send(
        &server.app,
        "POST",
        "/api/v2/race-entries",
        who,
        Some(json!({"eventId": event["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{entry}");
    entry["id"].as_str().unwrap().to_owned()
}

/// (part name, file name, bytes)
type Part<'a> = (&'a str, Option<&'a str>, &'a [u8]);

async fn upload(
    app: &Router,
    path: &str,
    who: Option<&Runner>,
    parts: &[Part<'_>],
) -> (StatusCode, Value) {
    let boundary = "race-files-test-boundary";
    let mut body = Vec::new();
    for (part, file_name, bytes) in parts {
        let name = file_name.map_or(String::new(), |f| format!("; filename=\"{f}\""));
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{part}\"{name}\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    let mut request = Request::builder().method("POST").uri(path).header(
        header::CONTENT_TYPE,
        format!("multipart/form-data; boundary={boundary}"),
    );
    if let Some(who) = who {
        request = request.header(header::COOKIE, format!("garmin_fit_session={}", who.token));
    }
    answer(app, request.body(Body::from(body)).unwrap()).await
}

async fn answer(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn download(
    app: &Router,
    path: &str,
    who: Option<&Runner>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut request = Request::builder().uri(path);
    if let Some(who) = who {
        request = request.header(header::COOKIE, format!("garmin_fit_session={}", who.token));
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 30 * 1024 * 1024)
        .await
        .unwrap();
    (status, headers, bytes.to_vec())
}

async fn attach(server: &Server, who: &Runner, entry: &str, name: &str, bytes: &[u8]) -> Value {
    let path = format!("/api/v2/race-entries/{entry}/files");
    let (status, file) = upload(
        &server.app,
        &path,
        Some(who),
        &[("file", Some(name), bytes)],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{file}");
    file
}

fn code(body: &Value) -> &str {
    body["error"]["code"].as_str().unwrap_or_default()
}

fn picture(format: ImageFormat, width: u32, height: u32) -> Vec<u8> {
    let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(width, height, Rgb([200, 40, 40])));
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, format).unwrap();
    out.into_inner()
}

/// A JPEG stored sideways (EXIF orientation 6) that says where it was taken.
fn jpeg_with_gps(width: u32, height: u32) -> Vec<u8> {
    let tiff: &[u8] = &[
        b'M', b'M', 0, 42, 0, 0, 0, 8, // header, first directory at 8
        0, 2, // two entries
        0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, // Orientation = 6
        0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38, // GPS directory at 38
        0, 0, 0, 0, // no next directory
        0, 1, // one GPS entry
        0, 1, 0, 2, 0, 0, 0, 2, b'N', 0, 0, 0, // GPSLatitudeRef = N
        0, 0, 0, 0,
    ];
    let plain = picture(ImageFormat::Jpeg, width, height);
    let mut out = vec![0xff, 0xd8, 0xff, 0xe1];
    out.extend_from_slice(&(u16::try_from(tiff.len()).unwrap() + 8).to_be_bytes());
    out.extend_from_slice(b"Exif\0\0");
    out.extend_from_slice(tiff);
    out.extend_from_slice(&plain[2..]);
    out
}

/// A tiny PNG whose header claims 30000 x 30000 pixels.
fn png_bomb() -> Vec<u8> {
    fn crc(bytes: &[u8]) -> u32 {
        !bytes.iter().fold(!0u32, |mut crc, byte| {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = (crc >> 1) ^ (0xedb8_8320 & (crc & 1).wrapping_neg());
            }
            crc
        })
    }
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut header = Vec::new();
    header.extend_from_slice(&30_000u32.to_be_bytes());
    header.extend_from_slice(&30_000u32.to_be_bytes());
    header.extend_from_slice(&[8, 2, 0, 0, 0]);
    let data: &[u8] = &[0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01];
    for (kind, body) in [
        (b"IHDR", header.as_slice()),
        (b"IDAT", data),
        (b"IEND", &[]),
    ] {
        out.extend_from_slice(&u32::try_from(body.len()).unwrap().to_be_bytes());
        let chunk = [kind.as_slice(), body].concat();
        out.extend_from_slice(&chunk);
        out.extend_from_slice(&crc(&chunk).to_be_bytes());
    }
    out
}

fn heic() -> Vec<u8> {
    let mut out = vec![0, 0, 0, 24];
    out.extend_from_slice(b"ftypheic\0\0\0\0mif1heic");
    out.extend_from_slice(&[7; 64]);
    out
}

fn dimensions(jpeg: &[u8]) -> (u32, u32) {
    let image = image::load_from_memory_with_format(jpeg, ImageFormat::Jpeg).unwrap();
    (image.width(), image.height())
}

#[tokio::test]
async fn types_come_from_the_bytes_and_set_the_defaults() {
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    for (name, bytes, content_type) in [
        ("a.jpg", picture(ImageFormat::Jpeg, 8, 8), "image/jpeg"),
        ("b.png", picture(ImageFormat::Png, 8, 8), "image/png"),
        ("c.webp", picture(ImageFormat::WebP, 8, 8), "image/webp"),
    ] {
        let file = attach(&server, &me, &entry, name, &bytes).await;
        assert_eq!(file["contentType"], content_type, "{file}");
        assert_eq!(file["category"], "photo");
        assert_eq!(file["isPublic"], true);
        assert_eq!(file["hasCopy"], true);
    }
    let document = attach(&server, &me, &entry, "bib.jpg", PDF).await;
    assert_eq!(document["contentType"], "application/pdf");
    assert_eq!(document["category"], "document");
    assert_eq!(document["isPublic"], false);
    let path = format!("/api/v2/race-files/{}", document["id"].as_str().unwrap());
    let (status, changed) = send(
        &server.app,
        "PATCH",
        &path,
        &me,
        Some(json!({"category": "certificate"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["category"], "certificate");

    let path = format!("/api/v2/race-entries/{entry}/files");
    let (status, body) = upload(
        &server.app,
        &path,
        Some(&me),
        &[("file", Some("photo.jpg"), b"just some text")],
    )
    .await;
    assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE, "{body}");
    assert_eq!(code(&body), "RACE_FILE_TYPE");

    let mut huge = vec![0; 20 * 1024 * 1024 + 1];
    huge[..3].copy_from_slice(&[0xff, 0xd8, 0xff]);
    let (status, body) = upload(
        &server.app,
        &path,
        Some(&me),
        &[("file", Some("x.jpg"), &huge)],
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    assert_eq!(code(&body), "RACE_FILE_TOO_LARGE");

    let (status, body) = upload(
        &server.app,
        &path,
        Some(&me),
        &[("file", Some("x.png"), &png_bomb())],
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    assert_eq!(code(&body), "RACE_IMAGE_TOO_BIG");

    let (status, shown) = send(
        &server.app,
        "GET",
        &format!("/api/v2/race-entries/{entry}"),
        &me,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{shown}");
    assert_eq!(shown["files"].as_array().unwrap().len(), 4, "{shown}");
}

#[tokio::test]
async fn others_get_an_upright_copy_without_location_and_never_the_original() {
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let other = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let original = jpeg_with_gps(40, 20);
    let file = attach(&server, &me, &entry, "finish.jpg", &original).await;
    assert_eq!((&file["width"], &file["height"]), (&json!(20), &json!(40)));
    let url = file["url"].as_str().unwrap();

    // The cabinet has no name yet, so the file does not exist for anyone else.
    let (status, ..) = download(&server.app, url, Some(&other)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, body) = send(
        &server.app,
        "PATCH",
        "/api/v2/race-cabinet",
        &me,
        Some(json!({"name": "Copy Tester"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let (status, headers, copy) = download(&server.app, url, Some(&other)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "image/jpeg");
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[header::CONTENT_SECURITY_POLICY], "sandbox");
    assert_eq!(headers[header::CACHE_CONTROL], "private, no-store");
    assert!(
        !headers[header::CONTENT_DISPOSITION]
            .to_str()
            .unwrap()
            .contains("finish")
    );
    assert_eq!(dimensions(&copy), (20, 40));
    assert!(!copy.windows(4).any(|w| w == b"Exif"));

    let original_url = format!("{url}?original=1");
    let (status, ..) = download(&server.app, &original_url, Some(&other)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, kept) = download(&server.app, &original_url, Some(&me)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(kept, original);
    let (status, ..) = download(&server.app, url, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, ..) = send(&server.app, "DELETE", url, &other, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_heic_is_kept_with_or_without_the_browsers_copy() {
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let entry = entry(&server, &me).await;

    let alone = attach(&server, &me, &entry, "a.heic", &heic()).await;
    assert_eq!(alone["contentType"], "image/heic");
    assert_eq!(alone["hasCopy"], false);
    let (status, headers, bytes) =
        download(&server.app, alone["url"].as_str().unwrap(), Some(&me)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "image/heic");
    assert_eq!(bytes, heic());

    let path = format!("/api/v2/race-entries/{entry}/files");
    let converted = picture(ImageFormat::Jpeg, 30, 10);
    let (status, with_copy) = upload(
        &server.app,
        &path,
        Some(&me),
        &[
            ("file", Some("b.heic"), &heic()),
            ("copy", Some("copy.jpg"), &converted),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{with_copy}");
    assert_eq!(with_copy["hasCopy"], true);
    assert_eq!(with_copy["width"], 30);
    let (status, headers, _) =
        download(&server.app, with_copy["url"].as_str().unwrap(), Some(&me)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "image/jpeg");
}

#[tokio::test]
async fn a_pdf_is_served_so_it_cannot_run_anything() {
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let file = attach(&server, &me, &entry, "ใบสมัคร.pdf", PDF).await;
    let url = file["url"].as_str().unwrap();
    let (status, headers, bytes) = download(&server.app, url, Some(&me)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bytes, PDF);
    assert_eq!(headers[header::CONTENT_TYPE], "application/pdf");
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(
        headers[header::CONTENT_SECURITY_POLICY],
        "default-src 'none'"
    );
    let disposition = headers[header::CONTENT_DISPOSITION].to_str().unwrap();
    assert!(disposition.starts_with("inline"), "{disposition}");
    let (_, headers, _) = download(&server.app, &format!("{url}?download=1"), Some(&me)).await;
    let disposition = headers[header::CONTENT_DISPOSITION].to_str().unwrap();
    assert!(disposition.starts_with("attachment"), "{disposition}");
}

#[tokio::test]
async fn without_a_store_only_file_requests_fail() {
    let (app, pool) = race_support::app().await;
    let me = runner(&pool).await;
    let (status, body) = upload(
        &app,
        "/api/v2/race-images",
        Some(&me),
        &[("file", Some("a.pdf"), PDF)],
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(code(&body), "RACE_FILES_NOT_CONFIGURED");
    let id = Uuid::new_v4();
    for path in [
        format!("/api/v2/race-images/{id}"),
        format!("/api/v2/race-files/{id}"),
    ] {
        let (status, ..) = download(&app, &path, Some(&me)).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{path}");
    }
    let (status, body) = send(&app, "GET", "/api/v2/race-entries", &me, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

/// Uploads `count` copies of the PDF at once and returns how many were stored and the refusals' codes.
async fn at_once(server: &Server, who: &Runner, entry: &str, count: usize) -> (usize, Vec<String>) {
    let path = format!("/api/v2/race-entries/{entry}/files");
    let parts: [Part<'_>; 1] = [("file", Some("a.pdf"), PDF)];
    let answers = join_all((0..count).map(|_| upload(&server.app, &path, Some(who), &parts))).await;
    let stored = answers
        .iter()
        .filter(|(status, _)| *status == StatusCode::CREATED)
        .count();
    let refused = answers
        .iter()
        .filter(|(status, _)| *status != StatusCode::CREATED)
        .map(|(_, body)| code(body).to_owned())
        .collect();
    (stored, refused)
}

#[tokio::test(flavor = "multi_thread")]
async fn parallel_uploads_cannot_pass_a_limit() {
    let _turn = TRASH.lock().await;
    let server = Server::new(Limits {
        entry_files: 3,
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let first = entry(&server, &me).await;
    attach(&server, &me, &first, "a.pdf", PDF).await;
    attach(&server, &me, &first, "b.pdf", PDF).await;
    let (stored, refused) = at_once(&server, &me, &first, 4).await;
    assert_eq!(stored, 1);
    assert_eq!(refused, ["RACE_ENTRY_FULL"; 3]);
    server.drain().await;
    assert_eq!(server.objects().await, 3, "refused uploads leave no bytes");

    let size = PDF.len() as i64;
    let server = Server::new(Limits {
        account_bytes: 2 * size + 1,
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let second = entry(&server, &me).await;
    let (stored, refused) = at_once(&server, &me, &second, 4).await;
    assert_eq!(stored, 2);
    assert_eq!(refused, ["RACE_SPACE_FULL"; 2]);
    let (status, mine) = send(&server.app, "GET", "/api/v2/race-entries", &me, None).await;
    assert_eq!(status, StatusCode::OK, "{mine}");
    assert_eq!(
        mine["usage"],
        json!({"bytes": 2 * size, "limitBytes": 2 * size + 1})
    );

    let server = Server::new(Limits {
        total_bytes: 0,
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let third = entry(&server, &me).await;
    let (stored, refused) = at_once(&server, &me, &third, 1).await;
    assert_eq!((stored, refused), (0, vec!["RACE_STORAGE_FULL".to_owned()]));
}

#[tokio::test]
async fn an_image_is_seen_by_its_uploader_until_an_event_shows_it() {
    let server = Server::new(Limits {
        unreferenced_images: 2,
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let other = runner(&server.pool).await;
    let cover = picture(ImageFormat::Png, 3000, 1000);
    let parts: [Part<'_>; 1] = [("file", Some("poster.png"), &cover)];
    let (status, image) = upload(&server.app, "/api/v2/race-images", Some(&me), &parts).await;
    assert_eq!(status, StatusCode::CREATED, "{image}");
    assert_eq!(
        (&image["width"], &image["height"]),
        (&json!(2048), &json!(683))
    );
    let url = image["url"].as_str().unwrap();
    let (status, ..) = download(&server.app, url, Some(&me)).await;
    assert_eq!(status, StatusCode::OK);
    let (status, ..) = download(&server.app, url, Some(&other)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, ..) = download(&server.app, url, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let mut body = event_body(&format!("Cover {}", Uuid::new_v4()), &past_date(), &[5_000]);
    body["coverId"] = image["id"].clone();
    // Someone else's upload cannot be taken.
    let (status, refused) = send(
        &server.app,
        "POST",
        "/api/v2/race-events",
        &other,
        Some(body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    add_event(&server.app, &me, body).await;
    let (status, ..) = download(&server.app, url, Some(&other)).await;
    assert_eq!(status, StatusCode::OK);

    for _ in 0..2 {
        let (status, body) = upload(&server.app, "/api/v2/race-images", Some(&me), &parts).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let (status, body) = upload(&server.app, "/api/v2/race-images", Some(&me), &parts).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(code(&body), "RACE_IMAGE_LIMIT");
    let (status, body) = upload(
        &server.app,
        "/api/v2/race-images",
        Some(&me),
        &[("file", Some("a.pdf"), PDF)],
    )
    .await;
    assert!(!status.is_success(), "{body}");
}

#[tokio::test]
async fn deleting_a_file_an_entry_or_the_account_removes_the_bytes() {
    let _turn = TRASH.lock().await;
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let photo = picture(ImageFormat::Jpeg, 8, 8);

    let first = entry(&server, &me).await;
    let file = attach(&server, &me, &first, "a.jpg", &photo).await;
    attach(&server, &me, &first, "b.jpg", &photo).await;
    assert_eq!(server.objects().await, 4);
    let url = file["url"].as_str().unwrap();
    let (status, body) = send(&server.app, "DELETE", url, &me, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    server.drain().await;
    assert_eq!(server.objects().await, 2);

    let (status, body) = send(
        &server.app,
        "DELETE",
        &format!("/api/v2/race-entries/{first}"),
        &me,
        None,
    )
    .await;
    assert!(status.is_success(), "{body}");
    server.drain().await;
    assert_eq!(server.objects().await, 0);

    let second = entry(&server, &me).await;
    attach(&server, &me, &second, "c.jpg", &photo).await;
    db::delete_user_account(&server.pool, &me.id.to_string(), &me.email(), "self")
        .await
        .unwrap();
    server.drain().await;
    assert_eq!(server.objects().await, 0);
}

#[tokio::test]
async fn the_sweep_removes_what_has_no_row() {
    let _turn = TRASH.lock().await;
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let file = attach(&server, &me, &entry, "a.pdf", PDF).await;
    // What a crash between writing the bytes and inserting the row leaves.
    let orphan = Path::from(format!("files/{}/original", Uuid::new_v4()));
    server
        .memory
        .put(&orphan, PDF.to_vec().into())
        .await
        .unwrap();

    server.sweep(DAY).await;
    assert_eq!(
        server.objects().await,
        2,
        "a young object may still get its row"
    );
    server.sweep(Duration::ZERO).await;
    assert_eq!(server.objects().await, 1);
    let (status, ..) = download(&server.app, file["url"].as_str().unwrap(), Some(&me)).await;
    assert_eq!(status, StatusCode::OK);

    let unused = picture(ImageFormat::Png, 4, 4);
    let (status, image) = upload(
        &server.app,
        "/api/v2/race-images",
        Some(&me),
        &[("file", Some("u.png"), &unused)],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{image}");
    sqlx::query("UPDATE race_images SET created_at = now() - interval '2 days' WHERE id = $1")
        .bind(image["id"].as_str().unwrap())
        .execute(&server.pool)
        .await
        .unwrap();
    server.sweep(DAY).await;
    let (status, ..) = download(&server.app, image["url"].as_str().unwrap(), Some(&me)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(server.objects().await, 1);
}

async fn link(server: &Server, who: &Runner, target: LinkTarget<'_>) -> String {
    let mut conn = server.pool.acquire().await.unwrap();
    let (token, _) = files::create_link(&mut conn, &who.id.to_string(), target)
        .await
        .unwrap();
    token
}

/// What a tool with the link does: no session, the raw bytes.
async fn send_to_link(
    server: &Server,
    token: &str,
    name: &str,
    bytes: &[u8],
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri(format!("/api/v2/race-uploads/{token}"))
        .header("x-file-name", name)
        .body(Body::from(bytes.to_vec()))
        .unwrap();
    answer(&server.app, request).await
}

#[tokio::test(flavor = "multi_thread")]
async fn an_upload_link_adds_one_file_once() {
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let certificate = || LinkTarget::EntryFile {
        entry_id: &entry,
        category: "certificate",
    };

    let token = link(&server, &me, certificate()).await;
    let (first, second) = tokio::join!(
        send_to_link(&server, &token, "cert.pdf", PDF),
        send_to_link(&server, &token, "cert.pdf", PDF)
    );
    let mut answers = [first, second];
    answers.sort_by_key(|(status, _)| status.as_u16());
    assert_eq!(answers[0].0, StatusCode::CREATED, "{}", answers[0].1);
    assert_eq!(answers[0].1["category"], "certificate");
    assert_eq!(answers[0].1["isPublic"], true);
    assert_eq!(answers[0].1["name"], "cert.pdf");
    assert_eq!(answers[1].0, StatusCode::NOT_FOUND, "{}", answers[1].1);

    let expired = link(&server, &me, certificate()).await;
    sqlx::query("UPDATE race_upload_links SET expires_at = now() WHERE token_hash = $1")
        .bind(hash_token(&expired))
        .execute(&server.pool)
        .await
        .unwrap();
    let (status, body) = send_to_link(&server, &expired, "a.pdf", PDF).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let cabinet = link(&server, &me, LinkTarget::CabinetPicture).await;
    let (status, body) = send_to_link(
        &server,
        &cabinet,
        "me.png",
        &picture(ImageFormat::Png, 9, 9),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (status, ..) = download(&server.app, body["url"].as_str().unwrap(), Some(&me)).await;
    assert_eq!(status, StatusCode::OK);

    let late = link(&server, &me, certificate()).await;
    sqlx::query("UPDATE users SET status = 'Suspended' WHERE id = $1")
        .bind(me.id.to_string())
        .execute(&server.pool)
        .await
        .unwrap();
    let (status, body) = send_to_link(&server, &late, "a.pdf", PDF).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
}

/// A runner with a named cabinet, so that others can see what is public in it.
async fn listed_runner(server: &Server) -> Runner {
    let who = runner(&server.pool).await;
    let name = format!("C {}", &Uuid::new_v4().simple().to_string()[16..]);
    let (status, body) = send(
        &server.app,
        "PATCH",
        "/api/v2/race-cabinet",
        &who,
        Some(json!({"name": name})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    who
}

async fn read_entry(server: &Server, who: &Runner, entry: &str) -> Value {
    let path = format!("/api/v2/race-entries/{entry}");
    let (status, body) = send(&server.app, "GET", &path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[tokio::test]
async fn moving_a_photo_to_documents_takes_it_from_others_unless_asked_otherwise() {
    let server = Server::new(Limits::default()).await;
    let me = listed_runner(&server).await;
    let other = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let photo = picture(ImageFormat::Jpeg, 8, 8);
    let file = attach(&server, &me, &entry, "slip.jpg", &photo).await;
    let url = file["url"].as_str().unwrap();
    let (status, ..) = download(&server.app, url, Some(&other)).await;
    assert_eq!(status, StatusCode::OK);

    for (change, public) in [
        (json!({"category": "document"}), false),
        (json!({"category": "photo"}), false),
        (json!({"category": "document", "isPublic": true}), true),
        (json!({"category": "document"}), true),
    ] {
        let (status, changed) = send(&server.app, "PATCH", url, &me, Some(change.clone())).await;
        assert_eq!(status, StatusCode::OK, "{changed}");
        assert_eq!(changed["isPublic"], public, "{change}");
        let (status, ..) = download(&server.app, url, Some(&other)).await;
        let expected = if public {
            StatusCode::OK
        } else {
            StatusCode::NOT_FOUND
        };
        assert_eq!(status, expected, "{change}");
    }
}

#[tokio::test]
async fn an_unconverted_heic_stays_with_its_owner_and_an_entry_cover_is_not_the_events() {
    let server = Server::new(Limits::default()).await;
    let me = listed_runner(&server).await;
    let other = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let unconverted = attach(&server, &me, &entry, "a.heic", &heic()).await;
    assert_eq!(unconverted["isPublic"], true);
    let url = unconverted["url"].as_str().unwrap();
    let (status, ..) = download(&server.app, url, Some(&other)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let photo = picture(ImageFormat::Jpeg, 8, 8);
    let cover = attach(&server, &me, &entry, "cover.jpg", &photo).await;
    let path = format!("/api/v2/race-entries/{entry}");
    let (status, changed) = send(
        &server.app,
        "PATCH",
        &path,
        &me,
        Some(json!({"coverFileId": cover["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    let event = changed["event"]["id"].as_str().unwrap();
    let path = format!("/api/v2/race-events/{event}");
    let (status, page) = send(&server.app, "GET", &path, &other, None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["event"]["cover"], Value::Null, "{page}");
}

#[tokio::test]
async fn a_merge_keeps_every_file_even_past_the_entry_limit() {
    let server = Server::new(Limits {
        entry_files: 3,
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let editor = runner(&server.pool).await;
    make_editor(&server.pool, &editor).await;
    let (from, into) = (entry(&server, &me).await, entry(&server, &me).await);
    for entry in [&from, &into] {
        attach(&server, &me, entry, "a.pdf", PDF).await;
        attach(&server, &me, entry, "b.pdf", PDF).await;
    }
    let merged = read_entry(&server, &me, &from).await["event"]["id"].clone();
    let survivor = read_entry(&server, &me, &into).await["event"]["id"].clone();
    let path = format!(
        "/api/v2/race-moderation/events/{}/merge",
        merged.as_str().unwrap()
    );
    let (status, body) = send(
        &server.app,
        "POST",
        &path,
        &editor,
        Some(json!({"into": survivor})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let kept = read_entry(&server, &me, &into).await;
    let files = kept["files"].as_array().unwrap();
    assert_eq!(files.len(), 4, "{kept}");
    for file in files {
        let (status, ..) = download(&server.app, file["url"].as_str().unwrap(), Some(&me)).await;
        assert_eq!(status, StatusCode::OK, "{file}");
    }
}

#[tokio::test]
async fn a_rejected_cover_leaves_the_store() {
    let _turn = TRASH.lock().await;
    let server = Server::new(Limits::default()).await;
    let adder = runner(&server.pool).await;
    let proposer = runner(&server.pool).await;
    let editor = runner(&server.pool).await;
    make_editor(&server.pool, &editor).await;
    let body = event_body(
        &format!("Refused {}", Uuid::new_v4()),
        &past_date(),
        &[5_000],
    );
    let event = add_event(&server.app, &adder, body).await;
    let cover = picture(ImageFormat::Png, 6, 6);
    let (status, image) = upload(
        &server.app,
        "/api/v2/race-images",
        Some(&proposer),
        &[("file", Some("c.png"), &cover)],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{image}");
    let path = format!("/api/v2/race-events/{}", event["id"].as_str().unwrap());
    let (status, proposed) = send(
        &server.app,
        "PATCH",
        &path,
        &proposer,
        Some(json!({"version": event["version"], "coverId": image["id"]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{proposed}");
    assert_eq!(proposed["result"], "proposed", "{proposed}");
    sqlx::query("UPDATE race_images SET created_at = now() - interval '2 days' WHERE id = $1")
        .bind(image["id"].as_str().unwrap())
        .execute(&server.pool)
        .await
        .unwrap();
    let url = image["url"].as_str().unwrap();
    server.sweep(DAY).await;
    let (status, ..) = download(&server.app, url, Some(&editor)).await;
    assert_eq!(status, StatusCode::OK, "a waiting proposal keeps its cover");

    let path = format!(
        "/api/v2/race-moderation/proposals/{}",
        proposed["proposal"]["id"].as_str().unwrap()
    );
    let (status, body) = send(
        &server.app,
        "POST",
        &path,
        &editor,
        Some(json!({"decision": "reject"})),
    )
    .await;
    assert!(status.is_success(), "{body}");
    server.sweep(DAY).await;
    assert_eq!(server.objects().await, 0);
    let (status, ..) = download(&server.app, url, Some(&proposer)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_images_of_one_runner_share_a_size_limit_even_when_in_use() {
    let server = Server::new(Limits::default()).await;
    let me = runner(&server.pool).await;
    let other = runner(&server.pool).await;
    let cover = picture(ImageFormat::Png, 64, 64);
    let parts: [Part<'_>; 1] = [("file", Some("c.png"), &cover)];
    let (status, image) = upload(&server.app, "/api/v2/race-images", Some(&me), &parts).await;
    assert_eq!(status, StatusCode::CREATED, "{image}");
    let mut body = event_body(&format!("Full {}", Uuid::new_v4()), &past_date(), &[5_000]);
    body["coverId"] = image["id"].clone();
    add_event(&server.app, &me, body).await;
    let size: i64 = sqlx::query_scalar("SELECT size_bytes FROM race_images WHERE id = $1")
        .bind(image["id"].as_str().unwrap())
        .fetch_one(&server.pool)
        .await
        .unwrap();

    let server = Server::new(Limits {
        image_bytes: 2 * size - 1,
        ..Limits::default()
    })
    .await;
    let (status, body) = upload(&server.app, "/api/v2/race-images", Some(&me), &parts).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(code(&body), "RACE_IMAGE_LIMIT");
    let (status, body) = upload(&server.app, "/api/v2/race-images", Some(&other), &parts).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

/// A POST whose body never brings a byte; the receiver fires once the server starts to read it.
fn stalled(
    path: &str,
    who: Option<&Runner>,
    content_type: &str,
) -> (Request<Body>, oneshot::Receiver<()>) {
    let (reading, started) = oneshot::channel();
    let body = Body::from_stream(futures_util::stream::once(async move {
        let _ = reading.send(());
        std::future::pending::<std::io::Result<Vec<u8>>>().await
    }));
    let mut request = Request::builder()
        .method("POST")
        .uri(path)
        .header(header::CONTENT_TYPE, content_type);
    if let Some(who) = who {
        request = request.header(header::COOKIE, format!("garmin_fit_session={}", who.token));
    }
    (request.body(body).unwrap(), started)
}

const MULTIPART: &str = "multipart/form-data; boundary=stalled";

#[tokio::test]
async fn a_sender_that_stops_is_cut_off_and_frees_its_turn() {
    let server = Server::new(Limits {
        upload_idle: Duration::from_millis(200),
        uploads_per_account: 1,
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let entry = entry(&server, &me).await;
    let path = format!("/api/v2/race-entries/{entry}/files");
    let (request, _) = stalled(&path, Some(&me), MULTIPART);
    let (status, body) = answer(&server.app, request).await;
    assert_eq!(status, StatusCode::REQUEST_TIMEOUT, "{body}");
    assert_eq!(code(&body), "RACE_UPLOAD_TIMEOUT");

    let certificate = LinkTarget::EntryFile {
        entry_id: &entry,
        category: "certificate",
    };
    let token = link(&server, &me, certificate).await;
    let path = format!("/api/v2/race-uploads/{token}");
    let (request, _) = stalled(&path, None, "application/pdf");
    let (status, body) = answer(&server.app, request).await;
    assert_eq!(status, StatusCode::REQUEST_TIMEOUT, "{body}");
    let (status, body) = send_to_link(&server, &token, "a.pdf", PDF).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

#[tokio::test]
async fn a_third_upload_of_one_account_is_told_to_wait() {
    let server = Server::new(Limits {
        upload_wait: Duration::from_millis(200),
        ..Limits::default()
    })
    .await;
    let me = runner(&server.pool).await;
    let other = runner(&server.pool).await;
    let mine = entry(&server, &me).await;
    let theirs = entry(&server, &other).await;
    let path = format!("/api/v2/race-entries/{mine}/files");
    let mut held = Vec::new();
    for _ in 0..2 {
        let (request, reading) = stalled(&path, Some(&me), MULTIPART);
        held.push(tokio::spawn(server.app.clone().oneshot(request)));
        reading.await.unwrap();
    }
    let parts: [Part<'_>; 1] = [("file", Some("a.pdf"), PDF)];
    let (status, body) = upload(&server.app, &path, Some(&me), &parts).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(code(&body), "RACE_UPLOAD_BUSY");
    attach(&server, &other, &theirs, "a.pdf", PDF).await;

    for upload in held {
        upload.abort();
        let _ = upload.await;
    }
    attach(&server, &me, &mine, "a.pdf", PDF).await;
}

//! Shared by HTTP/import suites: ties observed reason codes to the web's Thai-copy listing.
#![allow(dead_code)]

/// Asserts `code` is an exact listed code or starts with a listed prefix in apps/web/src/lib/reason-codes.json.
pub fn assert_listed_reason(code: &str) {
    let list: serde_json::Value =
        serde_json::from_str(include_str!("../../../web/src/lib/reason-codes.json")).unwrap();
    let any = |key: &str, hit: &dyn Fn(&str) -> bool| {
        list[key]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| hit(v.as_str().unwrap()))
    };
    assert!(
        any("codes", &|c| c == code) || any("prefixes", &|p| code.starts_with(p)),
        "reason code {code} is missing from web/src/lib/reason-codes.json"
    );
}

/// Fake CIMD host for OAuth tests: serves `/client.json` on 127.0.0.1 and counts requests.
#[allow(dead_code)]
pub mod cimd {
    use axum::{Router, extract::State, http::header, response::IntoResponse, routing::get};
    use std::{
        sync::{
            Arc, Mutex, OnceLock,
            atomic::{AtomicUsize, Ordering},
        },
        time::Duration,
    };

    #[derive(Clone)]
    pub struct Behavior {
        /// Overrides the document's `client_id` (default: its own URL).
        pub client_id: Option<String>,
        pub redirect_uris: Vec<String>,
        pub padding: usize,
        pub delay: Duration,
        pub cache_control: Option<String>,
    }

    impl Default for Behavior {
        fn default() -> Self {
            Self {
                client_id: None,
                redirect_uris: vec![
                    "https://claude.ai/api/mcp/auth_callback".to_owned(),
                    "http://127.0.0.1:3118/callback".to_owned(),
                ],
                padding: 0,
                delay: Duration::ZERO,
                cache_control: None,
            }
        }
    }

    #[derive(Clone)]
    pub struct Server {
        pub client_id: String,
        pub hits: Arc<AtomicUsize>,
        pub behavior: Arc<Mutex<Behavior>>,
    }

    impl Server {
        pub fn hits(&self) -> usize {
            self.hits.load(Ordering::SeqCst)
        }
    }

    async fn serve_document(State(server): State<Server>) -> impl IntoResponse {
        server.hits.fetch_add(1, Ordering::SeqCst);
        let behavior = server.behavior.lock().unwrap().clone();
        tokio::time::sleep(behavior.delay).await;
        let document = serde_json::json!({
            "client_id": behavior.client_id.unwrap_or(server.client_id),
            "client_name": "Claude <b>Test</b>",
            "redirect_uris": behavior.redirect_uris,
            "token_endpoint_auth_method": "none",
            "padding": "x".repeat(behavior.padding),
        });
        let mut headers = axum::http::HeaderMap::new();
        headers.insert(header::CONTENT_TYPE, "application/json".parse().unwrap());
        if let Some(cache_control) = behavior.cache_control {
            headers.insert(header::CACHE_CONTROL, cache_control.parse().unwrap());
        }
        (headers, document.to_string())
    }

    /// Starts the server on the current runtime.
    pub async fn spawn() -> Server {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server = Server {
            client_id: format!("http://{}/client.json", listener.local_addr().unwrap()),
            hits: Arc::default(),
            behavior: Arc::default(),
        };
        let app = Router::new()
            .route("/client.json", get(serve_document))
            .with_state(server.clone());
        tokio::spawn(async move { axum::serve(listener, app).await });
        server
    }

    /// One server for the whole test binary, on its own runtime so it outlives each `#[tokio::test]`.
    pub fn shared() -> &'static Server {
        static SERVER: OnceLock<Server> = OnceLock::new();
        SERVER.get_or_init(|| {
            let (sender, receiver) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .unwrap()
                    .block_on(async {
                        sender.send(spawn().await).unwrap();
                        std::future::pending::<()>().await;
                    });
            });
            receiver.recv().unwrap()
        })
    }
}

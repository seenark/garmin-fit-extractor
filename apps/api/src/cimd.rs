//! OAuth Client ID Metadata Documents (ADR 0014): a `client_id` is an https URL whose JSON
//! document names the client and its redirect URIs. Fetching an attacker-chosen URL is an SSRF
//! surface, so the fetch resolves DNS itself, refuses internal addresses, and connects to the
//! address it vetted.

use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header,
};
use serde_json::Value;
use tokio::sync::Semaphore;
use url::{Host, Url};

const MAX_CACHE_ENTRIES: usize = 64;
const NEGATIVE_TTL: Duration = Duration::from_secs(60);
const MAX_CACHE_TTL: Duration = Duration::from_secs(60 * 60);
const DEFAULT_CACHE_TTL: Duration = Duration::from_secs(5 * 60);
const MAX_REDIRECT_URIS: usize = 10;
const MAX_REDIRECT_URI_BYTES: usize = 512;
const MAX_CLIENT_NAME_CHARS: usize = 200;

#[derive(Clone, Debug)]
pub struct CimdConfig {
    /// Tests only: allows http and skips the internal-address filter so a fake server on
    /// 127.0.0.1 can serve documents. Production keeps this false.
    pub allow_local_http: bool,
    pub timeout: Duration,
    pub max_body: usize,
    /// Fetches (and DNS lookups) allowed at once; more are refused, not queued.
    pub max_concurrent: usize,
}

impl Default for CimdConfig {
    fn default() -> Self {
        Self {
            allow_local_http: false,
            timeout: Duration::from_secs(5),
            max_body: 16 * 1024,
            max_concurrent: 4,
        }
    }
}

#[derive(Clone, Debug)]
pub struct ClientMetadata {
    pub client_name: String,
    pub redirect_uris: Vec<String>,
}

/// Why `resolve` gave no document.
#[derive(Debug, PartialEq, Eq)]
pub enum ResolveError {
    Invalid,
    /// All fetch permits are in use.
    Busy,
}

/// Resolves names itself so reqwest connects only to vetted addresses (no rebinding window).
/// Each lookup runs in its own task holding a permit until `getaddrinfo` returns, so a stuck
/// resolver can pin at most `max_concurrent` blocking threads.
struct VettedDns {
    allow_local: bool,
    permits: Arc<Semaphore>,
}

impl Resolve for VettedDns {
    fn resolve(&self, name: Name) -> Resolving {
        let permit = self.permits.clone().try_acquire_owned();
        let allow_local = self.allow_local;
        Box::pin(async move {
            let permit = permit.map_err(|_| std::io::Error::other("dns busy"))?;
            let lookup = tokio::spawn(async move {
                let _permit = permit;
                tokio::net::lookup_host((name.as_str(), 0))
                    .await
                    .map(|found| found.collect::<Vec<SocketAddr>>())
            });
            let addrs = lookup
                .await
                .map_err(std::io::Error::other)?
                .map_err(std::io::Error::other)?;
            // One internal address in the answer is enough to refuse: no picking around it.
            if addrs.is_empty() || (!allow_local && addrs.iter().any(|a| blocked_ip(a.ip()))) {
                return Err(std::io::Error::other("blocked address").into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

#[derive(Debug)]
pub struct CimdResolver {
    config: CimdConfig,
    client: reqwest::Client,
    fetches: Semaphore,
    // shortcut: Mutex'd maps with a small cap, no single-flight; upgrade if fetch bursts matter.
    cache: Mutex<HashMap<String, (Instant, ClientMetadata)>>,
    failures: Mutex<HashMap<String, (Instant, ())>>,
}

/// Inserts with expiry, dropping expired entries and, when full, the soonest-to-expire one.
fn insert_bounded<V>(
    map: &mut HashMap<String, (Instant, V)>,
    key: &str,
    expires: Instant,
    value: V,
    now: Instant,
) {
    map.retain(|_, (expires, _)| *expires > now);
    if map.len() >= MAX_CACHE_ENTRIES {
        let oldest = map
            .iter()
            .min_by_key(|(_, (e, _))| *e)
            .map(|(k, _)| k.clone());
        if let Some(oldest) = oldest {
            map.remove(&oldest);
        }
    }
    map.insert(key.to_owned(), (expires, value));
}

impl CimdResolver {
    pub fn new(config: CimdConfig) -> Self {
        let permits = config.max_concurrent.max(1);
        // no_proxy: an environment proxy would resolve and connect on its own, past the vetting.
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(config.timeout)
            .dns_resolver(Arc::new(VettedDns {
                allow_local: config.allow_local_http,
                permits: Arc::new(Semaphore::new(permits)),
            }))
            .build()
            .expect("CIMD http client");
        Self {
            config,
            client,
            fetches: Semaphore::new(permits),
            cache: Mutex::new(HashMap::new()),
            failures: Mutex::new(HashMap::new()),
        }
    }

    /// An https URL with a path, no credentials or fragment, already in canonical form
    /// (so no dot segments). Cheap: used where no document is needed.
    pub fn is_client_id(&self, value: &str) -> bool {
        let Ok(url) = Url::parse(value) else {
            return false;
        };
        let scheme_ok =
            url.scheme() == "https" || (self.config.allow_local_http && url.scheme() == "http");
        scheme_ok
            && url.as_str() == value
            && (self.config.allow_local_http || url.port().is_none()) // 443 only
            && url.host().is_some()
            && url.path() != "/"
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
    }

    /// The validated document for `client_id`, from cache or a fresh fetch.
    pub async fn resolve(&self, client_id: &str) -> Result<ClientMetadata, ResolveError> {
        if !self.is_client_id(client_id) {
            return Err(ResolveError::Invalid);
        }
        let now = Instant::now();
        if let Some((expires, metadata)) = self.cache.lock().unwrap().get(client_id)
            && *expires > now
        {
            return Ok(metadata.clone());
        }
        if self
            .failures
            .lock()
            .unwrap()
            .get(client_id)
            .is_some_and(|(expires, _)| *expires > now)
        {
            return Err(ResolveError::Invalid);
        }
        let _permit = self.fetches.try_acquire().map_err(|_| ResolveError::Busy)?;
        let fetched = match Url::parse(client_id) {
            Ok(url) => self.fetch(&url).await,
            Err(_) => None,
        };
        let Some((metadata, ttl)) =
            fetched.and_then(|(body, ttl)| parse_document(client_id, &body).map(|m| (m, ttl)))
        else {
            let mut failures = self.failures.lock().unwrap();
            insert_bounded(&mut failures, client_id, now + NEGATIVE_TTL, (), now);
            return Err(ResolveError::Invalid);
        };
        if !ttl.is_zero() {
            let mut cache = self.cache.lock().unwrap();
            insert_bounded(&mut cache, client_id, now + ttl, metadata.clone(), now);
        }
        Ok(metadata)
    }

    async fn fetch(&self, url: &Url) -> Option<(Vec<u8>, Duration)> {
        // IP literals bypass the DNS resolver, so vet them here.
        let literal = match url.host()? {
            Host::Ipv4(ip) => Some(IpAddr::V4(ip)),
            Host::Ipv6(ip) => Some(IpAddr::V6(ip)),
            Host::Domain(_) => None,
        };
        if !self.config.allow_local_http && literal.is_some_and(blocked_ip) {
            return None;
        }
        let mut response = self
            .client
            .get(url.clone())
            .header(header::ACCEPT, "application/json")
            .send()
            .await
            .ok()?;
        let is_json = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| {
                let media = v
                    .split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_ascii_lowercase();
                media == "application/json" || media.ends_with("+json")
            });
        if response.status() != reqwest::StatusCode::OK
            || !is_json
            || response
                .content_length()
                .is_some_and(|len| len > self.config.max_body as u64)
        {
            return None;
        }
        let ttl = cache_ttl(
            response
                .headers()
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
        );
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if body.len() + chunk.len() > self.config.max_body {
                return None;
            }
            body.extend_from_slice(&chunk);
        }
        Some((body, ttl))
    }
}

/// `max-age` capped at one hour; `no-store`/`no-cache`/`max-age=0` skip the cache; no directive gets a short default.
fn cache_ttl(cache_control: Option<&str>) -> Duration {
    let Some(value) = cache_control else {
        return DEFAULT_CACHE_TTL;
    };
    let mut ttl = DEFAULT_CACHE_TTL;
    for directive in value.split(',').map(|d| d.trim().to_ascii_lowercase()) {
        if directive == "no-store" || directive == "no-cache" {
            return Duration::ZERO;
        }
        if let Some(seconds) = directive.strip_prefix("max-age=") {
            ttl = seconds
                .trim_matches('"')
                .parse()
                .map_or(Duration::ZERO, Duration::from_secs);
        }
    }
    ttl.min(MAX_CACHE_TTL)
}

fn parse_document(client_id: &str, body: &[u8]) -> Option<ClientMetadata> {
    let document: Value = serde_json::from_slice(body).ok()?;
    if document["client_id"] != client_id {
        return None;
    }
    let client_name = document["client_name"].as_str()?;
    if client_name.is_empty() || client_name.chars().count() > MAX_CLIENT_NAME_CHARS {
        return None;
    }
    // Only public clients exist here: a document that claims a secret or a secret-based method is refused.
    let method = &document["token_endpoint_auth_method"];
    if document.get("client_secret").is_some() || !(method.is_null() || method == "none") {
        return None;
    }
    let redirect_uris = document["redirect_uris"]
        .as_array()
        .filter(|uris| !uris.is_empty() && uris.len() <= MAX_REDIRECT_URIS)?
        .iter()
        .map(|uri| {
            uri.as_str()
                .filter(|uri| uri.len() <= MAX_REDIRECT_URI_BYTES)
                .map(str::to_owned)
        })
        .collect::<Option<Vec<_>>>()?;
    Some(ClientMetadata {
        client_name: client_name.to_owned(),
        redirect_uris,
    })
}

/// True for every address that is not a public unicast destination.
pub fn blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => blocked_v4(ip),
        IpAddr::V6(ip) => blocked_v6(ip),
    }
}

fn blocked_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        || ip.is_documentation()
        || a == 0 // 0.0.0.0/8 "this network"
        || (a == 100 && (64..128).contains(&b)) // CGNAT 100.64.0.0/10
        || (a == 192 && b == 0 && c == 0) // IETF protocol assignments
        || (a == 192 && b == 88 && c == 99) // 6to4 relay anycast
        || (a == 198 && (b == 18 || b == 19)) // benchmarking
        || a >= 240 // reserved
}

fn blocked_v6(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    if ip.is_unspecified() || ip.is_loopback() || ip.is_multicast() {
        return true;
    }
    // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::/96) carry an IPv4 address.
    if let Some(v4) = ip.to_ipv4() {
        return blocked_v4(v4);
    }
    if segments[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        return blocked_v4(Ipv4Addr::new(
            (segments[6] >> 8) as u8,
            segments[6] as u8,
            (segments[7] >> 8) as u8,
            segments[7] as u8,
        ));
    }
    segments[0] & 0xfe00 == 0xfc00 // ULA fc00::/7
        || segments[0] & 0xffc0 == 0xfe80 // link-local fe80::/10
        || segments[0] & 0xffc0 == 0xfec0 // site-local fec0::/10
        || (segments[0] == 0x2001 && segments[1] == 0x0db8) // documentation
        || segments[0] == 0x2002 // 6to4 can embed any IPv4
        || (segments[0] == 0x2001 && segments[1] == 0) // Teredo
        || segments[..4] == [0x100, 0, 0, 0] // discard-only 100::/64
        || (segments[..3] == [0x64, 0xff9b, 1]) // local-use NAT64 64:ff9b:1::/48
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_internal_addresses_in_every_spelling() {
        for blocked in [
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "127.0.0.1",
            "169.254.169.254",
            "0.0.0.0",
            "100.64.0.1",
            "224.0.0.1",
            "::1",
            "::",
            "fe80::1",
            "fc00::1",
            "fd12:3456::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "192.88.99.1",
            "2001::1",
            "100::1",
            "64:ff9b:1::1",
            "::ffff:169.254.169.254",
            "64:ff9b::7f00:1",
        ] {
            assert!(blocked_ip(blocked.parse().unwrap()), "{blocked}");
        }
        for public in [
            "8.8.8.8",
            "1.1.1.1",
            "2606:4700:4700::1111",
            "::ffff:8.8.8.8",
        ] {
            assert!(!blocked_ip(public.parse().unwrap()), "{public}");
        }
    }

    #[test]
    fn cache_ttl_honours_max_age_with_a_cap() {
        assert_eq!(cache_ttl(Some("max-age=60")), Duration::from_secs(60));
        assert_eq!(cache_ttl(Some("public, max-age=999999")), MAX_CACHE_TTL);
        assert_eq!(cache_ttl(Some("no-store")), Duration::ZERO);
        assert_eq!(cache_ttl(Some("max-age=0")), Duration::ZERO);
        assert_eq!(cache_ttl(None), DEFAULT_CACHE_TTL);
    }

    #[test]
    fn client_id_must_be_a_canonical_https_url_with_a_path() {
        let resolver = CimdResolver::new(CimdConfig::default());
        assert!(resolver.is_client_id("https://claude.ai/oauth/client.json"));
        for bad in [
            "https://claude.ai",
            "https://claude.ai/",
            "http://claude.ai/client.json",
            "https://user@claude.ai/client.json",
            "https://claude.ai/a/../client.json",
            "https://claude.ai/client.json#frag",
            "https://CLAUDE.ai/client.json",
            "rg_abc",
            "https://claude.ai:8443/client.json",
        ] {
            assert!(!resolver.is_client_id(bad), "{bad}");
        }
    }
}

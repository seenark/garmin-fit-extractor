//! Shared by HTTP/import suites: ties observed reason codes to the web's Thai-copy listing.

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

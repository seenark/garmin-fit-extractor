//! Dev tool: decode one FIT file and print the normalized session and lap summaries as JSON.
//! No samples, no GPS. Used by tools/decoder-verify/verify.py.
use garmin_fit_extractor_api::fit::runs::decode_run_to_writer;
use serde_json::{Value, json};

fn main() {
    let path = std::env::args()
        .nth(1)
        .expect("usage: decode-summary FILE.fit");
    let bytes = std::fs::read(&path).expect("read FIT file");
    let mut out = Vec::new();
    decode_run_to_writer(&bytes, &mut out).expect("decode FIT");
    let doc: Value = serde_json::from_slice(&out).expect("decoder emits JSON");
    let n = &doc["normalized"];
    let strip = |s: &Value| {
        let mut s = s.clone();
        if let Some(o) = s.as_object_mut() {
            for k in ["derived", "coverage", "method", "sourceReferences"] {
                o.remove(k);
            }
        }
        s
    };
    // Max HR is not normalized; read it from the decoded message so pass-through is verified too.
    let max_hr = |global: u64, number: u64| -> Vec<Value> {
        doc["decoded"]["messages"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["globalMessageNumber"] == global)
            .map(|m| {
                m["fields"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|f| f["fieldNumber"] == number && f["validity"] == "valid")
                    .map_or(Value::Null, |f| f["value"].clone())
            })
            .collect()
    };
    let (session_max, lap_max) = (max_hr(18, 17), max_hr(19, 16));
    let laps: Vec<Value> = n["laps"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, l)| {
            let mut s = strip(&l["summary"]);
            s["maxHeartRateBpm"] = lap_max[i].clone();
            s
        })
        .collect();
    let mut derived = n["summary"]["derived"].clone();
    derived["lapDerived"] = Value::Array(
        n["laps"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|l| l["summary"]["derived"].clone())
            .collect(),
    );
    let mut session = strip(&n["summary"]);
    session["maxHeartRateBpm"] = session_max[0].clone();
    println!(
        "{}",
        json!({"session": session, "sessionDerived": derived, "laps": laps})
    );
}

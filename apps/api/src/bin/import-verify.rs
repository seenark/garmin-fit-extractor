//! Dev tool: decode one FIT file and run the import's streaming semantic validation on it.
//! Prints `ok` or the rejection code plus the internal check location. No samples, no GPS.
//! Used by tools/decoder-verify/verify.py.
use garmin_fit_extractor_api::{fit::runs::decode_run_to_writer, runs::stream::split_run};

fn main() {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_ansi(false)
        .init();
    let path = std::env::args()
        .nth(1)
        .expect("usage: import-verify FILE.fit");
    let bytes = std::fs::read(&path).expect("read FIT file");
    let directory = std::env::temp_dir().join(format!("import-verify-{}", std::process::id()));
    std::fs::create_dir_all(&directory).expect("create work directory");
    let run = directory.join("run.json");
    let mut out = std::io::BufWriter::new(std::fs::File::create(&run).expect("create run.json"));
    let verdict = decode_run_to_writer(&bytes, &mut out)
        .map_err(|error| format!("decode failed: {error:?}"))
        .and_then(|()| {
            std::io::Write::flush(&mut out).map_err(|error| error.to_string())?;
            split_run(&run, &directory)
                .map(|_| ())
                .map_err(|error| error.code().to_owned())
        });
    let _ = std::fs::remove_dir_all(&directory);
    match verdict {
        Ok(()) => println!("ok"),
        Err(code) => {
            println!("{code}");
            std::process::exit(1);
        }
    }
}

# /// script
# requires-python = ">=3.11"
# dependencies = ["fitdecode"]
# ///
"""Cross-check the Rust decoder/normalizer against fitdecode (MIT) on real FIT zips.

Run: uv run tools/decoder-verify/verify.py [ZIP_DIR]   (default sample-sources/garmin-zips)

Import: the full import validation (decode, then the streaming run-document validator that gates
every upload and Garmin sync) must accept the file; INVALID_RUN_DOCUMENT fails the run.
Level 1: recorded session/lap totals must match fitdecode to the FIT field resolution.
Level 2: values recomputed from records must match our output within the tolerances below.
Output is a per-file table; no samples or GPS are read into the output. Exit 1 on any failure.
"""
import json
import statistics
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import fitdecode

# Level 1: FIT resolution (distance 0.01 m, time 0.001 s, speed 0.001 m/s, HR 1 bpm).
RES = {"distance": 0.0051, "time": 0.0011, "speed": 0.0011, "hr": 0.0}
# Level 2 tolerances.
TOL_DISTANCE_REL = 0.005
TOL_TIME_S = 1.0
TOL_HR_BPM = 1.0
TOL_PACE_REL = 0.01

# Level-2 mismatches proven to be device behaviour, not decoder bugs (L1 still matches the file exactly).
# Keyed by (activity id, check). Reported as "quirk", never fail the run. Do not loosen tolerances instead.
DEVICE_QUIRKS = {
    ("24946504415", "distance"): "treadmill: session total_distance 2790 m contradicts its own laps (sum 5162.3 m) and last record (5162.3 m)",
    ("24946504415", "pace"): "follows from the session distance above; lap paces (~350 s/km) agree with records",
    ("25070177091", "timer"): "session elapsed/timer run 1.25 s past the last 1 Hz record; records cannot see that tail",
    ("25218858504", "timer"): "session elapsed/timer run 1.41 s past the last 1 Hz record; records cannot see that tail",
}

ROOT = Path(__file__).resolve().parents[2]
TIMER_STOP = {"stop", "stop_all", "stop_disable", "stop_disable_all"}


def build_bins() -> tuple[Path, Path]:
    """Release builds: debug decoding of a real file takes minutes."""
    manifest = ROOT / "apps/api/Cargo.toml"
    subprocess.run(["cargo", "build", "-q", "--release", "--manifest-path", str(manifest), "--bin", "decode-summary", "--bin", "import-verify"], check=True)
    meta = json.loads(subprocess.run(["cargo", "metadata", "--format-version", "1", "--no-deps", "--manifest-path", str(manifest)], check=True, capture_output=True, text=True).stdout)
    release = Path(meta["target_directory"]) / "release"
    return release / "decode-summary", release / "import-verify"


def first(msg, *names):
    for name in names:
        for f in msg.fields:
            if f.name == name and f.value is not None:
                return f.value
    return None


def read_fit(path):
    sessions, laps, records, events = [], [], [], []
    for frame in fitdecode.FitReader(str(path)):
        if frame.frame_type != fitdecode.FIT_FRAME_DATA:
            continue
        {"session": sessions, "lap": laps, "record": records, "event": events}.get(frame.name, []).append(frame)
    return sessions, laps, records, events


def ts(msg):
    return msg.get_value("timestamp").timestamp()


def expected_summary(msg, lap):
    return {
        "distance": first(msg, "total_distance"),
        "timer": first(msg, "total_timer_time"),
        "elapsed": first(msg, "total_elapsed_time"),
        "avg_hr": first(msg, "avg_heart_rate"),
        "max_hr": first(msg, "max_heart_rate"),
        "speed": first(msg, "enhanced_avg_speed", "avg_speed"),
    }


def level1(ref, ours, label, fails):
    """ref: expected_summary dict; ours: Rust summary dict (recorded values + maxHeartRateBpm)."""
    rec = ours["recorded"]
    got = {
        "distance": rec["distanceMeters"], "timer": rec["timerTimeSeconds"], "elapsed": rec["elapsedTimeSeconds"],
        "avg_hr": rec["averageHeartRateBpm"], "max_hr": ours["maxHeartRateBpm"], "speed": rec["averageSpeedMps"],
    }
    res = {"distance": "distance", "timer": "time", "elapsed": "time", "avg_hr": "hr", "max_hr": "hr", "speed": "speed"}
    for key, want in ref.items():
        have = got[key]
        if want is None or have is None:
            ok = want is None and have is None
        else:
            ok = abs(want - have) <= RES[res[key]]
        if not ok:
            fails.append(f"L1 {label} {key}: fitdecode={want} ours={have}")


def timer_seconds(records, events):
    """Sum of record-to-record time while the timer runs (running until a stop event)."""
    marks = sorted((ts(e), e.get_value("event_type") in TIMER_STOP) for e in events if e.get_value("event") == "timer" and e.get_value("event_type") in TIMER_STOP | {"start"})
    total, stopped, i = 0.0, False, 0
    for a, b in zip(records, records[1:]):
        ta, tb = ts(a), ts(b)
        while i < len(marks) and marks[i][0] <= ta:
            stopped = marks[i][1]
            i += 1
        cursor = ta
        j = i
        while j < len(marks) and marks[j][0] < tb:
            if not stopped:
                total += marks[j][0] - cursor
            cursor, stopped = marks[j][0], marks[j][1]
            j += 1
        if not stopped:
            total += tb - cursor
    return total


def weighted_hr(records):
    """Left-sample time-weighted HR over record intervals; gaps over 3x median (min 5 s) skipped."""
    pts = [(ts(r), r.get_value("heart_rate")) for r in records if r.has_field("timestamp")]
    deltas = [b[0] - a[0] for a, b in zip(pts, pts[1:]) if b[0] > a[0]]
    gap = max(3 * statistics.median(deltas), 5.0) if deltas else 5.0
    num = den = 0.0
    for (ta, ha), (tb, hb) in zip(pts, pts[1:]):
        if ha is None or hb is None or tb <= ta or tb - ta > gap:
            continue
        num += ha * (tb - ta)
        den += tb - ta
    return num / den if den else None


def level2(records, events, ours, fails):
    dist = [r.get_value("distance") for r in records if r.has_field("distance") and r.get_value("distance") is not None]
    timer = timer_seconds(records, events)
    sess = ours["session"]
    want_dist = dist[-1] - dist[0]
    if abs(sess["distanceMeters"] - want_dist) > TOL_DISTANCE_REL * want_dist:
        fails.append(("distance", f"L2 distance: records={want_dist:.2f} ours={sess['distanceMeters']:.2f}"))
    if abs(sess["timerTimeSeconds"] - timer) > TOL_TIME_S:
        fails.append(("timer", f"L2 timer: records={timer:.2f} ours={sess['timerTimeSeconds']:.2f}"))
    hr = weighted_hr(records)
    ours_hr = ours["sessionDerived"]["averageHeartRateBpm"]
    if hr is None or ours_hr is None or abs(hr - ours_hr) > TOL_HR_BPM:
        fails.append(("hr", f"L2 avg HR: records={hr} ours-derived={ours_hr}"))
    pace = timer / want_dist * 1000 if want_dist else None
    ours_pace = sess["averagePaceSecondsPerKm"]
    if pace is None or ours_pace is None or abs(pace - ours_pace) > TOL_PACE_REL * pace:
        fails.append(("pace", f"L2 avg pace s/km: records={pace and round(pace, 1)} ours={ours_pace and round(ours_pace, 1)}"))


def verify_zip(zip_path, binary, importer, work):
    with zipfile.ZipFile(zip_path) as z:
        fits = [n for n in z.namelist() if n.lower().endswith(".fit")]
        assert len(fits) == 1, f"{zip_path.name}: expected one .fit, got {fits}"
        fit = Path(z.extract(fits[0], work))
    sessions, laps, records, events = read_fit(fit)
    fails1, fails2 = [], []
    imported = subprocess.run([str(importer), str(fit)], capture_output=True, text=True)
    import_fail = None
    if imported.returncode:
        where = [line for line in imported.stderr.splitlines() if "rejected" in line]
        import_fail = f"import: {imported.stdout.strip() or 'failed'}" + (f" ({where[-1].split('WARN ')[-1]})" if where else "")
    run = subprocess.run([str(binary), str(fit)], capture_output=True, text=True)
    if run.returncode:
        return 1, ["decode: " + (run.stderr.strip().splitlines() or ["failed"])[-1]], [], import_fail
    ours = json.loads(run.stdout)
    if len(sessions) != 1:
        return len(laps), [f"fitdecode session count {len(sessions)}"], [], import_fail
    level1(expected_summary(sessions[0], False), ours["session"], "session", fails1)
    if len(laps) != len(ours["laps"]):
        fails1.append(f"L1 lap count: fitdecode={len(laps)} ours={len(ours['laps'])}")
    else:
        for i, (lap, mine) in enumerate(zip(laps, ours["laps"])):
            level1(expected_summary(lap, True), mine, f"lap{i + 1}", fails1)
    level2(records, events, ours, fails2)
    return len(laps), fails1, fails2, import_fail


def main():
    zips = sorted(Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "sample-sources/garmin-zips").glob("*.zip"))
    if not zips:
        sys.exit("no zips found")
    binary, importer = build_bins()
    print(f"{'file':<14}{'laps':>5}  {'import':<8}{'L1 recorded':<12}{'L2 recomputed':<14}")
    failed = False
    detail = []
    with tempfile.TemporaryDirectory() as work:
        for z in zips:
            laps, f1, f2, imp = verify_zip(z, binary, importer, work)
            quirks = [(k, m) for k, m in f2 if (z.stem, k) in DEVICE_QUIRKS]
            f2 = [(k, m) for k, m in f2 if (z.stem, k) not in DEVICE_QUIRKS]
            failed |= bool(f1 or f2 or imp)
            l2 = "FAIL" if f2 else "quirk" if quirks else "ok"
            print(f"{z.stem:<14}{laps:>5}  {'FAIL' if imp else 'ok':<8}{'FAIL' if f1 else 'ok':<12}{l2:<14}")
            detail += [f"{z.stem}: {imp}"] if imp else []
            detail += [f"{z.stem}: {m}" for m in f1] + [f"{z.stem}: {m}" for _, m in f2]
            detail += [f"{z.stem}: QUIRK {m} -- {DEVICE_QUIRKS[(z.stem, k)]}" for k, m in quirks]
    print("\n".join(detail))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

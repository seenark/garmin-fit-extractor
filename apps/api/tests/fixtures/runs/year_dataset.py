#!/usr/bin/env python3
# SPDX-License-Identifier: CC0-1.0
"""Write the synthetic test dataset (FIT files and manifest.json) for one Thai date.

Run: python3 apps/api/tests/fixtures/runs/year_dataset.py --reference-date 2026-03-18 --out DIR
Every route, heart rate and time is invented. No randomness, clock or network. Everything is
placed relative to the Monday of the reference week, so any date in one week gives the same FIT
bytes and loading it again only reports duplicates.
"""
import argparse
import bisect
import hashlib
import json
import math
import struct
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
from generate import U8, U16, U32, data, definition, message, wrap

S32 = 0x85
FIT_EPOCH = datetime(1989, 12, 31, tzinfo=timezone.utc)
BANGKOK = timezone(timedelta(hours=7))
HOME = (10.5, 101.0)  # open water in the Gulf of Thailand
FAR = (11.3, 101.6)  # more than 100 km from every other run
# Race places, open water too: each more than 30 km from the others, so no event is suggested for another's run.
DNF_PLACE = (10.0, 101.0)
PAIR_PLACE = (10.0, 101.6)
MIDNIGHT_PLACE = (9.5, 101.3)
# Library events: (name, run case that starts where the event does, days the event is after that run,
# official meters, run cases that belong to it). All carry a real province code and a pin, as they lie at sea.
RACE_EVENTS = (
    ("ฮาล์ฟอ่าวสมมติ", "half-marathon", 0, 21100, ["half-marathon"]),
    ("ครึ่งมาราธอนเกาะสมมติ", "dnf", 0, 21100, ["dnf"]),
    ("เที่ยงคืนรันสมมติ", "before-midnight", 1, 10000, ["before-midnight"]),
    ("สิบโลทุ่นสมมติ", "same-day", 0, 10000, ["same-day"]),
    ("ห้าโลทุ่นสมมติ", "same-day", 0, 5000, []),
)
# The Race Replay run (ADR 0024): an invented half marathon on the day and at the start of the one Race Scene.
# Public roads around Bang Saen, Khao Sam Muk and Ang Sila: out south-east along the beach road, and home
# from the north-west, ending a few meters beyond the start.
REPLAY_START = (13.2923028, 100.9086402)
REPLAY_COURSE = (
    REPLAY_START, (13.2880, 100.9125), (13.2835, 100.9160), (13.2780, 100.9205), (13.2712, 100.9255),
    (13.2650, 100.9300), (13.2664, 100.9336), (13.2835, 100.9255), (13.2930, 100.9200), (13.3010, 100.9150), (13.3090, 100.9122),
    (13.3180, 100.9150), (13.3270, 100.9200), (13.3355, 100.9243), (13.3435, 100.9262), (13.3447, 100.9232), (13.3330, 100.9180),
    (13.3240, 100.9130), (13.3170, 100.9072), (13.3125, 100.9012), (13.3062, 100.9000), (13.3000, 100.9030),
    (13.2955, 100.9058),
    (13.2926839, 100.9082485),  # 60 m north-west of the start
    (13.2922647, 100.9086794),  # 6 m beyond it
)
METERS_PER_DEGREE = 111_320
SEMICIRCLES = 2**31 / 180
VERTICES = 720


def loop(u, k):
    angle = 2 * math.pi * u
    radius = 1 + 0.25 * math.sin((2 + k % 4) * angle)
    return radius * math.cos(angle) * (1.6 if k % 3 == 0 else 1), radius * math.sin(angle)


def eight(u, k):
    angle = 2 * math.pi * u
    return math.sin(angle), math.sin(2 * angle) / (2 + k % 2)


def block(u, k):
    angle = 2 * math.pi * u
    x, y = math.cos(angle), math.sin(angle)
    return math.copysign(abs(x) ** 0.4, x), math.copysign(abs(y) ** 0.4, y) * (0.4 + 0.1 * (k % 4))


def knot(u, k):
    angle = 2 * math.pi * u
    return math.sin(3 * angle), math.sin((2 if k % 2 else 4) * angle)


def out_and_back(u, k):
    v = 2 * min(u, 1 - u)  # the second half retraces the first
    return v, 0.12 * math.sin(3 * math.pi * v) + 0.04 * math.sin(11 * math.pi * v)


def route(shape, k, meters, center):
    """Position by fraction of the distance along `shape`, scaled to `meters` of road."""
    turn = k * 0.7
    points = []
    for i in range(VERTICES + 1):
        x, y = shape(i / VERTICES, k)
        points.append((x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn)))
    lengths = [0.0]
    for a, b in zip(points, points[1:]):
        lengths.append(lengths[-1] + math.dist(a, b))
    scale = meters / lengths[-1]
    east = METERS_PER_DEGREE * math.cos(math.radians(center[0]))

    def at(fraction):
        along = fraction * lengths[-1]
        i = min(bisect.bisect_right(lengths, along), VERTICES)
        part = (along - lengths[i - 1]) / (lengths[i] - lengths[i - 1])
        x, y = (a + (b - a) * part for a, b in zip(points[i - 1], points[i]))
        return (round((center[0] + y * scale / METERS_PER_DEGREE) * SEMICIRCLES),
                round((center[1] + x * scale / east) * SEMICIRCLES))

    return at


def course(points):
    """Position by fraction of the distance along a line of (latitude, longitude) waypoints."""
    east = math.cos(math.radians(points[0][0]))
    lengths = [0.0]
    for a, b in zip(points, points[1:]):
        lengths.append(lengths[-1] + math.hypot(b[0] - a[0], (b[1] - a[1]) * east))

    def at(fraction):
        along = fraction * lengths[-1]
        i = max(1, min(bisect.bisect_right(lengths, along), len(points) - 1))
        part = (along - lengths[i - 1]) / (lengths[i] - lengths[i - 1])
        return tuple(round((a + (b - a) * part) * SEMICIRCLES) for a, b in zip(points[i - 1], points[i]))

    return at


def fit_time(moment):
    return int((moment - FIT_EPOCH).total_seconds())


def activity(start, meters, seconds, step, k, at=None, overlap=False):
    """One running session with records every `step` seconds and 1 km Auto Laps."""
    t0 = fit_time(start)
    waves = 2 * math.pi * 6 / seconds
    record_fields = [(253, 4, U32), (5, 4, U32), (73, 4, U32), (3, 1, U8), (4, 1, U8)]
    if at:
        record_fields += [(0, 4, S32), (1, 4, S32), (78, 4, U32)]
    body = definition(1, 21, [(253, 4, U32), (0, 1, 0), (1, 1, 0)])
    body += data(1, struct.pack("<IBB", t0, 0, 0))
    body += definition(2, 20, record_fields)
    samples = []
    for t in range(0, seconds + 1, step):
        distance = meters * (t / seconds + 0.06 * math.sin(waves * t) / (waves * seconds))
        distance = min(max(distance, 0), meters)
        speed = meters / seconds * (1 + 0.06 * math.cos(waves * t))
        hr = round(122 + 28 * min(t / 600, 1) + 4 * math.sin(t / 97) + k % 7)
        cadence = 82 + t // 60 % 4
        altitude = 8 + 4 * math.sin(2 * math.pi * distance / 1800)
        samples.append((t, distance, hr, cadence, altitude))
        row = struct.pack("<IIIBB", t0 + t, round(distance * 100), round(speed * 1000), hr, cadence)
        if at:
            row += struct.pack("<iiI", *at(distance / meters), round((altitude + 500) * 5))
        body += data(2, row)
    body += data(1, struct.pack("<IBB", t0 + seconds, 0, 4))

    def stats(rows):
        hearts = [row[2] for row in rows]
        climbs = [b[4] - a[4] for a, b in zip(rows, rows[1:])] if at else []
        return (round(sum(hearts) / len(hearts)), max(hearts),
                round(sum(row[3] for row in rows) / len(rows)), round(sum(c for c in climbs if c > 0)))

    bounds = [0]
    for index, row in enumerate(samples[:-1]):
        if row[1] >= 1000 * len(bounds):
            bounds.append(index)
    bounds.append(len(samples) - 1)
    body += definition(3, 19, [(254, 2, U16), (253, 4, U32), (2, 4, U32), (7, 4, U32), (8, 4, U32), (9, 4, U32),
                               (13, 2, U16), (15, 1, U8), (16, 1, U8), (17, 1, U8), (21, 2, U16), (24, 1, 0),
                               (25, 1, 0), (39, 1, 0), (0, 1, 0), (1, 1, 0)])
    sub_sport = 0 if at else 1  # no GPS is a treadmill run
    for lap, (first, last) in enumerate(zip(bounds, bounds[1:])):
        (begin, from_m, *_), (end, to_m, *_) = samples[first], samples[last]
        timer_ms = (end - begin) * 1000
        # Real watches write a lap whose elapsed time runs past the next lap's start.
        elapsed_ms = timer_ms + (1700 if overlap and lap == 1 else 0)
        body += data(3, struct.pack("<HIIIIIHBBBHBBBBB", lap, t0 + end, t0 + begin, elapsed_ms, timer_ms,
                                    round((to_m - from_m) * 100), round((to_m - from_m) * 1000 / (end - begin)),
                                    *stats(samples[first:last + 1]), 7 if last == len(samples) - 1 else 2,
                                    1, sub_sport, 9, 1))
    body += message(4, 18, [(254, 2, U16), (253, 4, U32), (2, 4, U32), (5, 1, 0), (6, 1, 0), (7, 4, U32),
                            (8, 4, U32), (9, 4, U32), (14, 2, U16), (16, 1, U8), (17, 1, U8), (18, 1, U8),
                            (22, 2, U16), (25, 2, U16), (26, 2, U16), (0, 1, 0), (1, 1, 0)],
                    struct.pack("<HIIBBIIIHBBBHHHBB", 0, t0 + seconds, t0, 1, sub_sport, seconds * 1000,
                                seconds * 1000, meters * 100, round(meters * 1000 / seconds),
                                *stats(samples), 0, len(bounds) - 1, 8, 1))
    # local_timestamp(5) is what tells the app the run's Thai calendar date.
    body += message(5, 34, [(253, 4, U32), (5, 4, U32), (0, 4, U32), (1, 2, U16), (2, 1, 0), (3, 1, 0), (4, 1, 0)],
                    struct.pack("<IIIHBBB", t0 + seconds, t0 + seconds + 25200, seconds * 1000, 1, 0, 26, 1))
    return wrap(body, full_identity=True)


def plan_runs(monday):
    """(file stem, case, Thai start, meters, seconds, record step, shape, center, overlapping laps)."""
    def start(days_before, hour, minute):
        return datetime.combine(monday - timedelta(days=days_before), time(hour, minute), BANGKOK)

    runs = [
        ("duration-plan", "duration-plan", start(0, 7, 10), 6000, 2400, 5, loop, HOME, False),
        ("early-morning", "early-morning", start(7, 5, 20), 5000, 1800, 5, block, HOME, False),
        ("half-marathon", "half-marathon", start(15, 5, 0), 21340, 9000, 1, loop, HOME, False),
        ("out-and-back", "out-and-back", start(19, 8, 0), 8000, 2880, 5, out_and_back, HOME, False),
        ("far-away", "far-away", start(23, 16, 0), 7000, 2520, 5, eight, FAR, False),
        ("overlapping-laps", "overlapping-laps", start(30, 18, 0), 5000, 1700, 5, knot, HOME, True),
        ("no-gps", "no-gps", start(37, 19, 0), 5000, 1800, 5, None, None, False),
    ]
    shapes = [loop, eight, block, knot, out_and_back]
    for k in range(52):  # one a week for the year before the reference week
        meters = 4000 + k * 7 % 9 * 800
        seconds = round(meters * (0.34 + k % 5 * 0.01) / 5) * 5
        center = (HOME[0] + (k % 5 - 2) * 0.008, HOME[1] + (k % 7 - 3) * 0.006)
        runs.append((f"ordinary-{k + 1:02}", "ordinary", start(7 * k + 3, *((5, 40), (6, 30), (17, 30))[k % 3]),
                     meters, seconds, 5, shapes[k % len(shapes)], center, False))
    # Appended last, so the runs above keep their place in the sequence.
    runs += [
        ("dnf", "dnf", start(26, 6, 0), 12040, 4500, 5, out_and_back, DNF_PLACE, False),
        ("same-day", "same-day", start(33, 6, 0), 10040, 3300, 5, block, PAIR_PLACE, False),
        ("before-midnight", "before-midnight", start(48, 23, 50), 10050, 3600, 5, loop, MIDNIGHT_PLACE, False),
        # The one run with a date of its own, so that it is the Race Scene's.
        ("race-replay", "race-replay", datetime(2026, 12, 20, 4, 18, tzinfo=BANGKOK), 21100, 8700, 1,
         REPLAY_COURSE, None, False),
    ]
    return runs


def race_events(starts):
    """`starts` maps a run case to its Thai start date and first position."""
    events = []
    for name, case, days_after, meters, cases in RACE_EVENTS:
        day, (lat, lon) = starts[case]
        day = (day + timedelta(days=days_after)).isoformat()
        events.append({"name": name, "firstDate": day, "lastDate": day, "province": "TH-20",
                       "pin": {"lat": round(lat / SEMICIRCLES, 6), "lon": round(lon / SEMICIRCLES, 6)},
                       "distances": [{"meters": meters}], "runs": cases})
    return events


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-date", type=date.fromisoformat, required=True)
    parser.add_argument("--out", type=Path, required=True)
    arguments = parser.parse_args()
    reference = arguments.reference_date
    monday = reference - timedelta(days=reference.weekday())
    arguments.out.mkdir(parents=True, exist_ok=True)
    entries = []
    starts = {}
    digest = hashlib.sha256()
    for k, (stem, case, start, meters, seconds, step, shape, center, overlap) in enumerate(plan_runs(monday)):
        if isinstance(shape, tuple):
            at = course(shape)
        else:
            at = route(shape, k, meters, center) if shape else None
        if at:
            starts[case] = start.date(), at(0)
        content = activity(start, meters, seconds, step, k, at, overlap)
        (arguments.out / f"{stem}.fit").write_bytes(content)
        digest.update(content)
        entries.append({"file": f"{stem}.fit", "case": case,
                        "startTimeUtc": start.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "startDateBangkok": start.date().isoformat(), "distanceMeters": meters,
                        "timerSeconds": seconds, "hasGps": at is not None})
    events = race_events(starts)
    digest.update(json.dumps(events).encode())
    # The digest marks which dataset an account holds, so a changed case is loaded without waiting a week.
    title = f"Test data {digest.hexdigest()[:8]}: easy 45 minutes"
    manifest = {"version": 1, "referenceDate": reference.isoformat(), "referenceWeekStart": monday.isoformat(),
                "runs": entries, "raceEvents": events,
                "plannedWorkouts": [{"date": monday.isoformat(), "kind": "Run",
                                     "title": title, "targetDurationSeconds": 2700}]}
    (arguments.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()

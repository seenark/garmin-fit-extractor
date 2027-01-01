---
name: race-scene
description: Build the 3D Race Scene of another race for Race Replay, or add a landmark to a scene that exists. Use when the user wants ย้อนเส้นทางงานวิ่ง for a new race or another year of one, or wants a place, arch or sign they remember to appear in a replay.
---

# A race people recognise

The runner must say "that is the place". So everything in a scene is **evidence**: open data, or a shape modelled while looking at a photo. What the evidence does not show stays plain, and the scene's notes say so.

The terms are in `CONTEXT.md` (Race Replay, Race Scene, Pace Rival), the decisions in ADR 0024. The stages in `AGENTS.md` still apply; the questions worth asking are in step 1.

Code: `apps/web/src/lib/race-replay/`. `scenes/scene.ts` is the contract; `scenes/bangsaen21-2026/` is the worked example. The stage, story, words and video know no race by name: a scene that needs them changed has found a missing field in the contract.

| The user wants | Do |
|---|---|
| another race, or another year | steps 1 to 7 |
| one more place in a scene | steps 3 to 7 for that place |

Another year of the same race keeps the places and gets its own arch, course line and start: import the models it shares from the older scene.

## 1. Settle the race

Find out yourself: the date, the start, the official distance, whether the app holds a run of it (`ssh.md` has the read-only query), and how the course goes. Ask the user only what they alone know: which places they remember, and which of them matter most.

Done when there is one real run of the race to build against (a FIT file in the gitignored `sample-sources/<scene-id>/`) and a list of places with the kilometre each is passed at. Without a run, stop and say so: an invented course puts the runner in the sea.

## 2. Open data

```bash
uv run .omp/skills/race-scene/scripts/build-scene.py sample-sources/<scene-id>/race.fit /tmp/<scene-id>
```

It writes the five files a scene folder holds, and its header says what each licence asks for. `--also W,S,E,N` takes in the trees of a hill beside the course; `--only` rebuilds one file. Whole scenes stay within about 3 MB, because they live in git.

Done when the files are in the new scene folder with an `ATTRIBUTION.md`, and the printed satellite corners and date are in its `index.ts`.

## 3. Photos, to look at only

Search news sites, the organiser's page and Wikimedia Commons for each place, and for the arch **of that very year**: both faces, one picture from the side, one with people beside it for scale, one at the hour the runners pass. Download to `/tmp`, crop and read the lettering. Street View and Google's 3D tiles are off the table: their terms forbid it.

Photos stay out of the repo and out of textures. Write down per place: the size and what it was judged by, the colours, the words, the side the runner sees, and what no photo shows.

Done when every place has that note, or is dropped for want of a photo. Tell the user which were dropped.

## 4. Model

Each place is one file with an `origin`, a `build…(ground)` returning one vertex-coloured geometry made with `solids.ts`, and a decal sheet for words. Place it by OpenStreetMap coordinates, checked against the satellite image; face it by the photos; stand it on `ground`, which the model must follow.

- **Names are someone's.** Draw the event's own name and the words on a public sign. Leave out every sponsor's and federation's logo. Keep the note that the replay is not made by the organiser.
- `cleared` removes the measured trees and plain blocks a model replaces; `named` removes the map's label it already says.
- The arch stands where the course crosses it in both directions. `openings` are the gaps between its legs: the stage moves the arch sideways so each runner passes through one.
- The shrine, at 86,000 triangles, is as heavy as a place gets; the others are near 10,000. A whole frame stays under 800,000.

Look at each model alone, by day and by night, beside its photo, before it goes in the scene.

Done when the side-by-side convinces you from the runner's side and from the camera's.

## 5. Put it in the story

Add a `Spot`: `from` is the place on the road where it is seen, `toward` what the camera turns to, `rig` how it stands. Runners' GPS distances differ, so `from` finds the place and `km` only says which passage is meant.

What worked, and where to start from:

- A sign or arch: in front of the runner, looking back, with the place behind them (`height` 3 to 4, `back` 10 to 20, `turn` 1, `slow` 0.93).
- A temple or building: from across the road, higher (`height` 26, `back` 80).
- Spots within 5 s of each other in a 60 s clip push each other out; the first in `found` wins. Order them by what the user said matters.

Then register the scene twice: the loader in `scenes/index.ts`, and the server's table in `apps/api/src/races/scenes.rs` (local day, start, least and most metres).

Done when `createStory` lists every spot among its `stops` at 60 s with the real run.

## 6. Look at it

Load the real run into a private instance (`verify-garmin-fit-extractor`, with `GARMIN_FIT_MAP_TILES` set) and open `/extractions/<id>/replay`. Chromium draws it on the GPU with `--use-angle=metal --ignore-gpu-blocklist`; without one, a frame takes a second.

Take a still at every spot, at 0, 2, and the last four seconds, in all four cameras. Check, each by eye: the runner is in the picture and nothing stands in front of them; words on models read left to right; nothing floats or sinks; no map label lies over a model; the place looks like its photo.

iOS closes a page that holds too much, with no error, so a new scene must not hold more than Bangsaen's: about 1.4 GB while playing, as the sum of `footprint -p` for the WebContent and GPU processes of Playwright's WebKit at 393 × 852 and 3x (ADR 0024).

Then watch one whole playback, and make one video. Add the scene to the unit test of arch numbers.

Done when each of those was seen, not assumed.

## 7. Tell the user

Send stills and a clip, not a description. Say in plain words what was judged by eye, what was left out and why, and what was not tried on a phone. Use `CHANGELOG.md` for the user-visible line.

When they correct something, fix the step above that would have prevented it, in the same PR.

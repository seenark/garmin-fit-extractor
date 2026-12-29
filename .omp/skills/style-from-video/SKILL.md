---
name: style-from-video
description: Turn a reference video or image into a new style in Runner's Garage, for one run (Share Style) or a whole year (Year Wrap format). Use when the user attaches or links an example clip and wants it as a style, or asks to add or restyle a Share Style or Year Wrap format.
---

# Style from a reference

A reference shows a **grammar**: what a line, a number or a colour means, and how it moves. Reproduce the grammar with the runner's own data and this app's fonts, themes and words. The clip's content, brand and platform chrome stay behind.

This skill covers the craft. The stages in `AGENTS.md` (grill, spec, tickets, implement) still apply; steps 1 to 4 are the grill, with pictures in place of most questions.

## 1. Read the reference

```bash
S=.omp/skills/style-from-video/scripts
bash $S/frames.sh "<video>" /tmp/ref.png            # one frame a second: the story
bash $S/frames.sh "<video>" /tmp/zoom.png 10 0 3    # 10 fps for 3 s from 0 s: one move
```

Write the grammar down: layout zones; what each mark stands for; how things enter, stay and leave; what the counters follow; how it ends. For each spatial choice, state the **scale rule** (true position, or each item fitted to the frame) and the frame that proves it.

Done when every element is named, screen-recording chrome is excluded, and every rule cites a frame or is marked as a guess.

## 2. Place it

| The reference sums up | It becomes | Follow |
|---|---|---|
| one run | a Share Style | [daily.md](daily.md) |
| a year | a Year Wrap format | [year.md](year.md) |
| only new colours | a Color Theme | `themes.ts` beside the Share Styles |

A look that differs from an existing style only by colour or a switch is a setting of that style. When the clip could serve one run or a year, recommend one and say why.

Done when the target is named and the data it needs exists in the app. Data the app lacks (heart-rate zones, photos, place names) is reported now, with what the style draws in its place.

## 3. Sort the wishes

Put each thing the user asks for in one of three places:

- **This style**: a wish about this look. Default. Year Lines gives each race its own colour; other styles owe nothing to that.
- **A setting**: something runners will differ on, such as length, closing text, or showing elevation. Give it a default that matches the reference.
- **Every style**: only when the user says so, or an ADR already does.

## 4. Show it on real data

Build a throwaway page, outside the app, that plays the style. Then draw it from **real runs** before asking for approval. Made-up routes hide scale problems: Year Lines looked right on invented data and drew specks on a real year.

- Real rows: `bash .omp/skills/style-from-video/scripts/real-runs.sh <year>` prints the path of a JSON file shaped like `GET /api/v2/runs/summary`, so the page reads `items` as the app does. It reads the server from the local-only `ssh.md` and cannot write. It picks the account with the most runs that year, never the Test Account; pass a user id as a second argument for another. The file is owner-only in a temporary folder: delete that folder once the picture is made, and never copy the data into the repository.
- Show stills of the start, middle and end, plus one dark theme and the emptiest and fullest cases.
- Ask only what a picture cannot settle, each with a recommendation.

Done when the user has seen real-data stills and approved them.

## 5. Build

The still and the video come from one drawing, as a pure function of time, so the last frame of the video is the saved picture. Under reduced motion that last frame shows at once.

Colours come from the Color Theme. Derive any extra colours from it and check them on light, dark and BS21 2026, whose background is saturated.

Then follow the branch file from step 2. Add the style to `CHANGELOG.md`, and to `CONTEXT.md` when it brings a new term.

## 6. Check

- Tests and type check of the touched area; the Year Wrap browser tests mock every API, so `vite` alone serves them.
- Look at the real app screen, a saved PNG and frames of a saved MP4 (`frames.sh` works on it too).
- Say plainly what was not tried on a real phone.

## 7. Improve this skill

After the user has reacted to the shipped style, ask what they had to correct. Change the step that would have prevented it, in the same PR as the correction or the next one. Fold the lesson into the step and delete what it replaces, so the skill stays about this length. A wish about one style belongs to that style (step 3), so it stays out of here.

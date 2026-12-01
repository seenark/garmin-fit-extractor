# Design — Runner’s Garage

A shared Hallmark design system for Runner’s Garage: landing, dashboard, Runs,
run detail, calendar, LT and settings. One set of type, color, spacing,
navigation, and interaction rules covers all of them.

## Genre

**Modern-minimal technical.** The interface is an instrument panel for a
specific file workflow: direct, quiet, and precise. The visual language uses
Catppuccin Latte (white paper, blue-gray ink) with Mocha as the dark theme, and
a Catppuccin Blue accent for action and focus.

## Pages

- **Landing** (signed out, `/`): hero with one `Continue with Google` CTA, five
  feature rows each paired with a schematic SVG mock (shapes only, no invented
  numbers), three steps, a closing CTA. It makes no authenticated API call. The
  LT row describes the beginner 30-minute road LT Test Run that yields LTHR, LT
  pace and personal zones (ADR 0009).
- **Dashboard** (signed in, `/`): the latest run, this week against the plan,
  the next three workouts, the current LT card, and Garmin status. Opening it
  triggers an automatic incremental Garmin sync.
- **Runs** (`/history`): run history only, with order, paging, and selection.
  Adding data happens in sheets, not on this page body.
- **Run detail** (`/extractions/:id`): summary, one main chart, a lap column
  chart (taller = faster, width = distance), one HR-zone bar, limitations, and a `⋯` menu (reprocess, export, share
  card, delete). Raw JSON and `<pre>` blocks are never on screen.
- **Calendar** (`/calendar`): one week at a time (a day strip and that day's
  workout cards), with the month grid behind "ดูทั้งเดือน" (phase bands, weekly
  planned-vs-actual chart). Adding or editing a workout or phase happens in a
  sheet, opened from `+` or a card.
- **LT** (`/lt`): current LTHR and LT pace with its source, personal zones,
  the test list, and the LT test sheet.
- **Settings** (`/settings`): theme (Latte/Mocha), HR zones, Garmin connection.

Every page loads only the data it shows. A page asks the API for a view built
for that page, never for a full archive or raw document it then trims in the
browser. The dashboard asks for the latest run, not the run list.

## Charts

Run detail has a single main chart. A metric switch (pace, HR, cadence,
altitude, whichever the run has) swaps the line; lap boundaries are marked and
touch or drag reads the value at each kilometre. Series colours come from
tokens. The calendar's weekly chart sets the plan against the actual distance.

## Sheets

Secondary tasks open as sheets over the page, not as routes: **Garmin**
(connect, key expiry, sync), **add files** (FIT/ZIP, drop or choose), and **LT
test** (pick a run, confirm the 20-minute window). Sheets are dialogs: focus is
trapped, Escape and an explicit cancel close them, and the page behind keeps
its place. Destructive confirmations use the same pattern.

## Theme

All production colors live in the root `tokens.css` file and use OKLCH.

- `--color-paper` — Catppuccin Latte base page field
- `--color-paper-2` / `--color-paper-3` — Catppuccin mantle and crust working surfaces
- `--color-surface` / `--color-surface-raised` — quiet raised panels
- `--color-ink` / `--color-ink-2` — primary and secondary text
- `--color-muted` / `--color-muted-2` — explanatory and metadata text
- `--color-rule` / `--color-rule-strong` — visible technical boundaries
- `--color-accent` / `--color-accent-strong` — Catppuccin Blue action signal
- `--color-accent-soft` — restrained blue tint
- `--color-accent-ink` — text on an accent-filled control
- `--color-admin-accent` / `-strong` / `-soft` — Catppuccin Mauve, mapped onto the accent tokens by the admin app only
- `--color-focus` — keyboard focus ring (blue)
- `--color-success` / `--color-success-soft` — extraction success
- `--color-danger` / `--color-danger-soft` / `--color-danger-ink` — errors and permanent actions
- `--color-code` / `--color-code-ink` — code surface (the landing hand-off mock)
- `--art-*` — Diorama hero scene pastels (decorative, never text)

Accent coverage stays small: active navigation, primary actions, focus, and
status emphasis. Latte paper is white; Mocha is the base night. Both themes
are one `light-dark()` pair per token, and `src/lib/tokens.test.ts` holds text
and accent pairs, admin accent included, to 4.5:1.

## Typography

- **Display and body:** IBM Plex Sans Thai Looped, weights 400–700
  (`--font-display` is `--font-body`). Used for headings, prose, controls,
  tables, and labels.
- **Technical register:** Geist Mono, weights 400–600 (`--font-mono`). Used
  only for metadata, status labels, and timestamps.

The scale follows a major-third rhythm from `--text-base`; headings use
`--text-display` or the named heading steps. Body copy stays at or above 16px,
with a 45–75 character measure where prose allows. Heading style is always
roman and safe to wrap (`min-width: 0`, `overflow-wrap: anywhere`).

## Spacing

The app uses the named 4-point scale in `tokens.css`, from `--space-3xs` to
`--space-4xl`. Use `gap` for sibling relationships. Page framing uses
`--space-md` through `--space-3xl`; controls use `--space-xs` through
`--space-md`; major page sections use `--space-xl` and above. Do not introduce
one-off spacing values in page CSS.

## Motion

Motion is functional and quiet.

- `--ease-out` enters or settles an element; `--ease-in` exits; `--ease-in-out`
  toggles a state.
- `--dur-micro` handles press feedback; `--dur-short` handles hover and color
  shifts; `--dur-medium` handles surface changes; `--dur-long` is reserved for
  the confirmation overlay.
- Only `transform` and opacity may move. Focus rings appear instantly and are
  never transitioned. There are no bounce, parallax, scroll-linked, or
  celebratory animations.
- Reduced motion removes spatial movement and limits transitions to a short
  opacity/color response. The one decorative motion, the drifting petals in the
  hero scene (`.petal`, `petal-drift`), is off under `prefers-reduced-motion`.

## Microinteraction rules

- Buttons expose default, hover (fine pointer only), focus-visible, active,
  disabled, loading, error, and success styling hooks via semantic classes or
  `data-state` attributes.
- Touch targets are at least 44px high. Labels, links, tabs, and controls use
  `white-space: nowrap`; parents reflow instead of clickable text wrapping.
- Drag-and-drop keeps a visible idle/dragging status and always has the
  choose-files fallback.
- Upload and sync success is shown in the result surface; there are no
  success toasts. Errors remain inline, factual, and instructive.
- Deletion is permanent, so the confirmation surface is retained. The dialog
  states exactly what will be removed and offers an explicit cancel action.
- Keyboard focus is visible with a tokenized ring. Hover is never the only
  route to an affordance.

## CTA voice

Primary actions use short, concrete verbs: `เพิ่มไฟล์`, `เชื่อม Garmin`,
`Continue with Google`. Secondary actions are equally direct: `ยกเลิก`,
`ลบ`, `Previous`, `Next`. Failures are Thai sentences saying what happened and
what to do (`reason-copy.ts`); a raw code never reaches the screen. Avoid
hype, invented metrics, and generic success language.

## Navigation and app chrome

The shell is a detached floating pill: wordmark and byline, the main nav, the
theme toggle, signed-in identity, and sign-out. The nav has five items, each
with an icon: Home, Runs (also owns run detail), แผนซ้อม, LT, ตั้งค่า. Exactly
one item carries `aria-current`. Under 48rem the header is brand + account and
the same nav becomes a fixed bottom tab bar, so touch targets stay 44px and
labels single-line. The theme toggle and the Settings theme control share one
store (`lib/theme.ts`), so their labels never disagree. The hero scene shows
on the home route only.

## Responsive allowances

The system is mobile-first and checked at 390px and 1280px in both themes.
Root `html` and `body` use `overflow-x: clip`. Dashboard and landing collapse
to one column. History keeps a real `table` and real
`td` order in the DOM, then presents each row as a readable stacked card below
the content breakpoint. Table cells use `min-width: 0` and long names can break inside their
content without making the document scroll.

App pages may use cards, bordered data surfaces, semantic status badges, and
technical metadata. The Diorama hero scene (`HeroScene`, built from `--art-*`
tokens) is the one decorative image, on the home route. They may
not use fake browser chrome, marketing proof bars, invented stats, or
unrelated page-level sections.

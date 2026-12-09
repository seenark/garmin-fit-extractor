# Design — Runner’s Garage

A shared design system for Runner’s Garage: landing, sign-in, Home, Runs, run
detail, แผนซ้อม (calendar), LT, share and Settings. One set of type, colour,
spacing, navigation, and interaction rules covers all of them. The app behaves
like an iOS app and looks like layered cut paper. The three prototypes in
`docs/prototypes/` are reference only. Prototype A (Large Title) plus
prototype C’s separate Settings button is what the app implements.

## Genre

**Japanese paper-cut, iOS-native.** Every screen is built from flat paper
layers with hard offset shadows and no blur. Colour comes from Catppuccin:
**Latte** is the day scene and **Mocha** is the night scene, with a Catppuccin
Blue accent for action and focus. Content inside the paper stays plain and
iOS-like (full-width rows, chevrons, tabular numbers), so decoration never
makes data harder to read.

## The paper-cut layer

`src/paper.css` and `components/scene.tsx` hold the shared layer. It is
imported once, from the root route.

### Scenes

A scene is a low band of layered SVG ridges drawn from fixed seeds. It has no
raster art. It is decorative (`aria-hidden`) and uses only `--art-*` tokens.
The scene sits in the app shell, above the banners and the large title.

| Route | Scene |
| --- | --- |
| Home (`/`, signed in) | `home`: Fuji with ridges and a runner |
| Runs (`/history`) | `runs`: a road to the horizon |
| Run detail (`/extractions/:id`) | `run-detail`: hills whose front ridge follows the run’s elevation profile. A run with no altitude keeps the seeded default. |
| แผนซ้อม (`/calendar`) | `plan`: a torii gate |
| LT (`/lt`) | `lt`: a lake |
| รองเท้า (`/shoes`, `/shoes/:id`) | none: a list and form surface stays focused |
| Settings (`/settings`) | `settings`: sakura branches. It is a strip inside the sheet header, not in the page shell. |
| Landing (`/`, signed out) | `landing`: the large Fuji scene with sakura branches and drifting petals |
| Sign-in and account status (pending, rejected, suspended) | the `landing` scene, drawn by the screen itself |

Share (`/extractions/:id/share`), every sheet except Settings, and the error
screen have no scene. Tool surfaces stay focused. The shell draws a scene only
for an Approved account.

Rules:

- The scene’s height is reserved in CSS (`.scene`, 7.5rem on a phone, a wider
  low band from 48rem, taller for `landing`). The art never decides the
  height, so a scene cannot move the page.
- Below 48rem a scene uses the phone composition. From 48rem it uses a wide
  composition drawn for that aspect. It is never a stretched phone sheet.
- A torn paper edge (`.scene::after`) joins the scene to the page.
  `html` and `body` use one page colour, so a short page never shows a seam.
- The title sits fully below the scene, with a tall line box
  (`line-height: 1.45`) so Thai tone marks and upper vowels are not clipped.
- **Latte is a day scene. Mocha is a night scene**: dim hills, a moon, stars
  and cool light. Both come from one `light-dark()` pair per `--art-*` token.
  There is no second palette.
- The drifting petals (`.petal`, `petal-drift`) are the one decorative
  motion. They are off under `prefers-reduced-motion`.

### Paper cards

`.card` is a sheet of paper: `--color-paper` fill, a 0.875rem radius, no
border and no blur. Two hard, offset colour layers (`0 3px 0` and `0 6px 0`)
act as the shadow. The default tone is lavender over blue. `data-tone`
(`pink`, `green`, `peach`) switches the pair. Children of `.page-stack`
cycle through three tone pairs. A pressed link card (`a.card:active`)
drops 2px and shrinks its shadow. A card inside a card has no shadow.

Banners (offline, new version, Garmin key) are thin paper cards in the
`banner-stack`, under the scene and above the title. Dialog surfaces
(`.dialog-card`) use a taller pink and mauve layered edge.

### iOS grouped content

Lists inside cards use `.card.card-list` and `.list-row`: at least 3.25rem
high, full width, a hairline divider inset from the left, a title, an optional
sub line, an optional value (tabular numbers), and a chevron for rows that open
something. `.section-label` is the small muted group heading above a card.
`.meter` is the thin progress bar for planned against actual distance.

### CSS layers

`src/index.css` declares the order `@layer base, components;`. Its own rules
sit in `base`. `src/paper.css` and `src/sheet.css` put their rules in
`components`, so the paper-cut shell, cards and sheets beat `index.css`
whatever order the bundler links the chunks in. Custom properties and the page
colour in `paper.css`, and `tokens.css`, stay unlayered. Page CSS (`runs.css`,
`garmin.css`, `backfill.css`, `forms.css` and the rest) is unlayered. Unlayered
rules beat both layers, so a page can refine a shared component without
raising specificity. Put a new shared rule in a layer. Put a page rule in
its page file, unlayered.

### Form fields

`src/forms.css` holds the one look for form controls. It is imported by the
components that render them: the add-files sheet, the Garmin key form and
guide, the LT test sheet and Settings.

- `input.field-control`: text, password, date and number inputs. Paper-2 fill,
  a 0.625rem radius, 1rem text, at least 2.75rem (44 pt) high, full width. The
  border turns accent on hover and the placeholder is muted. A date input
  gets the same box as a text field.
- `.file-picker`: a dashed 44 pt target that covers a real, focusable file
  input. The focus ring draws on the picker.
- `a.tap-row`: a link that is its own 44 pt row.
- `button.small-destructive`: a transparent button in `--color-danger-ink`,
  44 pt square at minimum, with a `--color-danger-soft` hover.

## Pages

- **Landing** (signed out, `/`): the large scene, a hero with one
  `Continue with Google` CTA, five feature rows each paired with a schematic
  SVG mock (shapes only, no invented numbers), three steps, a closing CTA. It
  makes no authenticated API call. The LT row describes the beginner
  30-minute road LT Test Run that yields LTHR, LT pace and personal zones
  (ADR 0009).
- **Sign-in and account status**: the large scene with a paper card. A
  pending, rejected or suspended account sees one status card and signs out
  from the header. It gets no tabs and no gear, because Settings is out of
  reach until the account is approved.
- **Home** (signed in, `/`, large title “Runner’s Garage”): five cards. *Run
  ล่าสุด* (the latest run, one row that opens it), *สัปดาห์นี้* (distance run
  against the plan), *แผนซ้อมถัดไป* (the next three open workouts), the
  current LT card, and *Garmin*. The Garmin card shows the last sync time (or
  a first-sync prompt), a failure or key warning when there is one, the
  Garmin Sync button, and **ตั้งค่า Garmin**, which opens the Garmin sheet.
  With no key the card says so and shows only the sync button, labelled
  `เชื่อม Garmin`. A last card links to the AI guide in Settings. Opening Home
  triggers an automatic incremental Garmin Sync, and a pull down reloads the
  cards.
- **Runs** (`/history`, large title “Runs”): the run count as subtitle and a
  **เลือก** button at the top right. Under the title sit the Garmin Sync
  button and a `+` menu (**เพิ่มไฟล์**, **ดึงย้อนหลังจาก Garmin**). Below
  them are the sort control, the run list with paging, and, until a Garmin
  key exists, an invite card to connect Garmin. Opening Runs triggers an
  automatic incremental Garmin Sync, and a pull down reloads the list. In
  select mode the export bar replaces the tab bar on a phone.
- **Run detail** (`/extractions/:id`): the bar carries **‹ Runs** at the left
  and a `⋯` menu at the right (use this run for LT, share card, reprocess,
  and **ลบ**, which is the last row and uses the danger colour). Then the
  summary metrics, one main chart, a lap column chart
  (taller = faster, width = distance), the shoe section (**รองเท้า**: one shoe
  for the whole run, or a split by Garmin Lap or by km), one HR-zone bar, the
  data limitations, and the export actions. Raw JSON and `<pre>` blocks are never on screen.
- **แผนซ้อม** (`/calendar`): one week at a time (a day strip and that day’s
  workout cards), with the month grid behind **ดูทั้งเดือน** (phase bands,
  weekly planned-against-actual chart). The `+` menu adds a workout or a
  training phase in a sheet. A card opens the same sheet to edit.
- **รองเท้า** (`/shoes`, large title “รองเท้า”): one card per active shoe
  with its total distance (starting distance plus assigned runs), a
  **เลิกใช้** section for retired shoes, the **ยังไม่ระบุรองเท้า** list of
  runs with no shoe, and the Default Shoe rows (general and per Run Type).
  **เพิ่มรองเท้า** opens a sheet. A card opens the shoe page
  (`/shoes/:id`, back link `‹ รองเท้า`) to edit, retire, set a photo or
  delete. Deleting names how many shoe usages it removes.
- **LT** (`/lt`): current LTHR and LT pace with its source, personal zones,
  the test list, and the LT test sheet.
- **Share** (`/extractions/:id/share`): the share-card editor. It has a back
  link, no scene, and every style, theme and size of the card.
- **Settings** (`/settings`): a full-height sheet over the previous tab, in
  this order: account (name, email, **ออกจากระบบ**), theme (Latte or Mocha),
  Garmin (key status, opens key management), HR zone source and boundaries,
  the AI guide.

Every page loads only the data it shows. A page asks the API for a view built
for that page, never for a full archive or raw document it then trims in the
browser. Home asks for the latest run, not the run list.

## Navigation and app chrome

- **Five tabs: Home, Runs, แผนซ้อม, LT, รองเท้า.** Exactly one carries `aria-current`.
  Runs also owns run detail and share; รองเท้า owns `/shoes` and the shoe
  page. Only an Approved account gets the tabs
  and the gear. A signed-out visitor, a pending, rejected or suspended
  account, and the error screen get neither.
- **Phone (under 48rem):** a fixed bottom tab bar, 49 pt plus the safe-area
  inset, so its icons sit above the iPhone Home indicator. The viewport uses
  `viewport-fit=cover` so `env(safe-area-inset-*)` is real. Each tab is an icon over a label. The active tab uses the
  accent. A frosted `--color-paper` backdrop holds the bar. Select mode on
  Runs hides it.
- **Desktop (48rem and up):** a sticky top bar with the wordmark and byline,
  the same five items as pills, and the gear at the right. Content is at
  most `--content-width` (68.75rem, about 1100 px).
- **Account control in the header.** Approved: the gear. Signed in but not
  Approved: **ออกจากระบบ**. Signed out: **เข้าสู่ระบบ**.
- **Gear:** a 44 pt round button that opens Settings. On a phone it floats at
  the top right of each tab page. On desktop it sits in the top bar. It has
  `aria-label="ตั้งค่า"` and carries `aria-current` while Settings is open.
- **Settings is a sheet over the tab it came from.** `/settings` is still a
  route, so a direct link and the browser back button work. **เสร็จ**, a
  drag down, Escape and the browser back button close it. Closing goes back
  when the app has history. A direct load closes to Home.
- **Theme and sign-out live in Settings**, not in the header. The theme row
  and `lib/theme.ts` share one store.
- **Large titles.** Every page uses `PageHeader`: a thin bar (leading
  control, actions) above a 2rem bold title, 2.5rem on desktop. On a phone
  the bar sticks to the top. Once the large title scrolls under it, a compact
  title fades in and a frosted backdrop appears. Scroll position drives the
  collapse and writes to the DOM directly, so scrolling never re-renders or
  moves layout. On desktop the bar and the title are static.
- **Drill-downs** put a back link in the bar’s leading slot (`‹ Runs`, `‹
  กลับ`). Tab roots have none.
- **Banners** (offline, new version, Garmin key) sit under the scene and above
  the title.

## Sheets

Secondary tasks open as sheets over the page, not as routes: **Settings**,
**add files** (FIT or ZIP), **Garmin** (key management and last sync status),
**Garmin Backfill**, **plan** (workout or phase) and **LT test**. One `Sheet`
component serves all of them.

- A phone shows a bottom sheet with a grabber and a layered paper top edge.
  Desktop shows a centred panel with no grabber. Settings is full height.
- Each sheet is a labelled dialog in a portal. The page behind it is `inert`.
  Focus moves into the sheet, is trapped there, and returns to the opener on
  close.
- A sheet closes with its header button (**ปิด**, or **เสร็จ** for Settings),
  Escape, a tap on the backdrop, or a drag down on the grabber and header.
  Past 30% of the sheet height, or a flick faster than 0.6 px/ms, the drag
  closes it. Otherwise the sheet springs back.
- The page behind keeps its place. The share editor is the one variant that
  leaves the page visible and usable.
- Destructive confirmations use the same dialog pattern and name exactly what
  will be removed.

## Garmin Sync and Garmin Backfill

The terms follow `CONTEXT.md`. **Garmin Sync** (“ซิงก์”) pulls new activities
after the last successful sync. The first sync pulls the last 30 days. It runs
by itself when Runs or Home opens, and the runner can start it, at most once
every 5 minutes. **Garmin Backfill** (“ดึงย้อนหลัง”) pulls one chosen day or a
chosen date range, whatever the last sync was.

### The Garmin Sync button

One stateful button, `GarminSyncButton`, appears on Runs and on the Home
Garmin card. Its state derives from the shared connection store, the shared
latest-sync store and the cooldown end time the server reports. It is never
stored separately.

| State | Label | Hint | Press |
| --- | --- | --- | --- |
| No key (`connect`) | `เชื่อม Garmin` | none | opens Garmin key management |
| Key expired or unreadable (`manage-key`) | `ซิงก์ Garmin` | none | opens Garmin key management |
| Ready | `ซิงก์ Garmin` | `ล่าสุด x นาทีที่แล้ว` (or hours, days) | starts an incremental sync now |
| Running | `กำลังซิงก์…` | none | disabled, `aria-busy` |
| Cooldown (before the server’s next-allowed time) | `ดึงย้อนหลัง` | `ซิงก์แล้วเมื่อสักครู่` | opens the Garmin Backfill sheet with today selected |
| Loading | `ซิงก์ Garmin` | none | disabled |

Running wins over cooldown. The cooldown ends at exactly the time the server
enforces for web and MCP syncs, and the button returns to Ready then without
a reload. The hint refreshes every 30 seconds. Ready and Cooldown are disabled
when offline, with the offline reason as the title. A failed start shows a
Thai sentence under the button.

### Pull to refresh

`PullToRefresh` wraps Runs and Home. It handles touch only. A one-finger
downward pull that starts at the top of the page follows the finger with
resistance. Past 70 px the page holds, a paper-disc spinner turns for at least
0.5 s, and the page reloads. A sideways or upward first move, an open dialog,
or a refresh already running leaves the gesture to the page.

What a pull does depends on the same state as the Garmin Sync button:

- Ready: start an incremental sync, then reload.
- Cooldown: reload only, and show the hint `ซิงก์แล้วเมื่อสักครู่` for two
  seconds in a note under the top bar.
- Any other state: reload only.
- Offline: do nothing except show the offline reason.

Under `prefers-reduced-motion` the page does not follow the finger and the
spinner fades in at its resting place.

### The Garmin Backfill sheet

Opened from the `+` menu on Runs (**ดึงย้อนหลังจาก Garmin**, always
available) or from the Sync button in the cooldown. The sheet is mounted for
signed-in accounts under the authenticated layout. A segmented control in the
sheet header picks the mode. The sheet opens in **วันเดียว**. Both modes share
one body height (`min-block-size: 33rem`), so switching modes never resizes
the sheet.

Every date in the sheet uses the Buddhist era (`th-TH-u-ca-buddhist`): the
strip, the range summary, the progress line and the day labels show years
such as 2568, not 2025. Requests to the API still use ISO local dates.

- **วันเดียว (single day).** A horizontally scrolling strip of past days,
  newest on the right, each showing weekday, date and month. A day outside
  the current year also shows a two-digit Buddhist year. A dot marks a day
  that already has a run. The strip starts at today (or the day passed in)
  and loads older days as you scroll back. Tapping a day starts the backfill
  for that day at once, with no confirm step.
- **ช่วงวันที่ (range).** A month calendar. Tap a start day, then an end day.
  The presets **7 วัน**, **30 วัน** and **90 วัน** fill the range in one tap.
  A summary line shows the chosen days. **ดึงช่วงนี้** starts the pull.
  Future days and spans beyond the server maximum cannot be selected.
- Both modes show job progress under the controls as counts: found (`พบ`),
  imported (`นำเข้า`), duplicate (`ซ้ำ`), unsupported (`ไม่รองรับ`) and failed
  (`ไม่สำเร็จ`). Failed activities are listed with the Thai reasons from
  `reason-copy.ts`.
- While a job runs, or when offline, the controls are disabled. The offline
  reason shows in the sheet.

Settings and the Garmin sheet manage the key and show the last sync status
only. They do not start a sync or a backfill.

## Charts

Run detail has a single main chart. A metric switch (pace, HR, cadence,
altitude, whichever the run has) swaps the line. Lap boundaries are marked, and
touch or drag reads the value at each kilometre. Series colours come from
tokens. The calendar’s weekly chart sets the plan against the actual distance.

## Theme

All production colours live in the root `tokens.css` file and use OKLCH.
`paper.css` adds the Mocha night values of the `--art-*` tokens.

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
- `--art-*` — scene and card-edge pastels, with night values in Mocha (decorative, never text)

Accent coverage stays small: active navigation, primary actions, focus, and
status emphasis. Paper-cut colour lives in scenes and card edges. Both themes
are one `light-dark()` pair per token, and `src/lib/tokens.test.ts` holds text
and accent pairs, admin accent included, to 4.5:1.

## Typography

- **Display and body:** IBM Plex Sans Thai Looped, weights 400–700
  (`--font-display` is `--font-body`). Used for headings, prose, controls,
  tables, and labels.
- **Technical register:** Geist Mono, weights 400–600 (`--font-mono`). Used
  only for metadata, status labels, and timestamps.

The scale follows a major-third rhythm from `--text-base`. Body copy stays at
or above 16px, with a 45–75 character measure where prose allows. Large titles
are bold, roman and safe to wrap (`overflow-wrap: anywhere`). Numbers in rows
and metrics use tabular figures.

## Spacing

The app uses the named 4-point scale in `tokens.css`, from `--space-3xs` to
`--space-4xl`. Use `gap` for sibling relationships. Page framing uses
`--space-md` through `--space-3xl`; controls use `--space-xs` through
`--space-md`; major page sections use `--space-xl` and above. Do not introduce
one-off spacing values in page CSS. The tab bar height is `--tab-height` and
the page keeps that much bottom padding on a phone.

## Motion

Motion is functional and quiet.

- `--ease-out` enters or settles an element; `--ease-in` exits; `--ease-in-out`
  toggles a state.
- `--dur-micro` handles press feedback; `--dur-short` handles hover and colour
  shifts; `--dur-medium` handles surface changes; `--dur-long` is reserved for
  the confirmation overlay.
- Only `transform` and opacity move. Focus rings appear instantly and are
  never transitioned. There are no bounce, parallax, or celebratory
  animations. The large-title collapse is the one scroll-linked change, and it
  only toggles opacity.

### Page transitions

Navigation uses the View Transitions API. The direction comes from path depth.
Tab roots are depth 0 and every other path is as deep as its segment count.

- Opening a deeper page (a run from Runs, Home or the calendar) slides in from
  the right.
- Going back slides out to the right.
- Switching tabs is instant, like an iOS tab bar: no transition.
- The top bar, tab bar and gear are never part of a transition. They stay on
  screen while the next page loads, and the tapped tab highlights at once.
- Opening or closing Settings uses no page transition, because the sheet
  animates itself.
- A transition starts only after the next page’s data is ready. The
  navigation progress bar covers the wait, so animation never adds delay.
- Under `prefers-reduced-motion` there is no transition, no sheet animation
  and no petal drift. Where the API is missing the page changes without
  animation.

## Interaction rules

- Every tappable control is at least 44 pt high and wide. Tab bar items are
  49 pt. Labels, links, tabs, and controls use `white-space: nowrap`; parents
  reflow instead of clickable text wrapping.
- Buttons expose default, hover (fine pointer only), focus-visible, active,
  disabled, busy, error, and success styling hooks via semantic classes or
  `data-state` attributes. Hover is never the only route to an affordance.
- Keyboard focus is visible with a tokenized ring.
- Drag-and-drop on Runs keeps a visible idle and dragging status and always
  has the choose-files fallback.
- Upload and sync success shows in the result surface; there are no success
  toasts. Errors stay inline, factual, and instructive.
- Deletion is permanent, so the confirmation surface is retained. The dialog
  states exactly what will be removed and offers an explicit cancel action.
- The `⋯` and `+` menus close on Escape and on an outside tap. Choosing an
  item returns focus to the trigger before a sheet opens. The destructive row
  of the `⋯` menu (**ลบ** on run detail) uses `--color-danger-ink`.
- Select mode on Runs (**เลือก**, then **เสร็จ**) shows checkboxes, a
  selection row (**เลือกหน้านี้**, **ล้างการเลือก**) and an export bar with the
  count and **ส่งออก JSON**. On a phone the bar is fixed to the bottom and
  hides the tab bar. On desktop it sticks to the bottom of the page. **ส่งออก
  JSON** opens the export sheet (privacy options, Coach JSON, Full JSON).
  Run detail shows the same export actions inline in a card.

## Loading feedback and layout stability

A visitor is never left guessing, and nothing jumps.

- **Navigation progress bar.** A thin bar at the top shows only after the
  router has been pending for 150 ms. Once shown, it stays at least 300 ms,
  so a fast load never flashes it. While it shows, the page is dimmed
  (`main.page[aria-busy]`) and the cursor is `progress`.
- **Busy buttons.** A button that starts work sets `aria-busy="true"` and is
  disabled for the duration. The cursor is `progress`. The label may change
  (`กำลังซิงก์…`, `กำลังส่งงาน…`) but the width stays within the button’s
  reserved room.
- **Skeletons and reserved sizes.** A card or box that loads data keeps one
  size across its loading, failed and loaded states. Home cards remember the
  height they had on the last visit (`useRememberedHeight`) and fall back to
  a measured minimum on the first visit. A failed card says so in place and
  does not take the others down. Scenes reserve their height in CSS. The
  pull-to-refresh spinner is fixed under the top bar and the page content
  moves by `transform`, so a pull never changes layout. The calendar subtitle
  reserves a line while its summary loads.
- **Budget: CLS of 0.05 or less on every page**, on a phone (390 px) with
  slow-4G and a 4x slower CPU, and on desktop for Home. The Playwright specs
  `layout-stability-home`, `layout-stability-pages` (Runs, run detail,
  calendar, LT) and `layout-stability-share` measure it on the production
  build. They use the helper in `e2e/cls.ts` (`newThrottledMobilePage`,
  `settledCls`), and a failing run prints which elements shifted. They run
  through `scripts/e2e.ts`, which serves the build and sets
  `PLAYWRIGHT_PROD_URL`.
- The page loads fonts and API data without moving content already on screen.
  A shift the user causes (a tap, a sheet) is outside the budget.

## CTA voice

Primary actions use short, concrete verbs: `เพิ่มไฟล์`, `เชื่อม Garmin`,
`ซิงก์ Garmin`, `ดึงย้อนหลัง`, `Continue with Google`. Secondary actions are
equally direct: `ยกเลิก`, `ลบ`, `เสร็จ`, `ดูทั้งเดือน`. Failures are Thai
sentences saying what happened and what to do (`reason-copy.ts`); a raw code
never reaches the screen. Avoid hype, invented metrics, and generic success
language.

## Responsive allowances

The system is mobile-first and checked at 390px and 1280px in both themes.
Root `html` and `body` use `overflow-x: clip`. Home and landing collapse to one
column. Runs keeps a real `table` and real `td` order in the DOM, then
presents each row as a readable stacked card below the content breakpoint.
Table cells use `min-width: 0` and long names can break inside their content
without making the document scroll. The tab bar respects the iPhone safe area
at the bottom, and the top bar respects it at the top.

App pages may use paper cards, grouped rows, semantic status badges, and
technical metadata. They may not use fake browser chrome, marketing proof bars,
invented stats, or unrelated page-level sections.

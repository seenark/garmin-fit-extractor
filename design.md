# Design — Runner’s Garage

The design system of the Runner’s Garage web app. The app is mobile only. It behaves like an iOS app and looks like warm paper. ADR 0015 records the decisions. `docs/prototypes/mobile-app.html` is the approved visual reference. The older prototypes (`a-large-title.html`, `b-cards.html`, `c-sheets.html`) are history.

The sources of truth are `tokens.css` (tokens), `apps/web/src/paper.css` (app frame, rows, titles), `sheet.css`, `transitions.css`, `press.css`, `emblem.css` and `lib/motion.ts` (springs). This document states the rules those files follow.

## Genre

**Warm paper, iOS-native.** The page is a sheet of cream paper in light and warm charcoal stock in dark. A fixed grain and fibre overlay gives it texture. Raised things lift off the page with one soft shadow. Colour comes from data, status and a few paper-cut pictures. Content stays plain and iOS-like: big numbers, short rows, hairlines, chevrons.

There is no desktop layout. A wide screen shows the phone column in the centre.

## Tokens

All colour, font and space tokens live in the root `tokens.css`. Colour literals appear only there. Each colour is one `light-dark()` pair. `color-scheme` picks the side: the OS preference by default, or `data-theme="light|dark"` on `<html>` once the theme resolves.

### Paper

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--color-paper` | `#f4efe4` | `#1e1c19` | page stock |
| `--color-paper-2`, `-3` | `#ece6d8`, `#e9e2d2` | `#181613`, `#12110f` | sunken fields |
| `--color-surface` | `#fbf8f1` | `#292620` | raised paper |
| `--color-surface-raised` | `#fffdf8` | `#332f28` | thumb of a segmented control |
| `--color-ink`, `-2` | `#2c2a31`, `#4f4b55` | `#efe9de`, `#cbc3b6` | text |
| `--color-muted`, `-2` | `#625d68`, `#645f5a` | `#a79f93`, `#a09889` | secondary text |
| `--color-rule`, `-strong` | translucent brown, `#8a8272` | translucent cream, `#6d665b` | hairlines |
| `--color-press`, `--color-fill` | 7% and 8% brown | 7% and 9% cream | hover, press, segmented track |
| `--color-overlay` | 42% ink | 60% black | sheet scrim |

Text tokens hold 4.5:1 on every surface. `src/lib/tokens.test.ts` checks the pairs.

### Accent and status

- **Accent is blue:** `--color-accent`, `-strong`, `-soft`, `-ink` (text on a filled control), `--color-focus`. Dark values are lighter blues.
- **Admin accent is violet** (`--color-admin-accent*`). Only the admin app maps it onto the accent tokens.
- **Status:** `--color-success` and `-soft`, `--color-danger`, `-soft` and `-ink`.
- **Metric colours** (text-safe): `--color-pace` blue, `--color-hr` red, `--color-power` amber, `--color-cadence` teal, `--color-elevation` green.
- **HR zone fills** (not text): `--color-zone-gray`, `-blue`, `-green`, `-yellow`, `-orange`, `-red`, `-purple`. Each has a dark value.
- **Code surface:** `--color-code` and `-ink` stay dark in both themes. Raw JSON uses them.

Accent coverage stays small: active tab, primary action, links, focus, selected state.

### Grain and fibre

One fixed, non-interactive element (`.paper-grain`, in `index.html`) covers the screen at `--z-tooltip`. Its background is `--grain` plus `--fibre`, two SVG turbulence images from `tokens.css`. Light stock uses `mix-blend-mode: multiply` at opacity 0.32. Dark stock uses `overlay` at 0.55. Blend modes cannot ride `light-dark()`, so `--grain-blend` and `--grain-opacity` follow the same two switches (OS preference and `data-theme`).

### Elevation

There is one shadow, the paper lift. `--lift` is a pale inset top edge, a tight contact shadow and a soft drop. `--lift-high` is the taller version for dialogs (`--shadow-dialog`). There are no coloured offset shadows and no hard shadows. Banners, the account button, emblems, the segmented thumb and chips use `--lift`.

### Type

- **Kanit** (500 to 700): titles, section headings, and every number that is a headline (distance, pace, zone chip, day number). It comes from `@fontsource/kanit`.
- **IBM Plex Sans Thai Looped** (400 to 700): all running text, controls and labels (`--font-body`).
- **Geist Mono** (`--font-mono`): metadata only.

The large title is 2rem, bold, `letter-spacing: -0.02em`. Its line height is 1.45 so Thai tone marks and upper vowels are not clipped. Line heights are fixed numbers, never `normal`, so the font swap cannot move the page. Numbers in rows and metrics use `font-variant-numeric: tabular-nums`. Titles wrap with `overflow-wrap: anywhere`.

### Space, radius, motion tokens

- Space is a 4-point scale, `--space-3xs` (0.125rem) to `--space-4xl`. Do not add one-off values in page CSS. Use `gap` between siblings.
- Radius: `--radius-control` 0.5rem, `--radius-card` 0.875rem, `--radius-dialog` 1rem, `--radius-pill`.
- Easing and duration tokens (`--ease-out`, `--dur-micro` 120ms, `--dur-short` 220ms) serve colour and opacity changes. Anything that follows a finger uses a spring (see Motion).
- Stacking: `--z-sticky` 200 for the bars, `--z-modal` 400, `--z-tooltip` 600 for the grain.

## Theme

The preference has three values: **auto**, **สว่าง** (light), **มืด** (dark). `lib/theme.ts` owns it.

- It is stored in `localStorage` under `rg-theme`. The old `latte` and `mocha` values migrate to light and dark. Anything else is auto.
- Auto follows `prefers-color-scheme` live, with no reload.
- The inline script in `apps/web/index.html` resolves the theme before first paint and sets `data-theme`. It mirrors `lib/theme.ts`.
- `meta[name="theme-color"]` follows the theme: `#f4efe4` in light, `#1e1c19` in dark.
- The control is the **ธีม** section in Settings. The Share Card’s Color Theme is a separate setting and is unchanged.

## Layout rules

- **No boxed cards.** A page is not a stack of bordered or shadowed boxes.
- **A section is a heading plus rows.** The heading is Kanit with an optional trailing text link (**ดูทั้งหมด**, **แผนซ้อม**). Rows follow, separated by inset hairlines. The hairline starts at the row’s left padding and ends at the right edge. Do not wrap a section in a box.
- **Row anatomy:** at least 3.25rem high, full width. An optional emblem or lead at the left, a title, an optional sub line in muted text, an optional value (Kanit, tabular), a chevron when the row opens something. A pressed row darkens (see Press feedback).
- **Inset grouped lists** (a rounded raised block of rows) appear only in sheets and forms, which means Settings and the plan, shoe, LT and Garmin sheets. Nowhere else.
- **Two button kinds.** The filled **primary** (accent fill, `--color-accent-ink` text) and the **text** button (accent text, no fill; `quiet`, `secondary` and `danger` are all text buttons). Inside sheets and dialogs only, a text button may carry a tinted ghost fill (`--color-accent-soft` for secondary, `--color-danger-soft` for danger). The danger colour marks the destructive row of a menu.
- **Touch targets are 44 px (2.75rem) or larger,** both ways. The tab bar items are 49 px high. Labels, links and controls use `white-space: nowrap`; the parent reflows instead.
- **The column.** The app is one column, `--app-column` (26.875rem, about 430 px), centred. `--column-gutter` is the space on each side. The nav bar, tab bar, sheets and pull-to-refresh indicator align to the column through it. A faint hairline marks the column edge on a wide screen. Pages pad `--space-md` left and right.
- **Segmented control** (`.segmented`): a `--color-fill` track with a `--color-surface-raised` thumb under the chosen segment. It replaces dropdowns and previous/next pairs.
- **Form controls** (`forms.css`): inputs use the `--color-paper-2` fill, a 0.625rem radius, 1rem text and a 44 px minimum height. The file picker is a dashed 44 px target over a real file input.
- **CSS layers.** `index.css` declares `@layer base, components;`. `paper.css` and `sheet.css` put their rules in `components`. Page CSS is unlayered and so refines them without raising specificity. Tokens and the page colour stay unlayered.

## App frame

The frame lives in the root layout. Pages fill slots in it.

- **Nav bar.** Fixed at the top, `--bar-height` (3rem) plus the safe-area inset. Three slots in a grid: **leading** (the back control on a drill-down), **title** (the compact title) and **trailing** (page actions). The bar is transparent at the top. Once content scrolls under it (`data-scrolled`) a translucent paper layer with an 18 px blur and a soft edge shadow fades in. Once the large title has gone under it (`data-collapsed`) the compact title fades in. Both flags are written straight to the DOM from a scroll listener, so scrolling never re-renders.
- **Large title.** The first thing in the page. It scrolls with the content. A tab root puts the **account button** at its right: a 44 px round raised paper button with the account’s initial, linking to Settings (`aria-label="ตั้งค่า"`). A drill-down has no account button. An optional eyebrow sits above the title and a subtitle below.
- **Tab bar.** Fixed at the bottom, 49 px plus the safe-area inset. Translucent paper with an 18 px blur and a top hairline. Five tabs in this order: **Home, Runs, แผนซ้อม, LT, รองเท้า**. Each is an icon over an 11 px label. The active tab uses `--color-accent-strong` and carries `aria-current="page"`. Runs also owns run detail and share. รองเท้า owns the shoe pages. Select mode on Runs hides the bar.
- **Who gets what.** Only an approved account that accepted the Privacy Policy gets the tabs and the account button. A signed-out visitor sees **เข้าสู่ระบบ** at the nav bar’s right. A pending, rejected or suspended account, or one waiting on consent, sees **ออกจากระบบ** instead. The share editor and the error screen have no frame.
- **Banners** (offline, new Garmin key, new version) sit at the top of the page, above the large title. Each is a thin raised paper strip with `--lift`, at least 44 px high.
- **Safe areas.** `viewport-fit=cover` makes `env(safe-area-inset-*)` real. The nav bar pads the top inset and the tab bar the bottom inset. The page keeps `--nav-offset` at the top and `--tab-height` at the bottom.
- **Navigation progress.** A thin bar shows only after the router has been pending 150 ms and stays at least 300 ms. The page dims (`main.page[aria-busy]`) while it shows.

### Back rule

There is one back control, `components/back.tsx`, in the nav bar’s leading slot. It is the same size and in the same place on every drill-down page and does not move during a page transition. Its label is the parent’s title (**‹ Runs**, **‹ รองเท้า**).

A route declares its parent in static data (`to`, `title`, `label`). The rule (`lib/back.ts`):

1. If the entry before this one in history is the parent, step back in history. The parent keeps its scroll position and its loaded list.
2. Otherwise go to the parent and **replace** this entry, so a shared link or a refresh never leaves a dead end behind it.

The edge swipe and the share modal’s close use the same rule. Tab roots have no back control.

### Tab memory

Each tab remembers the last place the user was inside it (`lib/tab-memory.ts`), including the query string. It is kept in `sessionStorage` under `tab-memory`, and bad or tampered storage is dropped, never thrown. A tab-bar tap does one of three things:

- Another tab: resume that tab’s remembered location, or its root when it has none.
- This tab, deeper than its root: pop to the tab’s root.
- This tab at its root: scroll to the top.

Run detail and share belong to Runs. `/settings` belongs to no tab and leaves the memory alone.

## Pages

Every page asks the API for a view built for that page, never for an archive it trims in the browser.

- **Landing** (signed out, `/`): the paper landscape across the top, the title **Runner’s Garage**, one sentence, one **Continue with Google** button, five feature blocks (each with a schematic mock, shapes only, no invented numbers), three steps and a closing button. It makes no authenticated API call. The LT block describes the beginner 30-minute road LT Test Run that yields LTHR, LT pace and personal zones (ADR 0009).
- **Sign-in, consent, account status:** the landscape, a title and one action. No tabs.
- **Home** (`/`, large title **วันนี้**, eyebrow the date): the week panel (this week’s distance in big Kanit numbers against the plan, with a progress strip) sits over the one big paper-cut landscape. Sections follow: **รันล่าสุด**, **แผนซ้อมถัดไป**, **LT ของคุณ**, **Garmin** (last sync, the Garmin Sync button, key warnings) and **เชื่อมกับ AI**. Opening Home runs an incremental Garmin Sync. A pull reloads.
- **Runs** (`/history`, large title **Runs**, subtitle the run count): the nav bar holds **เลือก** at the left and the `+` and sort actions at the right. The run list is grouped by month (month and Buddhist year only) in rows with the run-type emblem. It loads 50 at a time and fetches the next page when the end sentinel nears the viewport. Pages loaded in the session are kept, so returning from a run restores the list and the scroll. The URL keeps `order` only.
- **Run detail** (`/extractions/:id`): the title is the run’s name, the run-type emblem at the right of the title, the share icon and the `⋯` menu in the nav bar. Then the summary numbers, one main chart, the lap chart, the shoe section, one HR-zone strip, the data limitations and the export actions. Raw JSON never sits on the page.
- **แผนซ้อม** (`/calendar`): the week strip, that day’s workouts with emblems, **ดูทั้งเดือน** for the month view. `+` opens the plan sheet.
- **LT** (`/lt`): current LTHR and LT pace with the source, personal zones as rows with coloured zone chips, the test list. The LT test sheet adds a test.
- **รองเท้า** (`/shoes`): active shoes with photo or emblem and total distance, retired shoes, the **ยังไม่ระบุรองเท้า** list and the default-shoe rows. `+` opens the shoe sheet. A shoe opens its page (back **‹ รองเท้า**).
- **Share** (`/extractions/:id/share`): a full-screen modal editor (see Share modal).
- **Race Replay** (`/extractions/:id/replay`): a full-screen modal in the Share editor’s frame, for a run with a Race Scene. The picture fills it and keeps its own colours and words; the paper controls below hold play, the scrubber, the cameras, the Runner Look and the options. **วิดีโอ** makes an MP4 of what is on screen.
- **Settings** (`/settings`): a full-height sheet over the previous tab. Sections in order: **บัญชี** (name, email, **ออกจากระบบ**), **Garmin**, **ธีม**, HR zone source and boundaries, the AI guide. These sections are inset grouped lists, as in every sheet.

## Sheets

Secondary tasks open as sheets: Settings, add files, Garmin, Garmin Backfill, plan, LT test, shoe, export. One `Sheet` component serves all of them, and `Sheet` is the only bottom sheet.

- A sheet is as wide as the column. It has a grabber, a header (title at the left, **ปิด** or **เสร็จ** at the right) and a body. Its top corners use `--radius-dialog`. A second shadow of paper below the edge keeps a spring overshoot from showing a gap.
- It is a labelled dialog in a portal. The page behind is `inert`. Focus moves in, is trapped, and returns to the opener on close.
- It closes with its header button, Escape, a tap on the backdrop (on the click, not the press), or a drag down. The scrim fades with the sheet’s position (`--sheet-p`).
- Settings is the tall variant (`data-size="full"`).
- Destructive confirmations use the same dialog pattern. They name exactly what will be removed.
- Inside a sheet, forms and rows use inset grouped lists and the ghost secondary button.

### Sheet drag rules

- The grabber and header always drag. Controls inside the header do not start a drag.
- The body of the **tall** sheet drags too, but only when it is scrolled to the top and the finger moves down. A body drag claims the gesture after 4 px of downward travel. An upward move, or a body that has scrolled, leaves the gesture to the scroll. A field never starts a drag.
- The sheet follows the finger 1:1. Above the top it rubber-bands.
- A catch: touching a sheet that is still springing stops it, and the finger takes over from where it is.
- On release the sheet is released with the finger’s velocity. A finger that rested 100 ms or more before lifting has none. The release decision is `releaseDecision`: close when velocity is downward and the projected end point passes half the sheet’s height, or when the sheet is past half and the finger is still. Otherwise the sheet springs back.
- Touch uses native listeners (a claimed gesture must call `preventDefault`). Mouse and pen use pointer events.

## Share modal

The share editor is a full-screen modal over the run page, with every style, theme and size tool of the Share Card. When the run page is right behind it, it slides up from the bottom. A direct load just appears. **ยกเลิก** or a pull down on its top bar slides it away and then the back rule runs. A pull follows the finger, rubber-bands above the top, and releases with velocity like a sheet. There is no tab bar or nav bar behind it, so nothing hidden is focusable.

## Motion

Motion is physical. Anything that follows a finger, or lands where a finger left it, is a spring from `lib/motion.ts`. Springs take a **damping ratio** and a **response** (seconds), accept an initial velocity, and settle on a velocity and position threshold. Only `transform` and `opacity` move. Focus rings appear instantly.

| Use | Damping | Response (s) |
| --- | --- | --- |
| Sheet open | 0.86 | 0.34 |
| Sheet close and snap back | 1.0 | 0.36 |
| Page transition (`linear()` easing) | 1.0 | 0.38 |
| Swipe back (release) | 1.0 | 0.32 |
| Week strip settle | 1.0 | 0.32 |
| Share modal enter | 1.0 | 0.4 |
| Share modal leave and snap back | 1.0 | 0.36 |

Damping 0.86 gives the sheet one small overshoot on open. Everything else is critically damped.

- **Momentum projection.** `project(v, d)` is the distance a release at `v` px/s would coast: `v/1000 · d/(1−d)`. The default `d` is **0.998** (sheets, swipe back, share modal). The week strip uses **0.99** (`FLICK_DECEL`), so a flick carries it further.
- **Rubber band.** Past an edge, a drag of `o` px in a view of `dim` px moves `o·dim·c/(dim + c·|o|)` with `c = 0.55`.
- **Velocity** is read from the last five pointer samples.
- **Release decision.** Commit when the velocity points the right way and the projected end point passes half the size, or when the position is past half and the finger is still. Otherwise cancel.

### Page transitions

Navigation uses the View Transitions API (`lib/transitions.ts`, `transitions.css`). Direction comes from path depth: tab roots are depth 0, every other path is its segment count.

- A deeper page pushes in from the right over the old page, which drifts 30% left and dims. Going back is a 150 ms crossfade in place: nothing moves sideways, and the returning page is already where it was scrolled. Tab to tab is instant, like an iOS tab bar.
- The curve is the damping 1.0, response 0.38 spring, generated once as a CSS `linear()` easing plus its settle time (`--page-ease`, `--page-duration`, `lib/spring-easing.ts`).
- Only the column’s content moves. The nav bar, tab bar and back chevron have their own view-transition names, so they never slide. The title and back label crossfade. While a transition runs the nav bar is solid paper, because a backdrop blur cannot be captured.
- A transition starts after the next page’s data is ready, so it never adds delay.
- Opening or closing Settings uses no page transition. The sheet animates itself.
- A gesture that already moved the page (edge swipe) asks the navigation it triggers to skip the transition.
- A view transition cannot be interrupted. A user waits for it before the next navigation.

### Reduced motion

`prefers-reduced-motion: reduce` turns off every spring and slide.

- Page transitions become a 150 ms crossfade.
- A sheet and its scrim fade in 0.2 s. A sheet closes without sliding. Share modal and week strip land without animating.
- An edge swipe back that commits navigates at once.
- Press feedback does not scale. It only tints the background.
- Pull-to-refresh does not follow the finger. The spinner fades in at its resting place.
- Smooth scrolling is off.

### Reduced transparency

The app has no `prefers-reduced-transparency` rule. The bars stay translucent paper. This is a known gap.

## Gestures

- **Edge swipe back** (`components/edge-swipe-back.tsx`). A 24 px strip along the left edge owns the gesture. It exists only on drill-down pages: never on tab roots, never in the share editor, never while a dialog is open.
  - A pointer down within **24 px** of the left edge starts tracking.
  - The gesture goes live after **10 px** of movement that is mostly horizontal and to the right. A vertical first move releases it to the page scroll.
  - The page then follows the finger 1:1 (`translate3d`), with a shadow on its edge. Under it is plain paper and the parent’s title in the nav bar, not the real parent page. The title crossfades with the drag.
  - On release a spring (damping 1.0, response 0.32) carries the finger’s velocity to the edge or back to 0. A commit runs the back control’s own action, without a second transition. If no route change comes within 1.5 s, the page returns.
- **Week strip** (`components/week-strip.tsx`). Three weeks side by side in a track one screen wide. A sideways drag moves the track 1:1 once it passes 10 px. A vertical first move leaves the gesture to the page. On release the flick is projected (`d = 0.99`) and rounded to a whole week. The track springs to it (1.0, 0.32), then the week changes. A drag’s release is never a tap on a day. Arrow keys move the selected day.
- **Sheet drag.** See Sheet drag rules.
- **Pull to refresh** (`components/pull-to-refresh.tsx`, Runs and Home, touch only). A one-finger downward pull that starts at the top of the page follows the finger at half speed, up to 120 px. A sideways or upward first move (past 8 px), an open dialog or a refresh already running leaves the gesture to the page. Past **70 px** the page holds at 52 px, a paper-disc spinner turns for at least 0.5 s, and the page reloads. What a pull does follows the Garmin Sync state: ready, it starts an incremental sync then reloads; cooldown, it reloads and shows **ซิงก์แล้วเมื่อสักครู่** for two seconds; offline, it only shows the offline reason.
- **Menus.** The `⋯` and `+` menus close on Escape and on an outside tap. Choosing an item returns focus to the trigger before a sheet opens.

## Press feedback

Press feedback is immediate. A passive `touchstart` listener on the document (`lib/press.ts`) makes iOS Safari apply `:active`.

- **Rows** (`.list-row`, `.tap-row`, `.runs-row-link`) tint with 8% of the text colour for 100 ms.
- **Buttons and chips** (`.button`, `.share-chip`, `.shoe-chip-auto`, `button.quiet`, the Garmin Sync button) scale to **0.96** in 100 ms.
- **Tab icons** scale to **0.9**.
- The back control, tab labels and the account button dim or shrink slightly on press.
- Hover applies on fine pointers only. Hover is never the only route to an affordance.
- Reduced motion removes the scale and tints at 12%.

## Emblems

An emblem is a small paper-cut tile, 2.875rem (3.75rem large), with a rounded corner, `--lift` and a dot (sun, or a moon for rest). It sits at the start of a row like an App Store icon. It is `aria-hidden`. Two layers of cut paper (`--emb-<kind>-a` far, `-b` near) sit on a tile colour (`--emb-<kind>-s`), with a hairline shade under each cut. A plain SVG with no filter keeps a long list cheap.

`lib/emblem.ts` maps a Planned Workout kind and a Run Type to a kind. The first matching rule wins:

| Source | Emblem |
| --- | --- |
| workout kind Strength | `strength` |
| workout kind Rest | `rest` |
| an LT test | `lt` |
| Run Type matches `lt`, `lthr`, `threshold` | `lt` |
| `hill`, `เนิน`, `ขึ้นเขา` | `hill` |
| `interval`, `fartlek`, `repeat` | `interval` |
| `tempo`, `เทมโป` | `tempo` |
| `long`, `ยาว` | `long` |
| `recover`, `ฟื้น` | `recovery` |
| `easy`, `เบา`, `สบาย` | `easy` |
| `race`, `แข่ง` | `race` |
| missing or unknown Run Type | `run` (neutral) |

Order matters: “Long Easy Run” is long, and “LT test” is not easy. Matching is case-insensitive on the free-text Run Type name.

A **shoe emblem** shows the shoe’s photo when it has one. Otherwise it shows a cut-out shoe tinted from `--shoe-0` to `--shoe-7`. `shoeTint(id)` hashes the shoe id, so a pair keeps its colour.

## Landscape art

The paper-cut landscape (`components/landscape.tsx`) is one picture: a sky gradient, stars (night only), a sun or moon, a cloud and three layers of hills with a road and a front ridge. Each shape is a paper cut with a small drop shadow filter. It has **no characters**: no runner, no figures.

- It appears in three places: the Home week panel, the sign-in, consent and account-status screens and the landing page, and the error screen.
- Colour comes only from `--art-*` tokens, so one markup is a day scene on paper and a moonlit scene on charcoal.
- It is decorative (`aria-hidden`).
- Its height is reserved in CSS (`clamp(12rem, 52vw, 16rem)`), never taken from the art, so it cannot move the page. A torn paper edge joins it to the page.
- Run, plan, LT and shoe pages have no landscape. Their pictures are emblems.

## Garmin Sync and Garmin Backfill

The terms follow `CONTEXT.md`. **Garmin Sync** (“ซิงก์”) pulls new activities after the last successful sync. The first sync pulls the last 30 days. It runs by itself when Runs or Home opens, and the runner can start it, at most once every 5 minutes. **Garmin Backfill** (“ดึงย้อนหลัง”) pulls one chosen day or a chosen date range, whatever the last sync was.

### The Garmin Sync button

One stateful button, `GarminSyncButton`, appears on Runs and in the Home Garmin section. Its state derives from the shared connection store, the shared latest-sync store and the cooldown end time the server reports. It is never stored separately.

| State | Label | Hint | Press |
| --- | --- | --- | --- |
| No key (`connect`) | `เชื่อม Garmin` | none | opens Garmin key management |
| Key expired or unreadable (`manage-key`) | `ซิงก์ Garmin` | none | opens Garmin key management |
| Ready | `ซิงก์ Garmin` | `ล่าสุด x นาทีที่แล้ว` (or hours, days) | starts an incremental sync now |
| Running | `กำลังซิงก์…` | none | disabled, `aria-busy` |
| Cooldown (before the server’s next-allowed time) | `ดึงย้อนหลัง` | `ซิงก์แล้วเมื่อสักครู่` | opens the Garmin Backfill sheet with today selected |
| Loading | `ซิงก์ Garmin` | none | disabled |

Running wins over cooldown. The cooldown ends at exactly the time the server enforces for web and MCP syncs, and the button returns to Ready then without a reload. The hint refreshes every 30 seconds. Ready and Cooldown are disabled when offline, with the offline reason as the title. A failed start shows a Thai sentence under the button.

### The Garmin Backfill sheet

Opened from the `+` menu on Runs (**ดึงย้อนหลังจาก Garmin**, always available) or from the Sync button in the cooldown. A segmented control in the sheet header picks the mode. The sheet opens in **วันเดียว**. Both modes share one body height (`min-block-size: 33rem`), so switching modes never resizes the sheet.

Every date in the sheet uses the Buddhist era (`th-TH-u-ca-buddhist`): the strip, the range summary, the progress line and the day labels show years such as 2568, not 2025. Requests to the API still use ISO local dates.

- **วันเดียว (single day).** A horizontally scrolling strip of past days, newest on the right, each showing weekday, date and month. A day outside the current year also shows a two-digit Buddhist year. A dot marks a day that already has a run. The strip starts at today (or the day passed in) and loads older days as you scroll back. Tapping a day starts the backfill for that day at once, with no confirm step.
- **ช่วงวันที่ (range).** A month calendar. Tap a start day, then an end day. The presets **7 วัน**, **30 วัน** and **90 วัน** fill the range in one tap. A summary line shows the chosen days. **ดึงช่วงนี้** starts the pull. Future days and spans beyond the server maximum cannot be selected.
- Both modes show job progress under the controls as counts: found (`พบ`), imported (`นำเข้า`), duplicate (`ซ้ำ`), unsupported (`ไม่รองรับ`) and failed (`ไม่สำเร็จ`). Failed activities are listed with the Thai reasons from `reason-copy.ts`.
- While a job runs, or when offline, the controls are disabled. The offline reason shows in the sheet.

Settings and the Garmin sheet manage the key and show the last sync status only. They do not start a sync or a backfill.

## Charts

Run detail has a single main chart. A metric switch (pace, HR, cadence, altitude, whichever the run has) swaps the line. Lap boundaries are marked, and touch or drag reads the value at each kilometre. Series use the metric colour tokens. The lap chart is columns: taller is faster, wider is longer. Time in HR zones is one paper strip in the zone colours. The calendar’s weekly chart sets the plan against the actual distance.

## Interaction rules

- Buttons expose default, focus-visible, active, disabled, busy, error and success styling through semantic classes or `data-state`.
- Keyboard focus is visible: a 2px `--color-focus` ring with a 3px offset. It is never transitioned.
- A button that starts work sets `aria-busy="true"` and is disabled for the duration. The label may change (`กำลังซิงก์…`), but the button keeps its width.
- Upload and sync success shows in the result surface. There are no success toasts. Errors stay inline, factual and instructive.
- Deletion is permanent, so the confirmation dialog stays. It states exactly what will be removed and offers an explicit cancel.
- Drag and drop on Runs keeps a visible idle and dragging state and always has the choose-files fallback.
- Select mode on Runs (**เลือก**, then **เสร็จ**) shows checkboxes, a selection row (**เลือกหน้านี้**, **ล้างการเลือก**) and an export bar with the count and **ส่งออก JSON**. The bar is fixed to the bottom and replaces the tab bar. **ส่งออก JSON** opens the export sheet (privacy options, Coach JSON, Full JSON).

## Loading feedback and layout stability

Nothing jumps.

- A card or block that loads data keeps one size across its loading, failed and loaded states. Home sections remember the height they had on the last visit (`useRememberedHeight`) and fall back to a measured minimum on the first visit. A failed section says so in place and does not take the others down.
- The landscape reserves its height in CSS. The pull-to-refresh spinner is fixed under the nav bar and the content moves by `transform`, so a pull never changes layout.
- Fonts and API data load without moving content already on screen. A shift the user causes (a tap, a sheet) is outside the budget.
- **Budget: CLS of 0.05 or less on every page**, on a 390 px phone with slow-4G and a 4x slower CPU. The Playwright specs `layout-stability-home`, `layout-stability-pages` and `layout-stability-share` measure it on the production build with the helper in `e2e/cls.ts`. They run through `scripts/e2e.ts`.
- Root `html` and `body` use `overflow-x: clip`. Long names break inside their content, so the document never scrolls sideways.

## CTA voice

Primary actions use short, concrete verbs: `เพิ่มไฟล์`, `เชื่อม Garmin`, `ซิงก์ Garmin`, `ดึงย้อนหลัง`, `Continue with Google`. Secondary actions are equally direct: `ยกเลิก`, `ลบ`, `เสร็จ`, `ดูทั้งเดือน`. Failures are Thai sentences saying what happened and what to do (`reason-copy.ts`). A raw code never reaches the screen. Avoid hype, invented metrics and generic success language.

App pages may use rows, status badges, emblems and technical metadata. They may not use fake browser chrome, marketing proof bars, invented stats or unrelated page-level sections.

## Open checks on a real iPhone

ADR 0015 lists what has not run on a device yet: whether a view transition blocks input, whether the edge swipe collides with Safari’s own back gesture in a browser tab (standalone PWA mode has none), whether a drag from the body of the tall sheet fights scrolling, and whether the safe areas and the status bar style are right.

# Export Coach/Full JSON

Select activities, pin an export snapshot, preview, copy or download JSON.

## Sub-features
- Coach JSON and Full JSON panels; privacy toggles `รวมข้อมูลตำแหน่ง`, `รวมตัวระบุอุปกรณ์` (off by default).
- Snapshot expires after 15 minutes; Copy reads the exact pinned server text.

## How to get to it (user POV)
History → `เลือก` → tick activity → `ส่งออก JSON` → `เตรียม Coach JSON` → `ตรวจ snapshot ก่อน Copy` → `Copy Coach JSON`.

## Driving it with Playwright
`bun --no-env-file $S/drive.ts export`. Observable end state: status text `คัดลอก JSON จาก snapshot นี้แล้ว`, clipboard parses as JSON with an `activities` array (`coach.json`). Full JSON: same buttons with `Full`; Download triggers a browser download named `runs-full.json`.

## Gotchas
- Needs clipboard permissions in the browser context (set in `drive.ts`).
- Preview must run before Copy is enabled.

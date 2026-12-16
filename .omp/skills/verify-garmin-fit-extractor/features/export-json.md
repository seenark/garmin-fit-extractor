# Export Coach/Full JSON

Pin an export snapshot of selected activities, preview, copy or download JSON.

## Sub-features
- Two entry points: run detail `เมนูเพิ่มเติม` → menuitem `AI-coach JSON` / `Full-data JSON` (one-mode sheet `run-export-sheet`), and Runs select mode → `ส่งออก JSON` (sheet `export-sheet`, dialog `ส่งออก JSON`, regions `ส่งออก Coach JSON` and `ส่งออก Full JSON`, plus `สร้าง snapshot ใหม่`).
- Privacy toggles `รวมข้อมูลตำแหน่ง`, `รวมตัวระบุอุปกรณ์` (off by default); toggling one resets prepared snapshots.
- `เตรียม Coach JSON` / `เตรียม Full JSON` pins a snapshot (shows `ขนาด JSON`, `สร้างเมื่อ`, `หมดอายุ`, omissions). Snapshot expires after 15 minutes.
- `ตรวจ snapshot ก่อน Copy` enables `Copy …` and `Download …`; Copy writes the exact pinned server text.

## How to get to it (user POV)
Run detail → `⋯` → `AI-coach JSON`; or Runs → `เลือก` → tick activity → `ส่งออก JSON`.

## Driving it with Playwright
Detail path: `bun --no-env-file $S/drive.ts export`; clipboard saved to `coach.json`.
History path: `เลือก` → `getByLabel(/^เลือกกิจกรรม /).first().check({force:true})` → `ส่งออก JSON` → scope to `getByRole("region",{name:"ส่งออก Coach JSON"})` (button names repeat across both regions) → `เตรียม Coach JSON` → `ตรวจ snapshot ก่อน Copy` → `Copy Coach JSON`.
Observable end state: region status `คัดลอก JSON จาก snapshot นี้แล้ว`; clipboard JSON has `mode:"coach"`, an `activities` array, `privacy`, `privacyOmissions`. Download: `page.waitForEvent("download")` → `runs-full.json` / `runs-coach.json`, status `ส่งคำขอดาวน์โหลดให้เบราว์เซอร์แล้ว`.

## Gotchas
- Needs clipboard permissions in the browser context (set in `drive.ts`).
- Preview must run before Copy/Download are enabled.

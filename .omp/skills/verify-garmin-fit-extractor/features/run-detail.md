# Run detail

Distance, stat grid, charts, laps, HR zones and actions for one activity.

## Sub-features
- Big distance `run-distance`; status badge `.runs-processing .status-badge` (`รอประมวลผล`, `กำลังประมวลผล`, `พร้อมอ่าน`, `ประมวลผลไม่สำเร็จ`).
- Stat grid `.rd-stats`: 5 metric tiles `div.rd-stat` (`Timer Time`, `เพซเฉลี่ย`, `หัวใจเฉลี่ย`, `ความสูงที่ขึ้น`, `รอบขา`) plus button cells `run-shoe-cell` (`รองเท้า`) and `run-type-cell` (`ประเภท`, hidden when the source is unavailable).
- Charts region `กราฟ` with radiogroup `เลือกข้อมูลที่แสดง` (`Pace`, `HR`, `Cadence`, `ความสูง`); headings `Lap`, `เวลาใน HR Zone`, optional `ข้อจำกัดของข้อมูล`.
- Nav icons: `แชร์โซเชียล` → `/extractions/<id>/share` (Share Card editor), `เมนูเพิ่มเติม` → sheet `จัดการกิจกรรม` with menuitems `AI-coach JSON`, `Full-data JSON`, `ใช้ run นี้คำนวณ LT`, `ประมวลผลใหม่`, `ลบกิจกรรม`.
- Delete: alert `confirm-delete` (`ลบกิจกรรมนี้ไหม?`), plain buttons `ลบกิจกรรม` / `ยกเลิก` (no typed confirmation) → back to `/history`.

## How to get to it (user POV)
Runs → tap a row (`a.runs-row-link`).

## Driving it with Playwright
`bun --no-env-file $S/drive.ts detail`. Observable end state: URL `/extractions/<uuid>`, radiogroup `เลือกข้อมูลที่แสดง` visible, badge `พร้อมอ่าน`, five `.rd-stats > div.rd-stat`, screenshot `4-detail.png`. Reprocess: menu → `ประมวลผลใหม่`, badge returns to `พร้อมอ่าน`. Delete: menu → `ลบกิจกรรม` → `confirm-delete` → `ลบกิจกรรม`; row count drops by 1.

## Gotchas
- The `กราฟ` region renders as a placeholder before decode; wait for the radiogroup (drive waits 45 s) to prove decoded data.
- `.rd-stats > .rd-stat` counts 7 (button cells included); use `div.rd-stat` for the 5 metrics.
- Delete is permanent — only on throwaway data.

# Admin approval of users (recipe only, not scripted)

New Google users are `Pending`; every data API returns `403 ACCOUNT_NOT_APPROVED` until an admin approves them.

## Sub-features
- Admin PWA at `/admin/` (separate Vite app `apps/admin`). Tabs `รออนุมัติ` (Pending queue: `อนุมัติ`, `ปฏิเสธ`), `ผู้ใช้ทั้งหมด` (filter `สถานะ`; `ระงับ`, `เปิดใช้ใหม่`), `บันทึกการเปลี่ยนแปลง` (audit, newest first, `โดย <admin> เมื่อ …`).
- `ลบ account` opens a dialog; `ลบถาวร` enables only when `พิมพ์อีเมลเพื่อยืนยัน` matches the email (case-insensitive).
- Suspend revokes sessions: the user's next API call is `401`. Approve makes it `200` at once.

## How to get to it (user POV)
`/admin/` → `ชื่อผู้ใช้` / `รหัสผ่าน` → `เข้าสู่ระบบ` (server env `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH`, an argon2id hash).

## Driving it with Playwright
launch.sh sets `e2e-admin` / `e2e-admin-password` but builds only the main SPA. After launch:
1. `cd apps/admin && bunx --no-env-file vite build --outDir ../web/.e2e-dist-verify-3199/admin` (the API serves `<static dir>/admin`; no restart; cleanup.sh removes it with the web build).
2. `curl -s -o /dev/null -c /tmp/p.jar "$VERIFY_URL/api/v1/auth/test-login?user=p1&status=Pending"`; `curl -b /tmp/p.jar $VERIFY_URL/api/v2/runs` → 403 `ACCOUNT_NOT_APPROVED`.
3. Browser: `/admin/` → wrong password shows alert `ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง` → correct login shows `เข้าสู่ระบบเป็น e2e-admin`.
4. `getByTestId("user-row").filter({hasText:"p1@example.test"})` → `อนุมัติ` (row leaves the queue; curl → 200) → tab `ผู้ใช้ทั้งหมด` → `ระงับ` (curl → 401) → `เปิดใช้ใหม่` → `ลบ account` → type the email → `ลบถาวร`.
5. Tab `บันทึกการเปลี่ยนแปลง`: 4 `audit-row`s for the user, newest first: `อนุมัติแล้ว → ลบ account แล้ว`, `ระงับ → อนุมัติแล้ว`, `อนุมัติแล้ว → ระงับ`, `รออนุมัติ → อนุมัติแล้ว`. `ออกจากระบบ` returns to heading `เข้าสู่ระบบผู้ดูแล`.

## Gotchas
- Without ADMIN_* env every `/api/admin/*` is `503 ADMIN_NOT_CONFIGURED`.
- Non-GET `/api/admin/*` need `Sec-Fetch-Site: same-origin` (or a matching `Origin`); raw curl POSTs are rejected. Drive through the browser.
- Use curl (not Playwright `APIRequestContext` under Bun) for the test-login cookie: Bun's Playwright request client fails on the relative `Location: /` redirect.

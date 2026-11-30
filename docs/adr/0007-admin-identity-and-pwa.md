---
status: accepted
---

# Admin เป็นตัวตนจาก env และ PWA แยกที่ /admin/

Admin ไม่ใช่ผู้ใช้ Google ตั้งค่าด้วย `ADMIN_USERNAME` และ `ADMIN_PASSWORD_HASH` (argon2id PHC สร้างด้วย `admin-hash` ที่อ่านรหัสผ่านจาก stdin แบบไม่ echo) ถ้าขาดตัวใดตัวหนึ่ง `/api/admin/*` ทุกเส้นตอบ `503 ADMIN_NOT_CONFIGURED` hash ที่อ่านไม่ได้ทำให้ API ไม่ start การตรวจรหัสผ่านทำเสมอแม้ username ผิด และ username เทียบแบบ constant-time จึงตอบ `ADMIN_INVALID_CREDENTIALS` เหมือนกัน

Session อยู่ใน `admin_sessions` (เก็บ SHA-256 ของ token, หมดอายุ 12 ชั่วโมง) cookie ชื่อ `garmin_fit_admin` ต่างจาก cookie ผู้ใช้ ตั้ง `HttpOnly`, `SameSite=Strict`, `Secure` ตามกฎเดียวกับ cookie ผู้ใช้ (redirect URI ของ Google เป็น https) และ **`Path=/api/admin`** เบราว์เซอร์จึงส่ง cookie นี้เฉพาะ admin API ไม่ส่งไป API ของแอปหลักหรือ shell ของ `/admin/` ซึ่งเป็น static ไม่มีข้อมูล ไม่ต้องใช้ cookie สองใบ API ฝั่ง admin อ่านเฉพาะ cookie นี้ และ API ผู้ใช้ไม่อ่านมัน

Login ผิด 5 ครั้งใน 15 นาทีจาก IP เดียวกันถูกล็อก 15 นาที (`429 ADMIN_LOCKED`) นับใน `admin_login_attempts` ล็อกแล้วไม่ตรวจรหัสผ่านแม้ถูก login สำเร็จล้างตัวนับ IP ของ client: แอปรันหลัง cloudflared บน localhost จึงเชื่อ `CF-Connecting-IP` เฉพาะเมื่อ peer ของ TCP เป็น loopback ไม่เช่นนั้นใช้ที่อยู่ peer เอง (ปลอม header เพื่อเลี่ยงการล็อกไม่ได้) เมื่อไม่มี peer จะรวมเป็นกลุ่ม `unknown` การทำงานนี้ต้องให้ `main` ใช้ `into_make_service_with_connect_info`

Approve/reject ทำได้เฉพาะผู้ใช้ `Pending` ในธุรกรรมเดียวกับการเขียน `admin_audit_log` (ใคร เมื่อไร จาก/เป็นสถานะใด) ตารางนี้ไม่มี FK ไป users เพื่อให้ประวัติอยู่หลังลบ account

Admin PWA คือ Vite app แยก `apps/admin` ใช้ `tokens.css` และ font ร่วมกับแอปหลัก แต่ accent เป็น Mauve build ลง `<static>/admin` API เสิร์ฟด้วย `nest_service("/admin")` และ SPA fallback อยู่ใน `/admin` เท่านั้น manifest มี `id`, `scope`, `start_url` เป็น `/admin/` และ icon ของตัวเอง แอปหลักไม่ประกาศ `/admin/` ใน manifest ของมัน

ยังไม่ได้ทดสอบการติดตั้งคู่กันบน iOS และ desktop จริง `id` กับ `scope` ที่ต่างกันทำให้เบราว์เซอร์ถือเป็นสองแอป [INFERENCE] ถ้า iOS ติดตั้งสองแอปจาก origin เดียวกันไม่ได้ ให้ย้าย admin ไป subdomain แล้วอัปเดต ADR นี้

แอปหลักเป็น PWA ของตัวเอง (`id` และ `scope` เป็น `/`, `public/manifest.webmanifest`) service worker เขียนมือที่ `/sw.js` (ไม่ใช้ workbox เพื่อไม่เพิ่ม dependency; Vite แค่ฉีดรายการ asset ที่ hash แล้วตอน build) scope `/` ครอบ `/admin/` ในเชิงเทคนิค จึงให้ handler ปล่อย `/admin/**` และ `/api/admin/**` ผ่านไปที่เครือข่ายเสมอ ไม่ cache และไม่ตอบ navigation fallback ด้วย shell ของแอปหลัก Admin PWA ไม่ลงทะเบียน service worker ของตัวเอง ทั้งสองแอปจึงติดตั้งคู่กันได้โดย manifest ไม่ทับกัน ออฟไลน์ดูได้เฉพาะ GET ของ `/api/v1/auth/me`, `/api/v2/runs*`, `/api/v2/plan*`, `/api/v2/settings/*` (network-first, cache `rg-api` แยกผู้ใช้: ล้างเมื่อ logout, เมื่อ `/auth/me` ตอบ id อื่นหรือไม่ผ่าน) ไม่แก้ข้อมูลและไม่มี Share Target ปุ่มที่เขียนข้อมูลถูกปิดผ่าน `useOffline()` ที่เดียว

## ปรับปรุงด้านความปลอดภัย

- **นับก่อนตรวจรหัสผ่าน** `admin_login_attempts` นับความพยายามด้วย `INSERT … ON CONFLICT DO UPDATE … RETURNING` ก่อนรัน Argon2 อนุญาตสูงสุด 5 ครั้งต่อ IP ต่อหน้าต่าง 15 นาที ครั้งที่ 6 ได้ `429 ADMIN_LOCKED` (ลบคอลัมน์ `locked_until` แล้ว ใน migration 0020) การตรวจรหัสผ่านพร้อมกันได้ไม่เกิน 2 งานทั่วทั้งแอป (semaphore) งานที่เกินได้ `429 ADMIN_BUSY` และไม่ถูกนับ
- **IP ของ client** เชื่อ `CF-Connecting-IP` เฉพาะเมื่อ peer ของ TCP อยู่ใน `GARMIN_FIT_TRUSTED_PROXIES` (CIDR คั่นด้วย comma) ค่าเริ่มต้นคือ loopback และช่วง private (`10/8`, `172.16/12`, `192.168/16`) เพราะ cloudflared บน host เข้าถึง container ผ่าน docker-proxy ทำให้ peer เป็น gateway ของเครือข่าย `intranet` (บน server จริงคือ `192.168.16.1`) compose เปิดพอร์ตที่ `127.0.0.1` เท่านั้น จึงมีแต่ host และ container ข้างเคียงที่เป็น peer ได้ ไม่ได้ปักช่วง IP ของ `intranet` เพราะการเปลี่ยน IPAM ต้องสร้างเครือข่ายใหม่
- **CSRF** request ที่เปลี่ยนสถานะภายใต้ `/api/admin/*` (ทุก method ยกเว้น GET/HEAD/OPTIONS) ต้องมี `Sec-Fetch-Site: same-origin` หรือ `Origin` ตรงกับ `GARMIN_FIT_APP_ORIGIN` ไม่เช่นนั้น `403 CROSS_SITE_REQUEST` (SameSite นับระดับ site ดังนั้น subdomain พี่น้องของ `codesook.dev` ยังส่งมาพร้อม cookie ได้)
- **Cookie** เมื่อ origin เป็น https (redirect URI ของ Google หรือ `GARMIN_FIT_APP_ORIGIN`) ใช้ชื่อ `__Host-garmin_fit_admin` ซึ่งบังคับ `Secure`, `Path=/`, ไม่มี `Domain` ส่วนการรันผ่าน http ตอนพัฒนายังใช้ชื่อ `garmin_fit_admin` กับ `Path=/api/admin` เป็นข้อยกเว้นที่ตั้งใจ

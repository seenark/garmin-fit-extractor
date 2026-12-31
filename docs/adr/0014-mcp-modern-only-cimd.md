---
status: accepted
---

# MCP ใช้ spec 2026-07-28 อย่างเดียว และลงทะเบียน client ด้วย CIMD อย่างเดียว

แทนส่วน transport, `initialize` และ Dynamic Client Registration ของ ADR 0008 ส่วนอื่นของ ADR 0008 (OAuth server เดิมที่ล็อกอินด้วย Google, PKCE, resource binding, consent ราย scope) ยังใช้อยู่

**Protocol.** `/mcp` รองรับเฉพาะ protocol version `2026-07-28` (modern) ไม่มี `initialize` และไม่มีโค้ดของ legacy era request ที่ไม่มี `_meta` ของ modern หรือขอเวอร์ชันอื่นได้ error ที่ระบุเวอร์ชันที่รองรับ เราใช้ SDK ทางการ (rmcp) แทน protocol ที่เขียนเอง

เหตุผล: spec อนุญาต server แบบ modern-only (การรองรับ legacy เป็น MAY) และการทดสอบจริงวันที่ 2026-12-09 ด้วย probe แบบ modern-only ไม่มี auth แสดงว่า claude.ai ส่ง `initialize` (`2025-11-25`) ตอนเพิ่ม connector เมื่อได้ 400 ก็ส่ง `server/discover` แบบ modern ต่อทันที แล้ว `tools/list` และ `tools/call` ทำงานแบบ modern ทั้งหมด รายงานของบุคคลที่สามก่อนหน้า (ต.ค. 2026) ที่ว่า claude.ai เพิ่ม server แบบ modern-only ไม่ได้จึงไม่เป็นจริงแล้ว claude.ai เรียก `server/discover` ก่อนทุก `tools/call` ดังนั้น discover ต้องไม่แตะฐานข้อมูล

ทางเลือกที่ไม่เลือก: dual-era (ตอบ `initialize` ด้วย) ทำให้ต้องดูแลสองยุคโดยที่ client เดียวที่รองรับ (Claude) ไม่ต้องการแล้ว

**Client registration.** authorization server ประกาศ `client_id_metadata_document_supported: true` และ `none` ใน `token_endpoint_auth_methods_supported` และไม่มี `registration_endpoint` แล้ว `client_id` ที่รับคือ HTTPS URL ที่มี path ระบบดึงเอกสารนั้นตอน authorize ตรวจว่า `client_id` ในเอกสารตรงกับ URL ตรงตัว และ `redirect_uri` ต้องอยู่ทั้งในเอกสารและใน allowlist เดิม (`https://claude.ai/api/mcp/auth_callback` และ loopback ไม่สนพอร์ต) การดึงจำกัด HTTPS, ขนาด, timeout, ห้ามปลายทางเป็น address ภายใน และ cache ผล ตาราง `oauth_clients` ถูกลบ

เหตุผล: spec 2026-07-28 deprecate DCR และให้ใช้ CIMD Claude รองรับ CIMD เป็นค่าเริ่มต้นเมื่อ metadata ประกาศสองค่านี้ และ Claude Code มีเอกสาร CIMD ของตัวเอง CIMD ไม่สร้างแถว client ใหม่ทุกครั้งที่เชื่อม จึงไม่ต้องมีงานลบ client เก่าอีก

ราคาที่จ่าย: ผู้ใช้ที่เชื่อม connector ไว้ด้วย DCR ต้องเชื่อมใหม่หนึ่งครั้ง และ OAuth server ต้องเรียก URL ภายนอก ซึ่งเพิ่มพื้นผิว SSRF ที่ต้องให้คนที่รู้เรื่อง security ตรวจ

**Discover ต้องมี bearer token (เบี่ยงจาก spec story 28).** spec ให้ `server/discover` เรียกได้โดยไม่ล็อกอิน แต่เรากำหนดให้ทุก request รวมถึง discover ต้องมี token เพราะ Claude เริ่ม sign-in จาก 401 ของ request แรกที่ไม่มี token ถ้าตอบ discover โดยไม่ auth Claude จะไม่รู้ว่าต้อง OAuth ต้นทุนต่อ request ถูกคุมไว้ที่ `SELECT` เดียวที่มี index (`db::find_access_token`) ไม่มีการลบ record หมดอายุในเส้นทางนี้ (query กรอง `expires_at` อยู่แล้ว การลบทำตอนออก code/token)

**CIMD hardening เกิน spec.** ดึงเอกสารเฉพาะ port 443, ต้องเป็น `Content-Type: application/json`, ปฏิเสธเอกสารที่มี `client_secret`, cache ผลล้มเหลว 60 วินาที (negative cache), และดึงพร้อมกันได้ 4 รายการ ที่เกินตอบ `temporarily_unavailable` หน้า consent แสดง host ของ `client_id` และเตือนเมื่อ redirect เป็น loopback

**เอกสาร client ของเราเอง (เพิ่ม 2026-12-31).** agent ที่ไม่มีเอกสาร CIMD ของตัวเอง (เช่น omp) ใช้ `<origin>/oauth/agent-client.json` เป็น `client_id` ได้ รับเฉพาะ loopback `/callback` เซิร์ฟเวอร์รู้เนื้อหาเอกสารนี้อยู่แล้วจึงไม่ดึงผ่านเครือข่าย โปรแกรมใดบนเครื่องผู้ใช้ก็ใช้ `client_id` นี้ได้ หน้า consent จึงเรียกมันว่าโปรแกรมบนเครื่องนี้ ไม่ใช้ชื่อแอปเรา และยังแสดงคำเตือน loopback ไม่เลือกเปิด Dynamic Client Registration กลับมา ผู้ใช้ agent กลุ่มนี้จึงต้องตั้ง client ID เองหนึ่งครั้ง

**ข้อยกเว้นของกฎ HTTP seam.** unit test ของตัวกรอง address ใน `cimd.rs` ตั้งใจเป็นข้อยกเว้น: ทดสอบ IP สาธารณะ/ภายในผ่าน HTTP ไม่ได้เพราะปลอม address ไม่ได้

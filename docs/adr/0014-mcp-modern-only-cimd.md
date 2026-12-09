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

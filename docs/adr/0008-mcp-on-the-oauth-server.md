---
status: accepted
---

# MCP บน OAuth server เดิม: DCR + PKCE + resource binding

Claude (claude.ai, Desktop, mobile) เชื่อม remote MCP server ผ่าน custom connector เราเสิร์ฟ `POST /mcp` (Streamable HTTP แบบ stateless ตอบ `application/json`, `GET`/`DELETE` ตอบ 405, ไม่มี session id) บน API เดิม และเพิ่มสิ่งที่ MCP authorization spec ต้องการลงใน OAuth server ที่มีอยู่แล้ว (login ด้วย Google, ต้องเป็น `Approved`) แทนที่จะสร้าง auth ตัวที่สอง

URL สาธารณะมาจาก `GARMIN_FIT_APP_ORIGIN` ที่มีอยู่แล้ว ไม่เพิ่มตัวแปรใหม่ ค่านี้เป็นทั้ง issuer (`/.well-known/oauth-authorization-server`) และฐานของ resource `<origin>/mcp` (`/.well-known/oauth-protected-resource` ทั้งแบบ root และ `/mcp`) ไม่ตั้งค่าไว้ endpoint เหล่านี้ตอบ 503 ดีกว่าเดา host จาก request เพราะ Claude เทียบ `resource` กับ URL ที่ผู้ใช้วาง ตรงตัว

**Client registration.** รองรับ Dynamic Client Registration (RFC 7591) เก็บใน `oauth_clients` (migration 0018) เฉพาะ public client (`token_endpoint_auth_method: none`) และจำกัด redirect URI ไว้ที่ `https://claude.ai/api/mcp/auth_callback` กับ loopback `http://localhost` / `http://127.0.0.1` (ไม่สนพอร์ตตอนเทียบ ตาม RFC 8252) อย่างอื่นตอบ `invalid_redirect_uri` เพื่อไม่ให้เป็น open registrar Claude ลงทะเบียนใหม่ทุกครั้งที่เชื่อม client ที่เก่ากว่า 1 วันและไม่มี refresh token ถูกลบตอนลงทะเบียนครั้งถัดไป **ไม่ทำ Client ID Metadata Documents**: ต้องดึง URL ภายนอกพร้อมป้องกัน SSRF, cache และ timeout เพิ่มโค้ดและพื้นผิวโจมตีโดยไม่ได้อะไร เพราะ Claude ใช้ DCR ต่อเมื่อ metadata ไม่ประกาศ `client_id_metadata_document_supported` เรา**ไม่ประกาศ**ค่านี้ ถ้าวันหนึ่ง Claude ยกเลิก DCR ให้กลับมาทำ

**PKCE และ resource.** ต้องมี `code_challenge_method=S256` เก็บ challenge และ `resource` ไว้กับ authorization code ตอนแลก token ตรวจ verifier และ `resource` ที่ส่งมา (ต้องเป็น `<origin>/mcp` เทียบรูป canonical ไม่สน slash ท้าย) code ใช้ได้ครั้งเดียวและถูกลบแม้ verifier ผิด access/refresh token เก็บ `resource` ของตัวเอง `/mcp` ปฏิเสธ token ที่ resource ไม่ตรง (401 พร้อม `WWW-Authenticate: Bearer resource_metadata="…", scope="activities:read"`) refresh หมุนทุกครั้ง token เก่าตอบ `invalid_grant` และ user ที่ไม่ใช่ `Approved` ใช้ token ไม่ได้ (suspend ลบ token ทิ้งอยู่แล้ว)

**Consent.** หลัง login Google ผู้ใช้เห็นหน้าอนุญาตภาษาไทยที่ระบุชื่อ client, host ของ redirect และ scope ที่ขอ (`activities:read`, `plan:write`, `garmin:sync` scope ที่ไม่รู้จักถูกตัดทิ้ง ถ้าว่างใช้ `activities:read`) การกด "อนุญาต" เป็น `POST /oauth/authorize` ที่ต้องมี session cookie (SameSite=Lax จึงไม่ถูกส่งจากฟอร์มข้ามเว็บ) และ request token ที่หน้า consent เท่านั้นที่เปิดเผย

**Tools.** `list_activities`, `get_activity`, `get_thresholds`, `get_plan` ใช้ scope `activities:read` เจ้าของข้อมูลมาจาก token เท่านั้น ไม่มี tool รับ user id `get_activity` ใช้ builder ของ coach export (`runs::export`) ตัวเดียวกับปุ่ม export จึงได้ JSON 2.1.0 เดียวกัน (ไม่มีพิกัดและ device id) โดยตัด `samples` ออกถ้าไม่ส่ง `includeSamples` ผลที่ใหญ่กว่า 150,000 ตัวอักษรตอบ `isError` ให้บีบช่วงลง คำอธิบาย tool สอนให้อ่าน laps/segments ก่อน samples แยก Recorded Metric จาก Derived Analysis ไม่ถือ Low Confidence หรือ Insufficient Data เป็นค่าที่แน่นอน และแยกข้อเท็จจริงจากการตีความ ข้อแลกเปลี่ยน: `get_activity` ยังต้องสร้างแถว snapshot ใน `runs_exports` ชั่วคราวเพราะ builder เขียนผ่าน snapshot writer เท่านั้น แถวถูกลบทันทีเมื่อไม่มีผู้อ่านค้าง ไม่เช่นนั้นหมดอายุเองใน 15 นาที

**ทำไมไม่ใช้ WebMCP หรือ CLI.** WebMCP ทำงานในหน้าเว็บที่ผู้ใช้เปิดอยู่ ใช้จาก Claude app บนมือถือไม่ได้ CLI/คำสั่งในเครื่องต้องมี agent บนเครื่องผู้ใช้ ซึ่งไม่ตรงกับการใช้ผ่าน claude.ai การเป็น remote MCP server ที่ล็อกอินด้วย Google เป็นทางเดียวที่ครอบคลุมเว็บ, desktop และมือถือด้วย auth ชุดเดียว

ยังไม่ได้ทดสอบกับ Claude จริง [INFERENCE]: spec ที่ Claude ใช้ (2025-03-26 ถึง 2025-11-25) ไม่ประกาศ request body ของ DCR และเวอร์ชัน `initialize` ที่ส่ง เราตอบเวอร์ชันที่รองรับเสมอ (echo ถ้ารู้จัก ไม่เช่นนั้น `2025-11-25`) และรับฟิลด์ DCR มาตรฐานแบบยืดหยุ่น

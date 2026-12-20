---
status: accepted
---

# Share Card แยก Share Style กับ Color Theme เพิ่ม Route Shape และวาดด้วย SVG

ADR นี้แทนส่วน Share Card ของ [ADR 0006](0006-runs-charts-share-card.md) ทั้งหมด ได้แก่ layouts ซ้ายล่าง กลางล่าง ขวาล่าง ธีม Light/Dark/Transparent ที่อ่านจาก tokens ของเว็บ และข้อห้ามไม่แนบ route ส่วนกราฟของ ADR 0006 ยังใช้ตามเดิม

Share Card ทำมาเพื่อโพสต์บน IG Story เป็นหลัก ขนาดเริ่มต้นจึงเป็น 1080×1920 และเลือก 1080×1350 หรือ 1080×1080 ได้ รูปแบบภาพแยกเป็นสองแกนอิสระ แกนแรกคือ Share Style (Glass, HUD, Paper, Minimal) ซึ่งกำหนดรูปทรงและการจัดวางตามสัดส่วนภาพ แกนที่สองคือ Color Theme สำเร็จรูปที่ตั้งชื่อตามธีม editor ที่คนรู้จัก (ชุดแรก 16 ชุด ปัจจุบัน 39 ชุด) Color Theme ไม่ผูกกับ tokens ของเว็บ การแยกสองแกนทำให้ได้ผลลัพธ์หลายสิบแบบ โดยไม่ต้องออกแบบทีละคู่หรือทีละขนาด

Route Shape แสดงเป็นค่าเริ่มต้น เป็นเส้นทางเต็มเส้นที่ไม่มีแผนที่ และไม่ตัดช่วงต้นหรือท้ายออก API ส่งเฉพาะรูปทรงที่ normalize และลดจุดแล้ว ไม่ส่ง latitude/longitude ให้ browser เจ้าของผลิตภัณฑ์ยอมรับความเสี่ยงว่าคนที่รู้จักพื้นที่อาจจำตำแหน่งจากรูปทรงได้ ผู้ใช้ปิด Route Shape ได้ทุกภาพ ส่วน Full JSON และ export ยังคงตัดพิกัดตาม privacy policy เดิม

Renderer เปลี่ยนจาก Canvas 2D ที่เขียนเองทั้งหมดเป็น SVG template ที่ฝังฟอนต์ Kanit แล้ว rasterize เป็น PNG ใน browser เพราะ blur, glow, gradient และพื้นผิวของ Style ต่างๆ เขียนใน Canvas 2D ได้ยาก และ SVG จัดวางตามสัดส่วนภาพได้ง่ายกว่า renderer ยังทำงานใน browser ทั้งหมดตาม ADR 0006 ไม่เพิ่ม renderer service ไม่ใช้ html-to-image และภาพพื้นหลังยังผ่านการตรวจขนาดและ magic bytes ตามเดิม

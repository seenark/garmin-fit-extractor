---
status: accepted
---

# Summary Card มี Share Style ของตัวเอง และแสดง Route Shape หลายรันคู่กับ Map Context

Summary Card สรุป Run Activity หลายรายการใน Summary Range ที่ผู้ใช้เลือก (1 ถึง 366 วัน ค่าเริ่มต้นคือสัปดาห์หรือเดือนที่เปิดอยู่ใน Calendar) เป็น PNG และ Share Video ที่สร้างใน browser ตาม [ADR 0006](0006-runs-charts-share-card.md) และ [ADR 0012](0012-share-video-client-webcodecs.md)

Share Style ของ Summary Card แยกจาก Share Style ทั้ง 40 แบบของ Share Card เพราะ style เดิมวาดจากข้อมูลรันเดียว (Split, series และ Route Shape เส้นเดียว) ส่วน Summary Card วาดจากยอดรวม กราฟรายวันหรือรายสัปดาห์ และสัดส่วนตาม Run Type ชุดแรกมี Paper, Glass และ Minimal ส่วนที่ใช้ร่วมกับ Share Card ได้แก่ Color Theme, ขนาดภาพ, ภาพพื้นหลัง, Brand Mark, ฟอนต์, การ rasterize และการเข้ารหัสวิดีโอ ทางเลือกที่ไม่เลือกคือดัดแปลง style เดิมทั้งหมด ซึ่งทำให้ทุก style ต้องรู้จักข้อมูลสองรูปแบบ

Year Wrap และ Shoe Card ใช้ Paper, Glass และ Minimal ชุดเดียวกับ Summary Card และใช้ส่วนร่วมชุดเดียวกัน แต่แต่ละการ์ดจัด layout ของตัวเอง ไม่รวมเป็น layout engine กลาง เพราะสไลด์ของ Year Wrap และการ์ดรองเท้ามีรูปร่างต่างจาก Summary Card มากจนตัวกลางจะเต็มไปด้วยตัวเลือก

Route Shape บน Summary Card แสดงคู่กับ Map Context เสมอ เพราะเส้นเล็กหลายเส้นที่ไม่มีแผนที่อ่านไม่ออก ผู้ใช้เลือกได้ระหว่างแยกทีละรัน (12 รันล่าสุด เป็นค่าเริ่มต้น) กับซ้อนทุกรันบนแผนที่เดียว รันนอกประเทศไทยไม่มี tile จึงไม่อยู่ในส่วน Route Shape แต่ยังนับในตัวเลขสรุป

เจ้าของผลิตภัณฑ์ยอมรับว่าการซ้อนหลายรันบนแผนที่จริงชี้ตำแหน่งบ้านได้ชัดกว่าการ์ดรันเดียวใน [ADR 0013](0013-share-card-map-context.md) และไม่จำกัดเรื่องนี้ในตัวผลิตภัณฑ์ Privacy Policy ต้องระบุว่าภาพที่ผู้ใช้สร้างเพื่อแชร์อาจมีเส้นทางบนแผนที่ และผู้ใช้เป็นผู้ตัดสินใจโพสต์เอง

ยังไม่ได้วัด: เวลาและหน่วยความจำในการวาด Map Context หลายแผ่นพร้อมกันสำหรับ PNG และวิดีโอ 240 เฟรม บน iPhone

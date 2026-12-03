---
status: accepted
---

# สร้าง Share Video ฝั่ง client ด้วย WebCodecs และ mediabunny

ต่อยอด [0006](0006-runs-charts-share-card.md) ที่สร้าง PNG บน browser Canvas โดยไม่มี renderer service ทุก Share Style มี Share Video เป็น MP4 ยาว 8 วินาทีที่ 30 fps (240 เฟรม) คือช่วงวาดการ์ด 6 วินาที ตามด้วยการ์ดสมบูรณ์ค้างอีก 2 วินาที 1080×1920, 1080×1350 หรือ 1080×1080 ตามขนาดที่เลือก

ฝั่ง client เรนเดอร์แต่ละเฟรมจาก `renderShareSvg` โดยส่ง `progress` ตั้งแต่ 0 ถึง 1 แล้วผ่าน `rasterizeShareSvg` เดิมที่รอ font ของ SVG และวาดภาพถ่ายก่อน จากนั้นเข้ารหัส H.264 ด้วย WebCodecs `VideoEncoder` และ mux เป็น MP4 ด้วย `mediabunny` (`Output`, `Mp4OutputFormat`, `BufferTarget`) timestamp ของเฟรมเป็นค่าที่คำนวณจากลำดับเฟรม key frame ทุก 2 วินาที bitrate 8 Mbps ช่วงค้างใช้เฟรมสุดท้ายซ้ำ ไฟล์ที่ได้ไม่ผ่าน server และภาพถ่ายของผู้ใช้ไม่ถูกอัปโหลด

พื้นหลังโปร่งใสใช้ไม่ได้ เพราะ H.264 ไม่มี alpha channel วิดีโอจึงใช้พื้นหลังของธีมแทน และหน้า Share แจ้งผู้ใช้ตรงปุ่มดาวน์โหลด ก่อนเรนเดอร์จะตรวจ codec ตามลำดับ `avc1.640028`, `avc1.4d0028`, `avc1.640033`, `avc1.42E01F` ด้วย `VideoEncoder.isConfigSupported` ที่ขนาดจริง เบราว์เซอร์ที่ไม่รองรับจะเห็นปุ่มปิดพร้อมข้อความว่าสร้างวิดีโอไม่ได้ ไม่มีทางสำรองเป็นไฟล์อื่น

ทางเลือกที่พิจารณาและไม่เลือกคือ worker ฝั่ง server (Bun + resvg + ffmpeg) เพราะ Share Style เป็น TypeScript ที่รันใน browser การย้ายไป server ต้องเขียน style ใหม่หรือมี runtime ที่สอง การเรนเดอร์ 240 เฟรมต่อวิดีโอเป็นภาระ CPU และคิวของ server และต้องอัปโหลดภาพถ่ายของผู้ใช้ซึ่งขัดกับข้อตกลงใน 0006

ผลที่วัดแล้ว: Playwright Chromium บน macOS รองรับ `avc1.640028` และ `avc1.4d0028` ที่ 1080×1920 ส่วน `avc1.42001f` ไม่รองรับ ผลที่ยังไม่ได้วัด: Safari, iOS และ Android รุ่นกลาง ทั้งการรองรับ codec เวลาเรนเดอร์ และหน่วยความจำที่ใช้ จนกว่าจะวัดจึงไม่ควรอ้างว่าใช้ได้บนอุปกรณ์เหล่านั้น

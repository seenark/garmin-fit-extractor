const GENERIC = "ระบบทำรายการนี้ไม่สำเร็จ ลองใหม่อีกครั้ง หากยังเป็นอยู่ให้แจ้งผู้ดูแลระบบ";
const RETRY_LATER = "ลองดึงหรืออัปโหลดใหม่อีกครั้งภายหลัง";

const copy: Record<string, string> = {
  ARCHIVE_LIMIT_EXCEEDED: "ZIP มีไฟล์ FIT มากหรือใหญ่เกินกว่าที่ระบบรองรับ แยกเป็น ZIP เล็กลงแล้วอัปโหลดใหม่",
  ARCHIVE_MEMBER_INVALID: "ไฟล์ใน ZIP อ่านไม่ได้หรือเสียหาย ลองสร้าง ZIP ใหม่จากต้นฉบับ",
  ARCHIVE_RATIO_EXCEEDED: "ZIP ถูกบีบอัดผิดปกติ ระบบจึงไม่เปิด ลองสร้าง ZIP ใหม่จากไฟล์ FIT ต้นฉบับ",
  ARCHIVE_SYMLINK: "ZIP มีทางลัด (symlink) ซึ่งระบบไม่รองรับ สร้าง ZIP ใหม่จากไฟล์ FIT โดยตรง",
  ANALYSIS_FAILED: `วิเคราะห์กิจกรรมนี้ไม่สำเร็จ ${RETRY_LATER}`,
  DECODER_BUSY: `ตัวอ่านไฟล์ FIT กำลังทำงานอื่นอยู่ ${RETRY_LATER}`,
  DECODER_UNAVAILABLE: `ตัวอ่านไฟล์ FIT ไม่พร้อมใช้งานชั่วคราว ${RETRY_LATER}`,
  DECODE_FAILED: "ถอดรหัสไฟล์ FIT ไม่สำเร็จ ลองส่งออกไฟล์จากนาฬิกาหรือ Garmin Connect ใหม่",
  DECODE_RESOURCE_LIMIT: "ไฟล์ FIT ซับซ้อนหรือใหญ่เกินกว่าที่ระบบประมวลผลได้",
  DECODE_SPOOL_FAILED: `ระบบเตรียมไฟล์ FIT ไม่สำเร็จ ${RETRY_LATER}`,
  DECODE_SPOOL_LIMIT: "ข้อมูลในไฟล์ FIT มีขนาดเกินกว่าที่ระบบประมวลผลได้",
  DECODE_TIMEOUT: `ถอดรหัสไฟล์ FIT นานเกินเวลาที่กำหนด ${RETRY_LATER}`,
  DOWNLOAD_EMPTY: `Garmin ส่งไฟล์ว่างกลับมา ${RETRY_LATER}`,
  DOWNLOAD_READ_FAILED: `ดาวน์โหลดไฟล์จาก Garmin ไม่จบหรืออ่านไฟล์ไม่ได้ ${RETRY_LATER}`,
  DOWNLOAD_TOO_LARGE: "ไฟล์จาก Garmin ใหญ่เกิน 20 เมกะไบต์ ระบบจึงไม่ดาวน์โหลด",
  FILE_TOO_LARGE: "ไฟล์มีขนาดเกิน 20 เมกะไบต์ ใช้ไฟล์ที่เล็กลงหรือแยกอัปโหลด",
  FIT_HEADER_INVALID: "ไฟล์นี้ไม่ใช่ FIT ที่ถูกต้อง เลือกไฟล์ .fit ที่ส่งออกจาก Garmin",
  IMPORT_ACTIVITY_DELETED: "กิจกรรมนี้ถูกลบระหว่างนำเข้า จึงไม่ได้เพิ่มเข้ามา ถ้ายังต้องการ ให้เพิ่มไฟล์ใหม่อีกครั้ง",
  IMPORT_BUSY: `ระบบกำลังนำเข้าไฟล์อื่นอยู่นานเกินไป ${RETRY_LATER}`,
  IMPORT_FAILED: `นำเข้ากิจกรรมนี้ไม่สำเร็จ ${RETRY_LATER}`,
  IMPORT_LEASE_LOST: `การนำเข้าถูกยกเลิกกลางคัน ${RETRY_LATER}`,
  IMPORT_TIMEOUT: `ตรวจไฟล์นานเกินเวลาที่กำหนด ${RETRY_LATER}`,
  INVALID_ANALYSIS_DOCUMENT: "ผลวิเคราะห์ของกิจกรรมนี้ไม่ถูกต้อง ลองเพิ่มไฟล์นี้ใหม่อีกครั้ง",
  INVALID_FILE_NAME: "ชื่อไฟล์ต้องลงท้ายด้วย .zip และยาวไม่เกิน 255 ไบต์ เปลี่ยนชื่อแล้วอัปโหลดใหม่",
  INVALID_FIT: "ไฟล์ FIT เสียหายหรืออ่านไม่ได้ ลองส่งออกไฟล์ใหม่จากต้นฉบับ",
  INVALID_ZIP: "ไฟล์นี้ไม่ใช่ ZIP ที่ถูกต้อง หรือไฟล์เสียหาย ลองสร้าง ZIP ใหม่",
  INVALID_RUN_DOCUMENT: "ข้อมูลของกิจกรรมนี้ไม่ผ่านการตรวจสอบ จึงไม่ถูกบันทึก ลองส่งออกไฟล์ใหม่จากนาฬิกาหรือ Garmin Connect",
  JOB_LEASE_LOST: `การประมวลผลถูกยกเลิกกลางคัน ${RETRY_LATER}`,
  NESTED_ARCHIVE: "ZIP ซ้อนอยู่ใน ZIP ซึ่งระบบไม่รองรับ แตกไฟล์แล้วบีบเป็น ZIP ชั้นเดียว",
  NO_FIT_FILES: "ไม่พบไฟล์ FIT ใน ZIP นี้ ตรวจว่าใส่ไฟล์ .fit ไว้ใน ZIP แล้ว",
  RUNS_STORAGE_FAILED: `ระบบบันทึกข้อมูลกิจกรรมไม่สำเร็จ ${RETRY_LATER}`,
  SOURCE_INTEGRITY_FAILED: "ไฟล์ต้นฉบับของกิจกรรมนี้ไม่ตรงกับที่บันทึกไว้ ลองเพิ่มไฟล์นี้ใหม่อีกครั้ง",
  STAGING_FAILED: `เตรียมไฟล์ไม่สำเร็จ ${RETRY_LATER}`,
  TOO_MANY_FILES: "ไฟล์ในครั้งเดียวมากเกินไป อัปโหลดได้ไม่เกิน 10 ไฟล์ต่อครั้ง แบ่งเป็นหลายรอบ",
  UNSAFE_ARCHIVE_PATH: "ชื่อไฟล์ใน ZIP มีเส้นทางที่ไม่ปลอดภัย สร้าง ZIP ใหม่โดยไม่ใช้โฟลเดอร์ซ้อนหรือ ..",
  UNSUPPORTED: "ระบบอ่านไฟล์นี้แล้วแต่ยังไม่รองรับ จะลองใหม่เมื่อดึงย้อนหลังครอบคลุมวันที่นี้",
  UNSUPPORTED_FILE: "ระบบรองรับเฉพาะไฟล์ FIT ใน ZIP ไฟล์ประเภทนี้จึงถูกข้าม",
  UNSUPPORTED_MANUFACTURER: "ไฟล์นี้มาจากอุปกรณ์ยี่ห้อที่ระบบยังไม่รองรับ รองรับเฉพาะไฟล์จาก Garmin",
  UNSUPPORTED_SESSION_LAYOUT: "โครงสร้างกิจกรรมในไฟล์นี้ (เช่น มัลติสปอร์ตหรือหลายเซสชัน) ระบบยังไม่รองรับ",
  UNSUPPORTED_SPORT: "ระบบรองรับเฉพาะกิจกรรมวิ่ง กิจกรรมประเภทอื่นจึงถูกข้าม",
};

/** Thai "what happened + what to do" for an import item or Garmin sync reason; unknown codes never leak. */
export function reasonMessage(reason: string): string {
  const http = /^DOWNLOAD_HTTP_(\d{3})$/.exec(reason);
  if (http) return `Garmin ปฏิเสธการดาวน์โหลดไฟล์ (HTTP ${http[1]}) ${RETRY_LATER}`;
  const type = /^NOT_RUNNING_TYPE:(.+)$/.exec(reason);
  if (type) return `ไม่ใช่กิจกรรมวิ่ง (ประเภทใน Garmin: ${type[1]}) ระบบจึงไม่ดาวน์โหลด`;
  return copy[reason] ?? GENERIC;
}

import { describe, expect, test } from "bun:test";

import { formatApiError } from "./copy";

describe("formatApiError", () => {
  test("uses Thai copy for known API errors without changing their codes", () => {
    expect(
      formatApiError({ code: "INVALID_ZIP", message: "File is not a valid ZIP archive." }),
    ).toBe("ไฟล์นี้ไม่ใช่ ZIP ที่ถูกต้อง หรือไฟล์เสียหาย");
  });

  test("every LT, export and Garmin-not-connected error is Thai and names its next step", () => {
    for (const code of ["LT_TEST_UNUSABLE", "LT_TEST_NEEDS_CONFIRMATION", "LT_NO_AVERAGE", "RUN_NOT_READY", "LTHR_UNAVAILABLE", "CUSTOM_ZONES_UNAVAILABLE"]) {
      const message = formatApiError({ code, message: "English" });
      expect(message).toMatch(/[ก-๙]/);
      expect(message).not.toContain(code);
      expect(message).not.toBe(formatApiError({ code: "UNKNOWN", message: "" }));
    }
    expect(formatApiError({ code: "GARMIN_NOT_CONNECTED", message: "" })).toContain("กด + แล้วเลือก ตั้งค่า Garmin");
    expect(formatApiError({ code: "GARMIN_NOT_CONNECTED", message: "" })).not.toContain("หน้าตั้งค่า");
  });

  test("falls back to a Thai message for unknown errors", () => {
    expect(formatApiError({ code: "UNKNOWN", message: "unexpected English" })).toBe(
      "ระบบทำรายการนี้ไม่สำเร็จ ลองใหม่อีกครั้ง",
    );
  });
});

import { describe, expect, test } from "bun:test";
import { needsWarning, warningText } from "./garmin-api";

const conn = (status: "none" | "connected" | "expiring" | "expired" | "needs_reentry", daysLeft: number | null) => ({ status, keyExpiresOn: null, daysLeft });

describe("garmin key warning", () => {
  test("warns only when expiring or expired", () => {
    expect(needsWarning(null)).toBe(false);
    expect(needsWarning(conn("none", null))).toBe(false);
    expect(needsWarning(conn("connected", 30))).toBe(false);
    expect(needsWarning(conn("expiring", 13))).toBe(true);
    expect(needsWarning(conn("expired", -1))).toBe(true);
    expect(needsWarning(conn("needs_reentry", 30))).toBe(true);
  });
  test("words the remaining days", () => {
    expect(warningText(conn("expiring", 5))).toContain("5 วัน");
    expect(warningText(conn("expiring", 0))).toContain("วันนี้");
    expect(warningText(conn("expired", -2))).toContain("หมดอายุแล้ว");
  });
});

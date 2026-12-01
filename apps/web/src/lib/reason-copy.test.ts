import { describe, expect, test } from "bun:test";

import reasonCodes from "./reason-codes.json";
import { reasonMessage } from "./reason-copy";

const GENERIC = reasonMessage("NOT_A_REAL_CODE");

describe("reasonMessage", () => {
  test("every listed code has its own Thai copy", () => {
    for (const code of reasonCodes.codes) {
      const message = reasonMessage(code);
      expect(message).not.toBe(GENERIC);
      expect(message).toMatch(/[ก-๙]/);
      expect(message).not.toContain(code);
    }
  });

  test("codes the import, process and sync paths emit are listed", () => {
    for (const code of ["IMPORT_ACTIVITY_DELETED", "DECODER_BUSY", "RUNS_STORAGE_FAILED", "INVALID_RUN_DOCUMENT", "ANALYSIS_FAILED", "INVALID_ANALYSIS_DOCUMENT", "SOURCE_INTEGRITY_FAILED"]) {
      expect(reasonCodes.codes).toContain(code);
    }
  });

  test("handles prefix codes without showing the code", () => {
    expect(reasonMessage("DOWNLOAD_HTTP_403")).toContain("HTTP 403");
    expect(reasonMessage("NOT_RUNNING_TYPE:cycling")).toContain("cycling");
    expect(reasonMessage("NOT_RUNNING_TYPE:cycling")).not.toContain("NOT_RUNNING_TYPE");
  });

  test("unknown codes get generic Thai copy, never the raw code", () => {
    expect(GENERIC).toMatch(/[ก-๙]/);
    expect(reasonMessage("SOMETHING_NEW")).toBe(GENERIC);
  });
});

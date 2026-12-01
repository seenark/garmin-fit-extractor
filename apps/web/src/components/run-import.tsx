import { useRouter } from "@tanstack/react-router";
import { createContext, useContext, useState } from "react";

import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { importRuns } from "../lib/runs-api";
import type { RunImportResult } from "../lib/runs-types";
import { validateFiles } from "../lib/upload-validation";
import { BatchResults } from "./batch-results";

/** Validate, import, refresh the list. The Runs drop zone owns it so the summary outlives the add-files sheet. */
export function useRunImport() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RunImportResult | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  async function start(files: File[]) {
    setResult(null);
    const invalid = validateFiles(files);
    setErrors(invalid);
    if (invalid.length > 0) return;
    setBusy(true);
    try {
      setResult(await importRuns(files));
      await router.invalidate();
    } catch (cause) {
      setErrors([cause instanceof ApiError ? formatApiError(cause) : "อัปโหลดไม่สำเร็จ ลองใหม่อีกครั้ง"]);
    } finally {
      setBusy(false);
    }
  }
  function clear() { setResult(null); setErrors([]); }
  return { busy, result, errors, start, clear };
}

export const RunImportContext = createContext<ReturnType<typeof useRunImport> | null>(null);

export function useRunImportContext() {
  const value = useContext(RunImportContext);
  if (!value) throw new Error("useRunImportContext needs a RunsDropZone");
  return value;
}

export function RunImportSummary({ result, errors }: { result: RunImportResult | null; errors: string[] }) {
  return <>
    {errors.length > 0 ? <div className="error" role="alert">{errors.map(error => <div key={error}>{error}</div>)}</div> : null}
    {result ? <BatchResults result={result} /> : null}
  </>;
}

import { useRef, useState, type DragEvent, type ReactNode } from "react";

import { useOffline } from "../lib/offline";
import { RunImportContext, RunImportSummary, useRunImport } from "./run-import";
import "../add-files.css";

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

export function RunsDropZone({ children }: { children: ReactNode }) {
  const { offline } = useOffline();
  const runImport = useRunImport();
  const { busy, result, errors, start } = runImport;
  const [dragging, setDragging] = useState(false);
  // dragenter/leave fire for every child, so count nesting instead of trusting one event.
  const depth = useRef(0);

  function reset() { depth.current = 0; setDragging(false); }
  return <RunImportContext.Provider value={runImport}><div
    className="runs-drop-zone"
    onDragEnter={event => { if (offline || !hasFiles(event)) return; event.preventDefault(); depth.current += 1; setDragging(true); }}
    onDragOver={event => { if (!offline && hasFiles(event)) event.preventDefault(); }}
    onDragLeave={event => { if (!hasFiles(event)) return; depth.current -= 1; if (depth.current <= 0) reset(); }}
    onDrop={event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      reset();
      if (!offline && !busy) void start(Array.from(event.dataTransfer.files));
    }}
  >
    {dragging ? <div className="drop-overlay" data-testid="runs-drop-overlay" aria-hidden="true">วางไฟล์ FIT หรือ ZIP เพื่อเพิ่มเข้า Runs</div> : null}
    {busy ? <p className="section-note" role="status">กำลังนำเข้าไฟล์…</p> : null}
    <RunImportSummary result={result} errors={errors} />
    {children}
  </div></RunImportContext.Provider>;
}

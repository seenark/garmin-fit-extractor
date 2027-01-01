import { useEffect, useRef, useState } from "react";
import { CLOTHES_SWATCHES, HEADS, SKIN_SWATCHES, STYLES, type RunnerLook, type Swatch } from "../../lib/race-replay/look";
import type { Avatar } from "../../lib/race-replay/runner";
import { Sheet } from "../sheet";
import "../../runner-look.css";

const STYLE_NAMES: Record<RunnerLook["style"], string> = { man: "ผู้ชาย", woman: "ผู้หญิง", cartoon: "การ์ตูน" };
const HEAD_NAMES: Record<RunnerLook["head"], string> = { short: "ผมสั้น", tied: "หางม้า", cap: "หมวก" };
const PARTS = [["skin", "ผิว", SKIN_SWATCHES], ["shirt", "เสื้อ", CLOTHES_SWATCHES], ["shorts", "กางเกง", CLOTHES_SWATCHES], ["shoes", "รองเท้า", CLOTHES_SWATCHES]] as const;

interface RunnerLookSheetProps {
  look: RunnerLook;
  onChange: (look: RunnerLook) => void;
  onClose: () => void;
}

/** The wardrobe: a turning preview of the runner, and everything that can be changed about them. */
export function RunnerLookSheet({ look, onChange, onClose }: RunnerLookSheetProps) {
  return <Sheet title="ชุดนักวิ่ง" onClose={onClose} closeLabel="เสร็จ" testId="runner-look-sheet" header={<Mirror look={look} />}>
    <Choice label="แบบตัวละคร" choices={STYLES} names={STYLE_NAMES} value={look.style} onPick={style => onChange({ ...look, style })} />
    {look.style === "cartoon" ? <Choice label="ผมและหมวก" choices={HEADS} names={HEAD_NAMES} value={look.head} onPick={head => onChange({ ...look, head })} /> : null}
    {PARTS.map(([part, title, swatches]) => <Swatches key={part} title={title} swatches={swatches} value={look[part]} onPick={hex => onChange({ ...look, [part]: hex })} />)}
  </Sheet>;
}

/** The preview has its own small renderer; three.js is fetched when the sheet opens and everything is freed when it closes. */
function Mirror({ look }: { look: RunnerLook }) {
  const box = useRef<HTMLDivElement>(null);
  const [avatar, setAvatar] = useState<Avatar | null>(null);
  const [status, setStatus] = useState<"loading" | "shown" | "failed">("loading");

  useEffect(() => {
    // A fresh canvas each time: a disposed renderer's canvas cannot take a new WebGL context.
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "ตัวอย่างนักวิ่งในชุดที่เลือก ลากเพื่อหมุนดู");
    box.current!.append(canvas);
    let closed = false, stop: (() => void) | undefined;
    import("../../lib/race-replay/runner")
      .then(({ previewRunner }) => previewRunner(canvas, window.matchMedia("(prefers-reduced-motion: reduce)").matches))
      .then(preview => {
        if (closed) { preview.stop(); return; }
        stop = preview.stop;
        setAvatar(preview.avatar);
      })
      .catch(() => { if (!closed) setStatus("failed"); });
    return () => { closed = true; stop?.(); canvas.remove(); };
  }, []);

  useEffect(() => {
    if (!avatar) return;
    let stale = false;
    avatar.wear(look).then(() => { if (!stale) setStatus("shown"); }, () => { if (!stale) setStatus("failed"); });
    return () => { stale = true; };
  }, [avatar, look]);

  return <div ref={box} className="runner-mirror">
    {status === "shown" ? null : <p className={status === "failed" ? "error" : "muted"} role={status === "failed" ? "alert" : "status"}>{status === "failed" ? "โหลดตัวอย่างไม่สำเร็จ ลองเปิดใหม่อีกครั้ง" : "กำลังโหลดตัวอย่าง…"}</p>}
  </div>;
}

function Choice<T extends string>({ label, choices, names, value, onPick }: { label: string; choices: readonly T[]; names: Record<T, string>; value: T; onPick: (choice: T) => void }) {
  return <div className="segmented" role="radiogroup" aria-label={label}>
    {choices.map(choice => <button key={choice} type="button" role="radio" aria-checked={value === choice} onClick={() => onPick(choice)}>{names[choice]}</button>)}
  </div>;
}

function Swatches({ title, swatches, value, onPick }: { title: string; swatches: readonly Swatch[]; value: string; onPick: (hex: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  // Open with the chosen colour in view. Only the row scrolls, never the sheet.
  useEffect(() => {
    const el = row.current!, chosen = el.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (chosen) el.scrollLeft = chosen.offsetLeft - (el.clientWidth - chosen.offsetWidth) / 2;
  }, []);
  return <div className="runner-swatches" role="group" aria-label={title}>
    <h3>{title} <span className="muted">{swatches.find(swatch => swatch.hex === value)?.name}</span></h3>
    <div ref={row} className="runner-swatch-row">
      {swatches.map(({ hex, name }) => <button key={hex} type="button" className="runner-swatch" style={{ backgroundColor: hex }} aria-label={name} title={name} aria-pressed={value === hex} onClick={() => onPick(hex)} />)}
    </div>
  </div>;
}

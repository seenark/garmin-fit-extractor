import { ABROAD } from "../../lib/races/list-store";
import { PROVINCES, provinceName } from "../../lib/races/provinces";
import { Sheet } from "../sheet";

export const areaLabel = (area: string) => (area === ABROAD ? "ต่างประเทศ" : provinceName(area));

interface ProvinceSheetProps { frequent: readonly string[]; chosen: readonly string[]; onToggle: (area: string) => void; onClose: () => void }

export function ProvinceSheet({ frequent, chosen, onToggle, onClose }: ProvinceSheetProps) {
  const others = PROVINCES.map(([iso]) => iso).filter((iso) => !frequent.includes(iso)).sort((a, b) => provinceName(a).localeCompare(provinceName(b), "th"));
  const choices = (areas: readonly string[], label: string) => <ul className="races-areas" aria-label={label}>
    {areas.map((area) => <li key={area}><label>
      <input type="checkbox" checked={chosen.includes(area)} onChange={() => onToggle(area)} />
      {areaLabel(area)}
    </label></li>)}
  </ul>;
  return <Sheet title="จังหวัด" onClose={onClose} closeLabel="เสร็จ" testId="province-sheet">
    {frequent.length ? <>
      <h3 className="race-label">ที่คุณวิ่งบ่อย</h3>
      {choices(frequent, "ที่คุณวิ่งบ่อย")}
      <h3 className="race-label races-areas-rest">อื่น ๆ</h3>
    </> : null}
    {choices([ABROAD, ...others], "จังหวัดและต่างประเทศ")}
  </Sheet>;
}

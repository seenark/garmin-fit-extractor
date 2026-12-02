import { Sheet } from "../sheet";
import type { ShareOptions } from "../../lib/share-card/options";

interface Props {
  options: ShareOptions;
  disabled: boolean;
  onChange: (patch: Partial<ShareOptions>) => void;
  onClose: () => void;
}

/** The "ปรับแต่ง" drawer: everything that is not a strip or chip. Later sections each get their own file here. */
export function CustomizeDrawer({ options, disabled, onChange, onClose }: Props) {
  return <Sheet title="ปรับแต่ง" onClose={onClose} testId="share-customize">
    <label className="share-toggle">
      <input type="checkbox" checked={options.showBrandMark} disabled={disabled} onChange={(event) => onChange({ showBrandMark: event.currentTarget.checked })} />
      แสดงโลโก้ Runner’s Garage
    </label>
  </Sheet>;
}

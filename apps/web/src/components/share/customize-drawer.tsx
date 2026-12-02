import { Sheet } from "../sheet";
import { TitleField } from "./title-field";
import { MetricSlots } from "./metric-slots";
import { PhotoCrop } from "./photo-crop";
import { RouteToggle } from "./route-toggle";
import { SplitsToggle } from "./splits-toggle";
import type { MetricSource } from "../../lib/share-card/metrics";
import type { ShareOptions } from "../../lib/share-card/options";

interface Props {
  source: MetricSource;
  options: ShareOptions;
  disabled: boolean;
  hasPhoto: boolean;
  hasRoute: boolean;
  defaultTitle: string;
  onChange: (patch: Partial<ShareOptions>) => void;
  onClose: () => void;
}

/** The "ปรับแต่ง" drawer: everything that is not a strip or chip. Later sections each get their own file here. */
export function CustomizeDrawer({ options, source, disabled, hasPhoto, hasRoute, defaultTitle, onChange, onClose }: Props) {
  return <Sheet title="ปรับแต่ง" onClose={onClose} testId="share-customize">
    <TitleField value={options.title} defaultTitle={defaultTitle} disabled={disabled} onChange={(title) => onChange({ title })} />
    <MetricSlots source={source} hero={options.hero} secondary={options.secondary} disabled={disabled} onChange={onChange} />
    <RouteToggle checked={options.showRoute} available={hasRoute} disabled={disabled} onChange={(showRoute) => onChange({ showRoute })} />
    <SplitsToggle checked={options.showSplits} disabled={disabled} onChange={(showSplits) => onChange({ showSplits })} />
    {hasPhoto && options.background === "photo" ? <PhotoCrop options={options} onChange={onChange} /> : null}
    <label className="share-toggle">
      <input type="checkbox" checked={options.showBrandMark} disabled={disabled} onChange={(event) => onChange({ showBrandMark: event.currentTarget.checked })} />
      แสดงโลโก้ Runner’s Garage
    </label>
  </Sheet>;
}

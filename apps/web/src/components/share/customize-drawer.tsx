import { Sheet } from "../sheet";
import { TitleField } from "./title-field";
import { MetricSlots } from "./metric-slots";
import { PhotoCrop } from "./photo-crop";
import { MapToggle } from "./map-toggle";
import { RouteToggle } from "./route-toggle";
import { SplitsToggle } from "./splits-toggle";
import type { MetricSource } from "../../lib/share-card/metrics";
import { SHARE_STYLE_MAP_CONTEXT } from "../../lib/share-card/styles";
import type { ShareOptions } from "../../lib/share-card/options";
import type { MapProblem } from "./use-map-context";

interface Props {
  source: MetricSource;
  options: ShareOptions;
  disabled: boolean;
  hasPhoto: boolean;
  hasRoute: boolean;
  map: { loading: boolean; problem: MapProblem | null };
  defaultTitle: string;
  onChange: (patch: Partial<ShareOptions>) => void;
  onClose: () => void;
}

/** The "ปรับแต่ง" drawer: everything that is not a strip or chip. A bottom sheet on phones so the live preview stays visible above it. */
export function CustomizeDrawer({ options, source, disabled, hasPhoto, hasRoute, map, defaultTitle, onChange, onClose }: Props) {
  const mapBlocked = !SHARE_STYLE_MAP_CONTEXT[options.style] ? "สไตล์นี้ยังไม่รองรับแผนที่"
    : !hasRoute ? "กิจกรรมนี้ไม่มี GPS จึงไม่มีแผนที่"
    : !options.showRoute ? "เปิดแสดงรูปทรงเส้นทางก่อน จึงจะมีแผนที่" : null;
  return <Sheet title="ปรับแต่ง" onClose={onClose} testId="share-customize" variant="share" closeLabel="เสร็จ">
    <div className="share-sheet-body">
      <TitleField value={options.title} defaultTitle={defaultTitle} disabled={disabled} onChange={(title) => onChange({ title })} />
      <MetricSlots source={source} hero={options.hero} secondary={options.secondary} disabled={disabled} onChange={onChange} />
      <section className="share-section" aria-labelledby="share-overlay-heading">
        <h3 id="share-overlay-heading">แสดงบนภาพ</h3>
        <RouteToggle checked={options.showRoute} available={hasRoute} disabled={disabled} onChange={(showRoute) => onChange({ showRoute })} />
        <MapToggle options={options} blocked={mapBlocked} loading={map.loading} problem={map.problem} disabled={disabled} onChange={onChange} />
        <SplitsToggle checked={options.showSplits} disabled={disabled} onChange={(showSplits) => onChange({ showSplits })} />
        <label className="share-toggle">
          <span>แสดงโลโก้ Runner’s Garage</span>
          <input type="checkbox" checked={options.showBrandMark} disabled={disabled} onChange={(event) => onChange({ showBrandMark: event.currentTarget.checked })} />
        </label>
      </section>
      {hasPhoto && options.background === "photo" ? <PhotoCrop options={options} onChange={onChange} /> : null}
    </div>
  </Sheet>;
}

import type { MapDetail } from "../../lib/real-map/detail";
import type { ShareOptions } from "../../lib/share-card/options";

const OPENINGS: { id: ShareOptions["flyoverOpening"]; name: string }[] = [
  { id: "country", name: "ทั้งประเทศ" }, { id: "province", name: "จังหวัด" },
];
// The words of Year Races' settings.
const DETAILS: { id: MapDetail; name: string }[] = [
  { id: "full", name: "เต็ม" }, { id: "streets", name: "ถนนกับอาคาร" }, { id: "route", name: "เฉพาะเส้นทาง" },
];

function Choice<T extends string>({ label, choices, value, onChange }: { label: string; choices: { id: T; name: string }[]; value: T; onChange: (value: T) => void }) {
  return <section className="share-section"><h3>{label}</h3>
    <div className="share-strip" role="radiogroup" aria-label={label}>
      {choices.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={id === value} className="share-chip" onClick={() => onChange(id)}>{name}</button>)}
    </div>
  </section>;
}

/** What the map tab holds in Flyover, in place of the Map Context controls. */
export function FlyoverSettings({ options, onChange }: { options: ShareOptions; onChange: (patch: Partial<ShareOptions>) => void }) {
  return <>
    <Choice label="ช่วงเปิด" choices={OPENINGS} value={options.flyoverOpening} onChange={(flyoverOpening) => onChange({ flyoverOpening })} />
    <Choice label="รายละเอียดแผนที่" choices={DETAILS} value={options.flyoverDetail} onChange={(flyoverDetail) => onChange({ flyoverDetail })} />
  </>;
}

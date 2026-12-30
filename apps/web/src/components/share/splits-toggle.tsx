interface Props {
  checked: boolean;
  /** Why the style has no Splits; the runner's choice is kept. */
  locked?: string;
  onChange: (showSplits: boolean) => void;
}

export function SplitsToggle({ checked, locked, onChange }: Props) {
  return <div className="share-toggle-group">
    <label className="share-toggle">
      <span>แสดงเวลาสะสมรายกิโลเมตร</span>
      <input type="checkbox" checked={checked && !locked} disabled={locked !== undefined} aria-describedby={locked ? "share-splits-hint" : undefined} onChange={(event) => onChange(event.currentTarget.checked)} />
    </label>
    {locked ? <p id="share-splits-hint" className="share-hint">{locked}</p> : null}
  </div>;
}

interface Props {
  checked: boolean;
  onChange: (showSplits: boolean) => void;
}

export function SplitsToggle({ checked, onChange }: Props) {
  return <label className="share-toggle">
    <span>แสดงเวลาสะสมรายกิโลเมตร</span>
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
  </label>;
}

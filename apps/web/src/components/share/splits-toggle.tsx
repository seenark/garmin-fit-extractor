interface Props {
  checked: boolean;
  disabled: boolean;
  onChange: (showSplits: boolean) => void;
}

export function SplitsToggle({ checked, disabled, onChange }: Props) {
  return <label className="share-toggle">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />
    แสดงเวลาสะสมรายกิโลเมตร
  </label>;
}

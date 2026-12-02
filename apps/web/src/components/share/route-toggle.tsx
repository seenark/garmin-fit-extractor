interface Props {
  checked: boolean;
  /** False when the pinned run has no GPS route (treadmill, indoor). */
  available: boolean;
  disabled: boolean;
  onChange: (showRoute: boolean) => void;
}

export function RouteToggle({ checked, available, disabled, onChange }: Props) {
  return <div className="share-toggle-group">
    <label className="share-toggle">
      <input type="checkbox" checked={available && checked} disabled={disabled || !available} onChange={(event) => onChange(event.currentTarget.checked)} />
      แสดงรูปทรงเส้นทาง
    </label>
    {available ? null : <p className="share-hint">กิจกรรมนี้ไม่มี GPS จึงไม่มีเส้นทาง</p>}
  </div>;
}

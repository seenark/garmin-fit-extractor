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
      <span>แสดงรูปทรงเส้นทาง</span>
      <input type="checkbox" checked={available && checked} disabled={disabled || !available} aria-describedby={available ? undefined : "share-route-hint"} onChange={(event) => onChange(event.currentTarget.checked)} />
    </label>
    {available ? null : <p id="share-route-hint" className="share-hint">กิจกรรมนี้ไม่มี GPS จึงไม่มีเส้นทาง</p>}
  </div>;
}

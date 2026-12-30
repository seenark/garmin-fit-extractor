interface Props {
  checked: boolean;
  /** False when the pinned run has no GPS route (treadmill, indoor). */
  available: boolean;
  /** Why the style always shows the route; the runner's choice is kept. */
  locked?: string;
  onChange: (showRoute: boolean) => void;
}

export function RouteToggle({ checked, available, locked, onChange }: Props) {
  const hint = available ? locked : "กิจกรรมนี้ไม่มี GPS จึงไม่มีเส้นทาง";
  return <div className="share-toggle-group">
    <label className="share-toggle">
      <span>แสดงรูปทรงเส้นทาง</span>
      <input type="checkbox" checked={available && (checked || locked !== undefined)} disabled={hint !== undefined} aria-describedby={hint ? "share-route-hint" : undefined} onChange={(event) => onChange(event.currentTarget.checked)} />
    </label>
    {hint ? <p id="share-route-hint" className="share-hint">{hint}</p> : null}
  </div>;
}

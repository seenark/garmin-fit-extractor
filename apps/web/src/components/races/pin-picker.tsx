// Tap the map to place a Race Event's start pin, drag the pin to adjust it.
import { useEffect, useRef, useState } from "react";
import type { Pin } from "../../lib/races/format";
import type { PinMap } from "../../lib/real-map/pin-map";
import { loadProvinces } from "../../lib/year-wrap/provinces-map";

export function PinPicker({ pin, province, onPin }: { pin: Pin | null; /** ISO code, or empty before one is chosen. */ province: string; onPin: (pin: Pin) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<PinMap | null>(null);
  const [failed, setFailed] = useState(false);
  const onPinRef = useRef(onPin);
  onPinRef.current = onPin;

  useEffect(() => {
    let active = true;
    let made: PinMap | undefined;
    import("../../lib/real-map/pin-map")
      .then(({ createPinMap }) => createPinMap(box.current!, (next) => onPinRef.current(next)))
      .then((created) => {
        if (!active) { created.remove(); return; }
        made = created;
        setMap(created);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; made?.remove(); };
  }, []);

  useEffect(() => {
    if (!map) return;
    let active = true;
    // Without the boundaries the map still works; it just does not start at the province.
    void loadProvinces().catch(() => null).then((all) => {
      if (active) map.show(pin, all?.provinces.find(({ iso }) => iso === province) ?? null);
    });
    return () => { active = false; };
  }, [map, pin?.lat, pin?.lon, province]);

  if (failed) return <p className="race-note" role="status">เปิดแผนที่ไม่ได้ พิมพ์พิกัดหรือวางลิงก์ Google Maps แทน</p>;
  return <div className="race-map">
    <div ref={box} className="race-map-canvas" data-testid="pin-map" data-ready={map ? true : undefined} />
    <p className="race-note">แตะแผนที่เพื่อปักหมุด ลากหมุดเพื่อปรับ · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a></p>
  </div>;
}

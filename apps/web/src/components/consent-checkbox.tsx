export function ConsentCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="consent-check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        ฉันได้อ่านและยอมรับ{" "}
        <a href="/privacy" target="_blank" rel="noopener">นโยบายความเป็นส่วนตัว</a>{" "}
        รวมถึงการประมวลผลข้อมูลสุขภาพและตำแหน่งที่ฉันอัปโหลด
      </span>
    </label>
  );
}

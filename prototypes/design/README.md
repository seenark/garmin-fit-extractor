# Runner's Garage design prototype (throwaway)

Run: `python3 -m http.server 4173 -d prototypes/design` then open http://localhost:4173/

- Picker (bottom): Kirigami / Diorama / Washi. Keys `1-3`, `←/→`, `R` replay.
- Top bar: screen (รายการ / รายละเอียด / ปฏิทิน / ไอคอน) and theme (Latte white / Mocha). Keys `S` next screen, `T` toggle theme.
- URL params: `?v=1-3&s=list|detail|cal|icons&t=latte|mocha&f=runner|fuji|hanko`.
- Static HTML/CSS/JS, no build, no network needed (fonts fall back). Sample data only; delete this directory once a variant is promoted.

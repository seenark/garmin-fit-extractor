import { COLOR_THEMES, type ColorThemeId } from "../../lib/share-card/themes";
import { useCenterChecked } from "./use-center-checked";

/** Round swatches: the theme's accent, ringed by its surface and background colours. */
export function ThemeChips({ value, onChange }: { value: ColorThemeId; onChange: (theme: ColorThemeId) => void }) {
  const strip = useCenterChecked<HTMLDivElement>([value]);
  return <div ref={strip} className="share-strip share-themes" role="radiogroup" aria-label="ธีมสี">
    {Object.values(COLOR_THEMES).map((theme) => <button key={theme.id} type="button" role="radio" aria-checked={theme.id === value} aria-label={theme.name} className="share-theme" onClick={() => onChange(theme.id)}>
      <span className="share-orb" style={{ background: `radial-gradient(circle at 50% 50%, ${theme.accent} 0 34%, ${theme.surface} 35% 62%, ${theme.background} 63%)` }} aria-hidden="true" />
      <span aria-hidden="true">{theme.name}</span>
    </button>)}
  </div>;
}

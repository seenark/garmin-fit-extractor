import { COLOR_THEMES, type ColorThemeId } from "../../lib/share-card/themes";

export function ThemeChips({ value, onChange }: { value: ColorThemeId; onChange: (theme: ColorThemeId) => void }) {
  return <div className="share-strip" role="radiogroup" aria-label="ธีมสี">
    {Object.values(COLOR_THEMES).map((theme) => <button key={theme.id} type="button" role="radio" aria-checked={theme.id === value} className="share-chip" onClick={() => onChange(theme.id)}>
      <span className="share-swatch" style={{ background: `linear-gradient(135deg, ${theme.accent} 33%, ${theme.surface} 33% 66%, ${theme.background} 66%)` }} aria-hidden="true" />{theme.name}
    </button>)}
  </div>;
}

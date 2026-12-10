import type { ColorTheme } from "../share-card/themes";
import type { SummaryOptions } from "./options";

type Style = SummaryOptions["style"];

/** What differs between the three Summary Card styles; layout is shared. */
export interface SummaryStyleKit {
  /** Font size of the big distance number at scale 1. */
  bigSize: number;
  barRadius(barWidth: number): number;
  /** Plate drawn under each Route Shape cell; null draws none. */
  cell: ((theme: ColorTheme, x: number, y: number, w: number, h: number) => string) | null;
  /** Everything behind the content. `bare` (photo or transparent background) draws no background fill, grain or blobs. */
  backdrop(theme: ColorTheme, width: number, height: number, bare: boolean): string;
}

const f = (value: number) => Math.round(value * 10) / 10;

const paper: SummaryStyleKit = {
  bigSize: 220,
  barRadius: (w) => Math.min(w / 2, 10),
  cell: (theme, x, y, w, h) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="18" fill="${theme.surface}" fill-opacity=".7" stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"/>`,
  backdrop: (theme, w, h, bare) =>
    (bare ? "" : `<rect width="${w}" height="${h}" fill="${theme.background}"/>`
      + '<filter id="summary-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .07 0"/></filter>'
      + `<rect width="${w}" height="${h}" filter="url(#summary-grain)"/>`)
    + `<rect x="40" y="40" width="${w - 80}" height="${h - 80}" rx="24" fill="none" stroke="${theme.ink}" stroke-opacity=".28" stroke-width="3" stroke-dasharray="2 10" stroke-linecap="round"/>`,
};

const glass: SummaryStyleKit = {
  bigSize: 220,
  barRadius: (w) => w / 2,
  cell: (theme, x, y, w, h) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="28" fill="${theme.surface}" fill-opacity=".35" stroke="${theme.ink}" stroke-opacity=".14" stroke-width="2"/>`,
  backdrop: (theme, w, h, bare) =>
    (bare ? "" : `<rect width="${w}" height="${h}" fill="${theme.background}"/>`
      + `<defs><linearGradient id="summary-blob" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.accent}"/><stop offset="1" stop-color="${theme.accent2}"/></linearGradient>`
      + `<filter id="summary-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="80"/></filter></defs>`
      + `<circle cx="${f(w * .2)}" cy="${f(h * .25)}" r="${f(w * .45)}" fill="url(#summary-blob)" opacity=".55" filter="url(#summary-blur)"/>`
      + `<circle cx="${f(w * .9)}" cy="${f(h * .8)}" r="${f(w * .4)}" fill="${theme.accent2}" opacity=".45" filter="url(#summary-blur)"/>`)
    + `<rect x="48" y="48" width="${w - 96}" height="${h - 96}" rx="56" fill="${theme.surface}" fill-opacity="${bare ? .3 : .38}" stroke="${theme.ink}" stroke-opacity=".12" stroke-width="2"/>`,
};

const minimal: SummaryStyleKit = {
  bigSize: 260,
  barRadius: () => 2,
  cell: null,
  backdrop: (theme, w, h, bare) => (bare ? "" : `<rect width="${w}" height="${h}" fill="${theme.background}"/>`),
};

export const SUMMARY_STYLES: Record<Style, SummaryStyleKit> = { paper, glass, minimal };

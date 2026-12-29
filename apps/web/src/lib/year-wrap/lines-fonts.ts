import { LATIN_RANGE, loadShareFonts, THAI_RANGE } from "../share-card/fonts";

/** Apart from the app's `Kanit`, so these weights never change how the app's own text looks. */
export const LINES_FONT_FAMILY = "Year Lines";

async function loadLinesFaces(): Promise<void> {
  // Dynamic so the base64 font data stays in its own chunk, fetched only when Year Lines is opened.
  const files = await import("./lines-font-files");
  const faces = ([
    [files.latin600, "600", LATIN_RANGE],
    [files.thai600, "600", THAI_RANGE],
    [files.latin800, "800", LATIN_RANGE],
    [files.thai800, "800", THAI_RANGE],
  ] as const).map(([url, weight, unicodeRange]) => new FontFace(LINES_FONT_FAMILY, `url(${url}) format('woff2')`, { weight, unicodeRange }));
  await Promise.all(faces.map((face) => face.load()));
  for (const face of faces) document.fonts.add(face);
}

let loaded: Promise<void> | undefined;

/** The extra weights, plus the share fonts for the weight 500 labels. */
export function loadLinesFonts(): Promise<void> {
  loaded ??= Promise.all([loadShareFonts(), loadLinesFaces()]).then(() => undefined);
  loaded.catch(() => { loaded = undefined; });
  return loaded;
}

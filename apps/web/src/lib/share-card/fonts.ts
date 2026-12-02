import latin500 from "@fontsource/kanit/files/kanit-latin-500-normal.woff2?inline";
import latin700i from "@fontsource/kanit/files/kanit-latin-700-italic.woff2?inline";
import thai500 from "@fontsource/kanit/files/kanit-thai-500-normal.woff2?inline";
import thai700i from "@fontsource/kanit/files/kanit-thai-700-italic.woff2?inline";
import type { ShareRenderContext } from "./styles";

const LATIN_RANGE = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const THAI_RANGE = "U+02D7,U+0303,U+0331,U+0E01-0E5B,U+200C-200D,U+25CC";

// Medium for labels, Bold Italic for numbers. Share Styles use only these two.
const FACES = [
  { url: latin500, weight: 500, style: "normal", range: LATIN_RANGE },
  { url: thai500, weight: 500, style: "normal", range: THAI_RANGE },
  { url: latin700i, weight: 700, style: "italic", range: LATIN_RANGE },
  { url: thai700i, weight: 700, style: "italic", range: THAI_RANGE },
] as const;

/** Embedded in the SVG so the PNG never depends on fonts installed or loaded on the page. */
export const SHARE_FONT_FACE_CSS = FACES.map((face) =>
  `@font-face{font-family:'Kanit';font-style:${face.style};font-weight:${face.weight};src:url(${face.url}) format('woff2');unicode-range:${face.range}}`).join("");

const PROBE_SAMPLES = ["A", "ก", "A", "ก"];
export const SHARE_FONT_PROBE_ROWS = FACES.length;
export const SHARE_FONT_PROBE_ROW_HEIGHT = 48;

/** One text row per face, with no fallback family: a row stays blank until the SVG image's own document has loaded that face. */
export const SHARE_FONT_PROBE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_FONT_PROBE_ROW_HEIGHT}" height="${SHARE_FONT_PROBE_ROW_HEIGHT * FACES.length}"><style>${SHARE_FONT_FACE_CSS}</style>${FACES.map((face, index) =>
  `<text x="4" y="${SHARE_FONT_PROBE_ROW_HEIGHT * (index + 1) - 10}" font-family="Kanit" font-size="36" font-weight="${face.weight}" font-style="${face.style}">${PROBE_SAMPLES[index]}</text>`).join("")}</svg>`;

let loaded: Promise<ShareRenderContext> | undefined;

/** Loads the four faces into the page (for text measurement) once, then returns the render context. */
export function loadShareFonts(): Promise<ShareRenderContext> {
  loaded ??= (async () => {
    const faces = FACES.map((face) => new FontFace("Kanit", `url(${face.url}) format('woff2')`, { weight: String(face.weight), style: face.style, unicodeRange: face.range }));
    await Promise.all(faces.map((face) => face.load()));
    for (const face of faces) document.fonts.add(face);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
    return {
      fontFaceCss: SHARE_FONT_FACE_CSS,
      measure: (text, font) => {
        context.font = `${font.italic ? "italic " : ""}${font.weight} ${font.size}px Kanit`;
        return context.measureText(text).width;
      },
    };
  })();
  loaded.catch(() => { loaded = undefined; });
  return loaded;
}

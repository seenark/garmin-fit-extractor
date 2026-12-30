import type { ShareRenderContext } from "./styles";

export const LATIN_RANGE = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
export const THAI_RANGE = "U+02D7,U+0303,U+0331,U+0E01-0E5B,U+200C-200D,U+25CC";

// Medium for labels, Bold Italic for numbers. A style marked `heavy` adds upright 800 for large words.
const FACE_SPECS = [
  { file: "latin500", weight: 500, style: "normal", range: LATIN_RANGE },
  { file: "thai500", weight: 500, style: "normal", range: THAI_RANGE },
  { file: "latin700i", weight: 700, style: "italic", range: LATIN_RANGE },
  { file: "thai700i", weight: 700, style: "italic", range: THAI_RANGE },
] as const;
const HEAVY_SPECS = [
  { file: "latin800", weight: 800, style: "normal", range: LATIN_RANGE },
  { file: "thai800", weight: 800, style: "normal", range: THAI_RANGE },
] as const;

export const SHARE_FONT_PROBE_ROW_HEIGHT = 48;

interface ShareFontFace { url: string; weight: number; style: string; range: string }
interface ShareFontAssets {
  faces: readonly ShareFontFace[];
  /** Embedded in the SVG so the PNG never depends on fonts installed or loaded on the page. */
  fontFaceCss: string;
  /** One text row per face, with no fallback family: a row stays blank until the SVG image's own document has loaded that face. */
  probeSvg: string;
  probeRows: number;
}

function assetsOf(faces: readonly ShareFontFace[]): ShareFontAssets {
  const fontFaceCss = faces.map((face) =>
    `@font-face{font-family:'Kanit';font-style:${face.style};font-weight:${face.weight};src:url(${face.url}) format('woff2');unicode-range:${face.range}}`).join("");
  const probeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_FONT_PROBE_ROW_HEIGHT}" height="${SHARE_FONT_PROBE_ROW_HEIGHT * faces.length}"><style>${fontFaceCss}</style>${faces.map((face, index) =>
    `<text x="4" y="${SHARE_FONT_PROBE_ROW_HEIGHT * (index + 1) - 10}" font-family="Kanit" font-size="36" font-weight="${face.weight}" font-style="${face.style}">${face.range === THAI_RANGE ? "ก" : "A"}</text>`).join("")}</svg>`;
  return { faces, fontFaceCss, probeSvg, probeRows: faces.length };
}

let assets: Promise<ShareFontAssets> | undefined;
let heavyAssets: Promise<ShareFontAssets> | undefined;

/** The base64 font data lives in its own chunks, fetched on the first render; the heavy faces only for a style that draws them. */
export function loadShareFontAssets(heavy = false): Promise<ShareFontAssets> {
  if (heavy) {
    heavyAssets ??= Promise.all([loadShareFontAssets(), import("./font-files-heavy")]).then(([base, files]) =>
      assetsOf([...base.faces, ...HEAVY_SPECS.map((spec) => ({ url: files[spec.file], weight: spec.weight, style: spec.style, range: spec.range }))]));
    heavyAssets.catch(() => { heavyAssets = undefined; });
    return heavyAssets;
  }
  assets ??= import("./font-files").then((files) =>
    assetsOf(FACE_SPECS.map((spec) => ({ url: files[spec.file], weight: spec.weight, style: spec.style, range: spec.range }))));
  assets.catch(() => { assets = undefined; });
  return assets;
}

async function addFaces(files: readonly ShareFontFace[]): Promise<void> {
  const faces = files.map((face) => new FontFace("Kanit", `url(${face.url}) format('woff2')`, { weight: String(face.weight), style: face.style, unicodeRange: face.range }));
  await Promise.all(faces.map((face) => face.load()));
  for (const face of faces) document.fonts.add(face);
}

let loaded: Promise<ShareRenderContext> | undefined;
let loadedHeavy: Promise<ShareRenderContext> | undefined;

/** Loads the faces into the page (for text measurement) once, then returns the render context. */
export function loadShareFonts(heavy = false): Promise<ShareRenderContext> {
  if (heavy) {
    loadedHeavy ??= (async () => {
      const [{ measure }, { faces, fontFaceCss }] = await Promise.all([loadShareFonts(), loadShareFontAssets(true)]);
      await addFaces(faces.slice(FACE_SPECS.length));
      return { measure, fontFaceCss };
    })();
    loadedHeavy.catch(() => { loadedHeavy = undefined; });
    return loadedHeavy;
  }
  loaded ??= (async () => {
    const { faces, fontFaceCss } = await loadShareFontAssets();
    await addFaces(faces);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Canvas");
    return {
      fontFaceCss,
      measure: (text, font) => {
        context.font = `${font.italic ? "italic " : ""}${font.weight} ${font.size}px Kanit`;
        return context.measureText(text).width;
      },
    };
  })();
  loaded.catch(() => { loaded = undefined; });
  return loaded;
}

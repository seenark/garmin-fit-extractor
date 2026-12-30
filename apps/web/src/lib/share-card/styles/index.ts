import type { ShareCardModel } from "../model";
import type { ShareStyleId } from "../options";
import type { TextMeasure } from "../text";

export interface ShareRenderContext {
  measure: TextMeasure;
  /** `@font-face` CSS with data-URL fonts; empty in tests. */
  fontFaceCss: string;
  /** Animation position of a Share Video, 0 to 1. Absent draws the still Share Card; 1 draws the same image. */
  progress?: number;
}

export interface ShareStyle {
  id: ShareStyleId;
  name: string;
  render(model: ShareCardModel, ctx: ShareRenderContext): string;
  /** Uses the upright 800 faces: load the fonts with them. */
  heavy?: true;
}

export type ShareStyleGroupId = "classic" | "designed" | "apps" | "sport" | "race";

/** Display order of the style strip. Every registered style appears in exactly one group. */
export const SHARE_STYLE_GROUPS: readonly { id: ShareStyleGroupId; name: string; styles: readonly ShareStyleId[] }[] = [
  { id: "classic", name: "คลาสสิก", styles: ["glass", "hud", "paper", "minimal"] },
  { id: "designed", name: "ดีไซน์", styles: ["flyover", "sheet", "ring", "bento", "poster", "neon", "stack", "medal", "bib", "receipt", "matrix", "scoreboard", "cover", "trail", "timeline", "swiss", "postcard"] },
  { id: "apps", name: "สไตล์แอป", styles: ["playing", "post", "chat", "feed", "bubble", "moments", "directions", "guide", "listing", "notes", "checklist", "gram", "episode", "reel", "cart", "course"] },
  { id: "sport", name: "สปอร์ตแบรนด์", styles: ["drop", "campaign", "retro", "heritage"] },
  { id: "race", name: "สลิปงานวิ่ง", styles: ["bs21"] },
];

export function shareStyleGroup(style: ShareStyleId): ShareStyleGroupId {
  return (SHARE_STYLE_GROUPS.find((group) => group.styles.includes(style)) ?? SHARE_STYLE_GROUPS[0]).id;
}

/** Display names, available without loading any renderer. Also the single source for which ids are valid. */
export const SHARE_STYLE_NAMES: Record<ShareStyleId, string> = {
  glass: "Glass",
  hud: "HUD",
  paper: "Paper",
  minimal: "Minimal",
  sheet: "Sheet",
  ring: "Ring",
  bento: "Bento",
  poster: "Poster",
  neon: "Neon",
  stack: "Stack",
  medal: "Medal",
  bib: "Bib",
  receipt: "Receipt",
  matrix: "Matrix",
  scoreboard: "Scoreboard",
  cover: "Cover",
  trail: "Trail",
  timeline: "Timeline",
  swiss: "Swiss",
  postcard: "Postcard",
  playing: "Playing",
  post: "Post",
  chat: "Chat",
  feed: "Feed",
  bubble: "Bubble",
  moments: "Moments",
  directions: "Directions",
  guide: "Guide",
  listing: "Listing",
  notes: "Notes",
  checklist: "Checklist",
  gram: "Gram",
  episode: "Cinema",
  drop: "Drop",
  campaign: "Campaign",
  retro: "Retro",
  heritage: "Heritage",
  reel: "Reel",
  cart: "Cart",
  course: "Course",
  bs21: "BS21",
  flyover: "Flyover",
};

/** Styles with nowhere to put Map Context: no Route Shape, or a real map already. Known without loading a renderer, so the switch can say why it is off. */
const NO_MAP_CONTEXT_STYLES: readonly ShareStyleId[] = ["checklist", "flyover"];
export const SHARE_STYLE_MAP_CONTEXT = Object.fromEntries(
  (Object.keys(SHARE_STYLE_NAMES) as ShareStyleId[]).map((id) => [id, !NO_MAP_CONTEXT_STYLES.includes(id)]),
) as Record<ShareStyleId, boolean>;

const LOADERS: Record<ShareStyleId, () => Promise<ShareStyle>> = {
  glass: () => import("./glass").then((m) => m.glass),
  hud: () => import("./hud").then((m) => m.hud),
  paper: () => import("./paper").then((m) => m.paper),
  minimal: () => import("./minimal").then((m) => m.minimal),
  sheet: () => import("./sheet").then((m) => m.sheet),
  ring: () => import("./ring").then((m) => m.ring),
  bento: () => import("./bento").then((m) => m.bento),
  poster: () => import("./poster").then((m) => m.poster),
  neon: () => import("./neon").then((m) => m.neon),
  stack: () => import("./stack").then((m) => m.stack),
  medal: () => import("./medal").then((m) => m.medal),
  bib: () => import("./bib").then((m) => m.bib),
  receipt: () => import("./receipt").then((m) => m.receipt),
  matrix: () => import("./matrix").then((m) => m.matrix),
  scoreboard: () => import("./scoreboard").then((m) => m.scoreboard),
  cover: () => import("./cover").then((m) => m.cover),
  trail: () => import("./trail").then((m) => m.trail),
  timeline: () => import("./timeline").then((m) => m.timeline),
  swiss: () => import("./swiss").then((m) => m.swiss),
  postcard: () => import("./postcard").then((m) => m.postcard),
  playing: () => import("./playing").then((m) => m.playing),
  post: () => import("./post").then((m) => m.post),
  chat: () => import("./chat").then((m) => m.chat),
  feed: () => import("./feed").then((m) => m.feed),
  bubble: () => import("./bubble").then((m) => m.bubble),
  moments: () => import("./moments").then((m) => m.moments),
  directions: () => import("./directions").then((m) => m.directions),
  guide: () => import("./guide").then((m) => m.guide),
  listing: () => import("./listing").then((m) => m.listing),
  notes: () => import("./notes").then((m) => m.notes),
  checklist: () => import("./checklist").then((m) => m.checklist),
  gram: () => import("./gram").then((m) => m.gram),
  episode: () => import("./episode").then((m) => m.episode),
  drop: () => import("./drop").then((m) => m.drop),
  campaign: () => import("./campaign").then((m) => m.campaign),
  retro: () => import("./retro").then((m) => m.retro),
  heritage: () => import("./heritage").then((m) => m.heritage),
  reel: () => import("./reel").then((m) => m.reel),
  cart: () => import("./cart").then((m) => m.cart),
  course: () => import("./course").then((m) => m.course),
  bs21: () => import("./bs21").then((m) => m.bs21),
  flyover: () => import("./flyover").then((m) => m.flyover),
};

const loaded = new Map<ShareStyleId, ShareStyle>();
const loading = new Map<ShareStyleId, Promise<ShareStyle>>();

/** Fetches one style's renderer chunk on first use. */
export function loadShareStyle(id: ShareStyleId): Promise<ShareStyle> {
  const ready = loaded.get(id);
  if (ready) return Promise.resolve(ready);
  let pending = loading.get(id);
  if (!pending) {
    pending = LOADERS[id]().then((style) => { loaded.set(id, style); return style; });
    pending.catch(() => loading.delete(id));
    loading.set(id, pending);
  }
  return pending;
}

/** The renderer of a style already fetched by `loadShareStyle`. */
export function loadedShareStyle(id: ShareStyleId): ShareStyle | undefined {
  return loaded.get(id);
}

export function loadAllShareStyles(): Promise<ShareStyle[]> {
  return Promise.all((Object.keys(LOADERS) as ShareStyleId[]).map(loadShareStyle));
}

import type { ShareCardModel } from "../model";
import type { ShareStyleId } from "../options";
import type { TextMeasure } from "../text";
import { glass } from "./glass";
import { hud } from "./hud";
import { minimal } from "./minimal";
import { paper } from "./paper";
import { sheet } from "./sheet";
import { ring } from "./ring";
import { bento } from "./bento";
import { poster } from "./poster";
import { neon } from "./neon";
import { stack } from "./stack";
import { medal } from "./medal";
import { bib } from "./bib";
import { receipt } from "./receipt";
import { matrix } from "./matrix";
import { scoreboard } from "./scoreboard";
import { cover } from "./cover";
import { trail } from "./trail";
import { timeline } from "./timeline";
import { swiss } from "./swiss";
import { postcard } from "./postcard";
import { playing } from "./playing";
import { post } from "./post";
import { chat } from "./chat";
import { feed } from "./feed";
import { bubble } from "./bubble";
import { moments } from "./moments";
import { directions } from "./directions";
import { guide } from "./guide";
import { listing } from "./listing";
import { notes } from "./notes";
import { checklist } from "./checklist";
import { gram } from "./gram";
import { episode } from "./episode";
import { drop } from "./drop";
import { campaign } from "./campaign";
import { retro } from "./retro";
import { heritage } from "./heritage";
import { reel } from "./reel";
import { cart } from "./cart";
import { course } from "./course";

export interface ShareRenderContext {
  measure: TextMeasure;
  /** `@font-face` CSS with data-URL fonts; empty in tests. */
  fontFaceCss: string;
}

export interface ShareStyle {
  id: ShareStyleId;
  name: string;
  render(model: ShareCardModel, ctx: ShareRenderContext): string;
}

export type ShareStyleGroupId = "classic" | "designed" | "apps" | "sport";

/** Display order of the style strip. Every registered style appears in exactly one group. */
export const SHARE_STYLE_GROUPS: readonly { id: ShareStyleGroupId; name: string; styles: readonly ShareStyleId[] }[] = [
  { id: "classic", name: "คลาสสิก", styles: ["glass", "hud", "paper", "minimal"] },
  { id: "designed", name: "ดีไซน์", styles: ["sheet", "ring", "bento", "poster", "neon", "stack", "medal", "bib", "receipt", "matrix", "scoreboard", "cover", "trail", "timeline", "swiss", "postcard"] },
  { id: "apps", name: "สไตล์แอป", styles: ["playing", "post", "chat", "feed", "bubble", "moments", "directions", "guide", "listing", "notes", "checklist", "gram", "episode", "reel", "cart", "course"] },
  { id: "sport", name: "สปอร์ตแบรนด์", styles: ["drop", "campaign", "retro", "heritage"] },
];

export function shareStyleGroup(style: ShareStyleId): ShareStyleGroupId {
  return (SHARE_STYLE_GROUPS.find((group) => group.styles.includes(style)) ?? SHARE_STYLE_GROUPS[0]).id;
}

/** Only implemented styles are listed; the registry is the single source for which ids are valid. */
export const SHARE_STYLES: Partial<Record<ShareStyleId, ShareStyle>> = { glass, hud, paper, minimal, sheet, ring, bento, poster, neon, stack, medal, bib, receipt, matrix, scoreboard, cover, trail, timeline, swiss, postcard, playing, post, chat, feed, bubble, moments, directions, guide, listing, notes, checklist, gram, episode, drop, campaign, retro, heritage, reel, cart, course };

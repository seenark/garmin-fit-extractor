import { textElement } from "../../draw";
import type { ShareCardModel } from "../../model";
import type { MapContextImage } from "../../map-context";
import type { RouteBox } from "./route";

/** Map Context for one route: the raster plus the theme colours it is drawn in. */
/** Map Context (`image` null when only the plate is on) and the plate under it, as one layer for `routeMap`. */
export interface MapLayer { image: MapContextImage | null; fade: number; roundness: number; ink: string; muted: string; plate: { color: string; opacity: number; roundness: number } | null }
export interface RouteTransform { scale: number; offsetX: number; offsetY: number }

/** The map layer to hand to `routeElements`, or undefined when Map Context is off for this card. Every style that supports Map Context calls this once. */
export const mapLayer = (model: ShareCardModel): MapLayer | undefined => {
  const plate = model.plate && { color: model.theme.surface, ...model.plate };
  if (model.map) return { ...model.map, ink: model.theme.ink, muted: model.theme.muted, plate: plate ?? null };
  return plate ? { image: null, fade: 0, roundness: plate.roundness, ink: model.theme.ink, muted: model.theme.muted, plate } : undefined;
};

// Anchors at amount 0, .25, .5, .75, 1 (the old levels 1..5); in between the value is interpolated linearly. As fractions of the route box's shorter side / of the half-size of the visible shape.
const FADE_INSET = [.02, .06, .1, .14, .18] as const;
const FADE_BLUR = [.004, .02, .04, .06, .09] as const;
const ROUNDNESS = [.15, .35, .55, .8, 1] as const;
/** Piecewise-linear through `anchors`, spread evenly over t = 0..1. */
const lerp = (anchors: readonly number[], t: number) => {
  const x = Math.min(1, Math.max(0, t)) * (anchors.length - 1), i = Math.min(Math.floor(x), anchors.length - 2);
  return anchors[i]! + (anchors[i + 1]! - anchors[i]!) * (x - i);
};
const OPACITY = .5;
export const OSM_ATTRIBUTION = "© OpenStreetMap";

const round = (value: number) => Math.round(value * 10) / 10;

/** The translucent plate under a route: the route box, with Map Context's roundness, in the Color Theme's surface colour. */
export function plateElement(plate: NonNullable<MapLayer["plate"]>, box: RouteBox): string {
  const r = lerp(ROUNDNESS, plate.roundness);
  return `<rect data-share-plate="" x="${round(box.x)}" y="${round(box.y)}" width="${round(box.width)}" height="${round(box.height)}" rx="${round(box.width / 2 * r)}" ry="${round(box.height / 2 * r)}" fill="${plate.color}" fill-opacity="${round(plate.opacity * 100) / 100}"/>`;
}

/**
 * Roads and buildings under the route line, inside `box`. The raster is placed with the route's own scale and offset, so the line sits on
 * its roads. A luminance mask of the raster cuts a layer of the theme's ink; a blurred rounded rectangle, inset in the box, fades that
 * layer out towards the edge. Everything is clipped to the box.
 */
export function mapElements(layer: MapLayer & { image: MapContextImage }, box: RouteBox, { scale, offsetX, offsetY }: RouteTransform): string {
  const { href, unit } = layer.image;
  const side = Math.min(box.width, box.height);
  const inset = lerp(FADE_INSET, layer.fade) * side, blur = lerp(FADE_BLUR, layer.fade) * side, roundness = lerp(ROUNDNESS, layer.roundness);
  const [fw, fh] = [box.width - 2 * inset, box.height - 2 * inset];
  const region = `x="${round(box.x)}" y="${round(box.y)}" width="${round(box.width)}" height="${round(box.height)}"`;
  const reach = round(blur * 3);
  const image = `<image href="${href}" x="${round(unit.x0 * scale + offsetX)}" y="${round(unit.y0 * scale + offsetY)}" width="${round((unit.x1 - unit.x0) * scale)}" height="${round((unit.y1 - unit.y0) * scale)}" preserveAspectRatio="none"/>`;
  const size = Math.max(12, Math.min(22, side * .045));
  return `<g data-share-map="">`
    + `<defs><clipPath id="map-box"><rect ${region}/></clipPath>`
    + `<filter id="map-soft" filterUnits="userSpaceOnUse" x="${round(box.x - reach)}" y="${round(box.y - reach)}" width="${round(box.width + 2 * reach)}" height="${round(box.height + 2 * reach)}"><feGaussianBlur stdDeviation="${round(blur)}"/></filter>`
    + `<mask id="map-fade" maskUnits="userSpaceOnUse" ${region}><rect x="${round(box.x + inset)}" y="${round(box.y + inset)}" width="${round(fw)}" height="${round(fh)}" rx="${round(fw / 2 * roundness)}" ry="${round(fh / 2 * roundness)}" fill="#fff" filter="url(#map-soft)"/></mask>`
    + `<mask id="map-roads" maskUnits="userSpaceOnUse" ${region}>${image}</mask></defs>`
    + `<g clip-path="url(#map-box)" mask="url(#map-fade)"><rect ${region} fill="${layer.ink}" fill-opacity="${OPACITY}" mask="url(#map-roads)"/></g>`
    + textElement({ x: box.x + box.width - 8, y: box.y + box.height - 8, text: OSM_ATTRIBUTION, size, fill: layer.muted, weight: 500, anchor: "end" })
    + `</g>`;
}

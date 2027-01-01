// Colours of the sky and the land by the sun's altitude in degrees, and the clear-sky picture they make.
import { mix, ramp } from "./numbers";

export type Colour = readonly [number, number, number];
const rgb = (hex: string): Colour => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const mixColour = (a: Colour, b: Colour, k: number): Colour => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
export const css = (colour: Colour) => `rgb(${colour.map(Math.round).join(",")})`;
const colours = (stops: readonly (readonly [number, string])[]) => stops.map(([edge, hex]) => [edge, rgb(hex)] as const);

const SKY = colours([[-18, "#070d24"], [-8, "#14204d"], [-4, "#33508f"], [-1, "#6c93cc"], [2, "#7fb0e4"], [8, "#7fb8f0"]]);
const TOWARDS_SUN = colours([[-18, "#101a40"], [-8, "#6b4a78"], [-4, "#e2805a"], [-1, "#ffab62"], [2, "#ffd08a"], [8, "#e4f1fb"]]);
const AWAY_FROM_SUN = colours([[-18, "#101a40"], [-8, "#26356b"], [-4, "#7f7fae"], [-1, "#c9a9bd"], [2, "#dcd6e2"], [8, "#e4f1fb"]]);
const TINT = colours([[-18, "#0c1438"], [-6, "#141e56"], [-2, "#33306e"], [0, "#c86a48"], [3, "#ffb870"]]);
const TINT_OPACITY = [[-18, 0.58], [-6, 0.5], [-3, 0.38], [-1, 0.22], [1, 0.12], [8, 0]] as const;

export interface Light { sky: Colour; horizon: Colour; sunlight: Colour; tint: Colour; tintOpacity: number; sunStrength: number; /** Apparent altitude, lifted by refraction about half a degree at the horizon. */ sunSeen: number }

/** `off`: radians between the camera's bearing and the sun's. */
export function lightAt(altitude: number, off: number): Light {
  const sunlight = ramp(TOWARDS_SUN, altitude, mixColour);
  return {
    sky: ramp(SKY, altitude, mixColour),
    horizon: mixColour(ramp(AWAY_FROM_SUN, altitude, mixColour), sunlight, (1 + Math.cos(off)) / 2),
    sunlight,
    tint: ramp(TINT, altitude, mixColour), tintOpacity: ramp<number>(TINT_OPACITY, altitude, mix),
    sunStrength: ramp<number>([[-10, 0], [-4, 0.35], [-0.8, 0.8], [2, 1], [12, 0.4]], altitude, mix),
    sunSeen: altitude > -1 ? altitude + 1.02 / Math.tan(((altitude + 10.3 / (altitude + 5.11)) * Math.PI) / 180) / 60 : altitude,
  };
}

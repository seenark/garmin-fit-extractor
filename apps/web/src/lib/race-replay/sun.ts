const RAD = Math.PI / 180;
/** Days since noon on 1 January 2000, UTC. */
const daysOf = (unixSeconds: number) => unixSeconds / 86400 - 10957.5;

/** Sidereal time at a longitude, in degrees: turns the star map. */
export const siderealDegrees = (unixSeconds: number, longitude: number) => (18.697374558 + 24.06570982441908 * daysOf(unixSeconds)) * 15 + longitude;

/** Low-precision solar position (about 0.01 degrees): altitude and azimuth in degrees. */
export function sunAt(unixSeconds: number, longitude: number, latitude: number): { altitude: number; azimuth: number } {
  const days = daysOf(unixSeconds);
  const anomaly = (357.528 + 0.9856003 * days) * RAD;
  const ecliptic = (280.46 + 0.9856474 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 4e-7 * days) * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
  const hour = siderealDegrees(unixSeconds, longitude) * RAD - ascension, phi = latitude * RAD;
  return {
    altitude: Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hour)) / RAD,
    azimuth: Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(phi) - Math.sin(phi) * Math.cos(hour)) / RAD,
  };
}

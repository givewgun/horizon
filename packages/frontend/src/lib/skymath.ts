/**
 * Astronomical helpers for the NightSky planetarium panel.
 *
 * Converts equatorial (RA, Dec) → horizontal (azimuth, altitude) for an
 * observer at (lat, lon, t), projects stereographically looking UP at the
 * sky (North up, East LEFT, West RIGHT — true star-chart convention), and
 * provides low-precision ephemerides for the Sun, Moon (with phase), and
 * bright naked-eye planets (Venus, Mars, Jupiter, Saturn).
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function julianDay(d: Date): number {
  return d.getTime() / 86_400_000 + 2440587.5;
}

/** Greenwich Mean Sidereal Time in hours [0, 24). */
export function gmstHours(d: Date): number {
  const jd = julianDay(d);
  const t = (jd - 2451545.0) / 36525;
  let gmst =
    280.46061837 +
    360.98564736629 * (jd - 2451545.0) +
    0.000387933 * t * t -
    (t * t * t) / 38710000;
  gmst = ((gmst % 360) + 360) % 360;
  return gmst / 15;
}

export interface AltAz {
  /** Degrees above horizon, -90..90. */
  altDeg: number;
  /** Degrees clockwise from north, 0..360. */
  azDeg: number;
}

export function equatorialToHorizontal(
  raHours: number,
  decDeg: number,
  latDeg: number,
  lonDeg: number,
  when: Date,
): AltAz {
  const lstHours = (((gmstHours(when) + lonDeg / 15) % 24) + 24) % 24;
  const haDeg = (lstHours - raHours) * 15;
  const ha = haDeg * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;

  const sinAlt =
    Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));

  const denom = Math.cos(alt) * Math.cos(lat);
  let az: number;
  if (Math.abs(denom) < 1e-10) {
    // At exact zenith/nadir or geographic poles azimuth is degenerate; return 0 cleanly.
    az = 0;
  } else {
    const cosAz = (Math.sin(dec) - Math.sin(alt) * Math.sin(lat)) / denom;
    az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
    if (Math.sin(ha) > 0) az = 2 * Math.PI - az;
  }
  return { altDeg: alt * RAD2DEG, azDeg: ((az * RAD2DEG) + 360) % 360 };
}

/** Stereographic projection from alt/az to a unit disk centred on the zenith. */
export interface Xy {
  x: number;
  y: number;
}

/**
 * Sky-chart stereographic projection (looking UP toward the zenith):
 *   North = top (-y), South = bottom (+y), East = LEFT (-x), West = RIGHT (+x).
 */
export function altAzToStereographic(a: AltAz): Xy | null {
  if (a.altDeg < 0) return null;
  const zenithAngle = (90 - a.altDeg) * DEG2RAD;
  const r = Math.tan(zenithAngle / 2);
  const az = a.azDeg * DEG2RAD;
  return { x: -r * Math.sin(az), y: -r * Math.cos(az) };
}

export interface EquatorialCoord {
  raHours: number;
  decDeg: number;
}

function normDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Low-precision solar equatorial coordinates (~0.01° accuracy, Meeus §25). */
export function sunPosition(when: Date): EquatorialCoord & { eclLonDeg: number } {
  const n = julianDay(when) - 2451545.0;
  const L = normDeg(280.46 + 0.9856474 * n);
  const g = normDeg(357.528 + 0.9856003 * n) * DEG2RAD;
  const lambda = normDeg(L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const eps = (23.439 - 0.0000004 * n) * DEG2RAD;
  const lamRad = lambda * DEG2RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lamRad), Math.cos(lamRad));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lamRad));
  return {
    raHours: ((ra * RAD2DEG) / 15 + 24) % 24,
    decDeg: dec * RAD2DEG,
    eclLonDeg: lambda,
  };
}

export interface MoonInfo extends EquatorialCoord {
  illuminationPct: number;
  phaseName: string;
}

/** Low-precision lunar position & phase (~0.3° accuracy, Meeus / USNO Almanac). */
export function moonPosition(when: Date): MoonInfo {
  const d = julianDay(when) - 2451545.0;
  const L = normDeg(218.316 + 13.176396 * d);
  const M = normDeg(134.963 + 13.064993 * d) * DEG2RAD;
  const F = normDeg(93.272 + 13.22935 * d) * DEG2RAD;

  const lon = normDeg(L + 6.289 * Math.sin(M));
  const lat = 5.128 * Math.sin(F);
  const eps = 23.4397 * DEG2RAD;
  const lonR = lon * DEG2RAD;
  const latR = lat * DEG2RAD;

  const ra = Math.atan2(
    Math.sin(lonR) * Math.cos(eps) - Math.tan(latR) * Math.sin(eps),
    Math.cos(lonR),
  );
  const dec = Math.asin(
    Math.sin(latR) * Math.cos(eps) + Math.cos(latR) * Math.sin(eps) * Math.sin(lonR),
  );

  const sun = sunPosition(when);
  const phaseAngle = normDeg(lon - sun.eclLonDeg);
  const illum = Math.round(((1 - Math.cos(phaseAngle * DEG2RAD)) / 2) * 100);

  let phaseName: string;
  if (phaseAngle < 22.5 || phaseAngle >= 337.5) phaseName = 'New Moon';
  else if (phaseAngle < 67.5) phaseName = 'Waxing Crescent';
  else if (phaseAngle < 112.5) phaseName = 'First Quarter';
  else if (phaseAngle < 157.5) phaseName = 'Waxing Gibbous';
  else if (phaseAngle < 202.5) phaseName = 'Full Moon';
  else if (phaseAngle < 247.5) phaseName = 'Waning Gibbous';
  else if (phaseAngle < 292.5) phaseName = 'Last Quarter';
  else phaseName = 'Waning Crescent';

  return {
    raHours: ((ra * RAD2DEG) / 15 + 24) % 24,
    decDeg: dec * RAD2DEG,
    illuminationPct: illum,
    phaseName,
  };
}

export interface PlanetMarker extends EquatorialCoord {
  name: string;
  color: string;
}

interface OrbitalEl {
  name: string;
  color: string;
  N: number; // longitude of ascending node (deg)
  i: number; // inclination (deg)
  w: number; // argument of perihelion (deg)
  a: number; // semi-major axis (AU)
  e: number; // eccentricity
  M0: number; // mean anomaly at J2000 (deg)
  n: number; // mean motion (deg/day)
}

const PLANET_ELEMENTS: readonly OrbitalEl[] = [
  { name: 'Venus', color: '#fde68a', N: 76.68, i: 3.39, w: 54.88, a: 0.7233, e: 0.0068, M0: 50.42, n: 1.60213 },
  { name: 'Mars', color: '#fb923c', N: 49.56, i: 1.85, w: 286.5, a: 1.5237, e: 0.0934, M0: 19.39, n: 0.52403 },
  { name: 'Jupiter', color: '#fcd34d', N: 100.46, i: 1.3, w: 273.87, a: 5.2026, e: 0.0485, M0: 20.02, n: 0.08309 },
  { name: 'Saturn', color: '#e2e8f0', N: 113.66, i: 2.49, w: 339.39, a: 9.5549, e: 0.0555, M0: 317.02, n: 0.03346 },
];

function helioEcliptic(el: OrbitalEl, d: number): [number, number, number] {
  const M = normDeg(el.M0 + el.n * d) * DEG2RAD;
  // Two iterations of Kepler's equation E - e*sin(E) = M
  let E = M + el.e * Math.sin(M);
  E = E - (E - el.e * Math.sin(E) - M) / (1 - el.e * Math.cos(E));
  const xv = el.a * (Math.cos(E) - el.e);
  const yv = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  const v = Math.atan2(yv, xv);
  const r = Math.hypot(xv, yv);

  const N = el.N * DEG2RAD;
  const i = el.i * DEG2RAD;
  const vw = v + el.w * DEG2RAD;

  const xh = r * (Math.cos(N) * Math.cos(vw) - Math.sin(N) * Math.sin(vw) * Math.cos(i));
  const yh = r * (Math.sin(N) * Math.cos(vw) + Math.cos(N) * Math.sin(vw) * Math.cos(i));
  const zh = r * (Math.sin(vw) * Math.sin(i));
  return [xh, yh, zh];
}

/** Approximate geocentric equatorial positions of bright naked-eye planets (~1°). */
export function brightPlanets(when: Date): PlanetMarker[] {
  const d = julianDay(when) - 2451545.0;
  // Earth heliocentric ecliptic position (opposite of Sun).
  const sun = sunPosition(when);
  const sunLon = sun.eclLonDeg * DEG2RAD;
  const xe = -Math.cos(sunLon);
  const ye = -Math.sin(sunLon);
  const eps = 23.4397 * DEG2RAD;

  return PLANET_ELEMENTS.map((el) => {
    const [xh, yh, zh] = helioEcliptic(el, d);
    const xg = xh - xe;
    const yg = yh - ye;
    const zg = zh;
    // Ecliptic → Equatorial
    const xeq = xg;
    const yeq = yg * Math.cos(eps) - zg * Math.sin(eps);
    const zeq = yg * Math.sin(eps) + zg * Math.cos(eps);
    const ra = Math.atan2(yeq, xeq);
    const dec = Math.atan2(zeq, Math.hypot(xeq, yeq));
    return {
      name: el.name,
      color: el.color,
      raHours: ((ra * RAD2DEG) / 15 + 24) % 24,
      decDeg: dec * RAD2DEG,
    };
  });
}

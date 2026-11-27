/**
 * Thin satellite.js wrapper: SGP4 propagation, velocity, visibility footprint,
 * observer look-angles, orbital-period-aware ground tracks, and bisected
 * visible-pass predictions (1-second AOS/LOS/TCA accuracy).
 */

import {
  twoline2satrec,
  propagate,
  gstime,
  eciToGeodetic,
  eciToEcf,
  ecfToLookAngles,
  degreesLat,
  degreesLong,
  type SatRec,
} from 'satellite.js';
import type { GeoPoint, SatellitePass, SatellitePosition, TLE } from '@horizon/shared';

const EARTH_RADIUS_KM = 6371;

export interface ObserverGd {
  latitudeDeg: number;
  longitudeDeg: number;
  heightKm: number;
}

export function tleToSatrec(tle: TLE): SatRec {
  return twoline2satrec(tle.line1, tle.line2);
}

export function propagateAt(satrec: SatRec, at: Date): SatellitePosition | null {
  const result = propagate(satrec, at);
  if (!result || typeof result.position === 'boolean' || !result.position) return null;
  const gmst = gstime(at);
  const geo = eciToGeodetic(result.position, gmst);
  const lat = degreesLat(geo.latitude);
  const lon = degreesLong(geo.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(geo.height)) return null;
  return { lat, lon, altKm: geo.height, at: at.toISOString() };
}

/** Orbital speed magnitude in km/s from ECI velocity vector. */
export function satVelocityKms(satrec: SatRec, at: Date): number | null {
  const result = propagate(satrec, at);
  if (!result || typeof result.velocity === 'boolean' || !result.velocity) return null;
  const { x, y, z } = result.velocity;
  const v = Math.hypot(x, y, z);
  return Number.isFinite(v) ? v : null;
}

/** Orbital period in minutes derived from SGP4 mean motion (`no` in rad/min). */
export function orbitalPeriodMin(satrec: SatRec): number {
  const no = satrec.no;
  if (!Number.isFinite(no) || no <= 0) return 93;
  return (2 * Math.PI) / no;
}

/**
 * Great-circle surface radius (km) of a satellite's geometric horizon footprint
 * at altitude `altKm`: R_e * arccos(R_e / (R_e + h)).
 */
export function footprintRadiusKm(altKm: number): number {
  if (!Number.isFinite(altKm) || altKm <= 0) return 0;
  const ratio = EARTH_RADIUS_KM / (EARTH_RADIUS_KM + altKm);
  return EARTH_RADIUS_KM * Math.acos(Math.max(-1, Math.min(1, ratio)));
}

export interface LookAngle {
  azimuthDeg: number;
  elevationDeg: number;
  rangeKm: number;
}

export function lookAnglesFrom(
  satrec: SatRec,
  observer: ObserverGd,
  at: Date,
): LookAngle | null {
  const prop = propagate(satrec, at);
  if (!prop || typeof prop.position === 'boolean' || !prop.position) return null;
  const gmst = gstime(at);
  const ecf = eciToEcf(prop.position, gmst);
  const obs = {
    latitude: (observer.latitudeDeg * Math.PI) / 180,
    longitude: (observer.longitudeDeg * Math.PI) / 180,
    height: observer.heightKm,
  };
  const look = ecfToLookAngles(obs, ecf);
  return {
    azimuthDeg: (((look.azimuth * 180) / Math.PI) + 360) % 360,
    elevationDeg: (look.elevation * 180) / Math.PI,
    rangeKm: look.rangeSat,
  };
}

export function compassDir(azDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
  const idx = Math.round((((azDeg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx]!;
}

export interface GroundTrackOpts {
  /** How many minutes ahead/behind to sample. Defaults to half the satellite's orbital period (clamped 45..360 min). */
  spanMinutes?: number;
  /** Seconds between samples. Auto-scaled if omitted. */
  stepSeconds?: number;
}

export function groundTrack(
  satrec: SatRec,
  centerAt: Date,
  opts: GroundTrackOpts = {},
): SatellitePosition[] {
  const period = orbitalPeriodMin(satrec);
  const defaultSpan = Math.min(360, Math.max(45, Math.round(period / 2)));
  const spanMin = opts.spanMinutes ?? defaultSpan;
  const stepSec = opts.stepSeconds ?? Math.max(30, Math.round((spanMin * 2 * 60) / 120));
  const span = spanMin * 60_000;
  const step = stepSec * 1000;
  const out: SatellitePosition[] = [];
  for (let dt = -span; dt <= span; dt += step) {
    const p = propagateAt(satrec, new Date(centerAt.getTime() + dt));
    if (p) out.push(p);
  }
  return out;
}

export interface PassOpts {
  /** Search horizon (ms). Default 48h. */
  horizonMs?: number;
  /** Coarse scan step (ms). Default 30s. */
  stepMs?: number;
  /** Minimum peak elevation (deg) to count as visible. Default 10. */
  minPeakElevationDeg?: number;
}

/** Bisect horizon crossing (elevation = 0°) between tLow and tHigh to 1s precision. */
function bisectCrossing(
  satrec: SatRec,
  observer: ObserverGd,
  tBelow: number,
  tAbove: number,
): number {
  let lo = tBelow;
  let hi = tAbove;
  for (let i = 0; i < 6; i += 1) {
    const mid = Math.round((lo + hi) / 2);
    const look = lookAnglesFrom(satrec, observer, new Date(mid));
    if (!look) break;
    if (look.elevationDeg > 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Visible-pass predictor with binary-search bisection for accurate AOS (rise),
 * LOS (set), and TCA (max elevation) timestamps.
 */
export function nextPasses(
  satrec: SatRec,
  observer: ObserverGd,
  now: Date,
  opts: PassOpts = {},
): SatellitePass[] {
  const horizon = opts.horizonMs ?? 48 * 3600_000;
  const step = opts.stepMs ?? 30_000;
  const minPeak = opts.minPeakElevationDeg ?? 10;
  const passes: SatellitePass[] = [];
  const baseMs = now.getTime();

  let inPass = false;
  let startMs = 0;
  let peakEl = -90;
  let peakMs = 0;
  let prevMs = baseMs;
  let prevAbove = false;

  const finalize = (endMs: number): void => {
    // Refine peak elevation around coarse peakMs with 2-second scan.
    let bestEl = peakEl;
    let bestMs = peakMs;
    const scanStart = Math.max(startMs, peakMs - step);
    const scanEnd = Math.min(endMs, peakMs + step);
    for (let t = scanStart; t <= scanEnd; t += 2000) {
      const l = lookAnglesFrom(satrec, observer, new Date(t));
      if (l && l.elevationDeg > bestEl) {
        bestEl = l.elevationDeg;
        bestMs = t;
      }
    }
    if (bestEl >= minPeak) {
      const startLook = lookAnglesFrom(satrec, observer, new Date(startMs));
      const endLook = lookAnglesFrom(satrec, observer, new Date(endMs));
      passes.push({
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
        peakTime: new Date(bestMs).toISOString(),
        durationSec: Math.max(1, Math.round((endMs - startMs) / 1000)),
        maxElevationDeg: bestEl,
        startAzimuthDeg: startLook?.azimuthDeg ?? 0,
        endAzimuthDeg: endLook?.azimuthDeg ?? 0,
      });
    }
  };

  for (let dt = 0; dt <= horizon; dt += step) {
    const tMs = baseMs + dt;
    const look = lookAnglesFrom(satrec, observer, new Date(tMs));
    if (!look) continue;
    const above = look.elevationDeg > 0;

    if (above) {
      if (!inPass) {
        inPass = true;
        startMs = dt > 0 && !prevAbove ? bisectCrossing(satrec, observer, prevMs, tMs) : tMs;
        peakEl = look.elevationDeg;
        peakMs = tMs;
      } else if (look.elevationDeg > peakEl) {
        peakEl = look.elevationDeg;
        peakMs = tMs;
      }
    } else if (inPass) {
      const endMs = bisectCrossing(satrec, observer, tMs, prevMs);
      finalize(endMs);
      inPass = false;
      peakEl = -90;
    }

    prevMs = tMs;
    prevAbove = above;
  }

  // Close a pass still in progress at the horizon boundary.
  if (inPass) {
    finalize(baseMs + horizon);
  }

  return passes;
}

/** Low-precision (≈0.01°) unit vector from Earth toward the Sun in the ECI frame. */
function sunDirectionEci(at: Date): [number, number, number] {
  const n = at.getTime() / 86_400_000 + 2440587.5 - 2451545.0;
  const rad = Math.PI / 180;
  const meanLon = 280.46 + 0.9856474 * n;
  const anomaly = (357.528 + 0.9856003 * n) * rad;
  const lambda = (meanLon + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  return [Math.cos(lambda), Math.cos(eps) * Math.sin(lambda), Math.sin(eps) * Math.sin(lambda)];
}

/** Earth cylindrical-shadow test. Returns null if SGP4 fails. */
function isSunlitAt(satrec: SatRec, at: Date): boolean | null {
  const prop = propagate(satrec, at);
  if (!prop || typeof prop.position === 'boolean' || !prop.position) return null;
  const { x, y, z } = prop.position;
  const [sx, sy, sz] = sunDirectionEci(at);
  const along = x * sx + y * sy + z * sz;
  if (along >= 0) return true;
  const perp = Math.hypot(x - along * sx, y - along * sy, z - along * sz);
  return perp > EARTH_RADIUS_KM;
}

export interface SatSunStatus {
  inSunlight: boolean;
  nextTerminatorMin?: number;
  nextTerminatorKind?: 'sunrise' | 'sunset';
}

/**
 * Sunlit vs. Earth-shadow state at `at`, plus minutes to the next orbital
 * sunrise/sunset found by scanning ahead up to 100 min in 1-min steps.
 */
export function satSunStatus(satrec: SatRec, at: Date): SatSunStatus {
  const now = isSunlitAt(satrec, at);
  if (now === null) return { inSunlight: true };
  for (let m = 1; m <= 100; m += 1) {
    const lit = isSunlitAt(satrec, new Date(at.getTime() + m * 60_000));
    if (lit === null) break;
    if (lit !== now) {
      return {
        inSunlight: now,
        nextTerminatorMin: m,
        nextTerminatorKind: lit ? 'sunrise' : 'sunset',
      };
    }
  }
  return { inSunlight: now };
}

/** Initial great-circle bearing (forward azimuth, 0..360°) from point 1 to point 2. */
export function bearingBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dl = toRad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

export function metersBetween(a: GeoPoint, b: GeoPoint): number {
  const R = 6_371_000;
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sa =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(sa)));
}

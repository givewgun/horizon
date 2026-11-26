import { describe, expect, it } from 'vitest';
import {
  altAzToStereographic,
  brightPlanets,
  equatorialToHorizontal,
  gmstHours,
  moonPosition,
  sunPosition,
} from '../lib/skymath.js';

describe('gmstHours', () => {
  it('is in [0, 24)', () => {
    const g = gmstHours(new Date(Date.UTC(2026, 4, 24, 12, 0, 0)));
    expect(g).toBeGreaterThanOrEqual(0);
    expect(g).toBeLessThan(24);
  });
});

describe('equatorialToHorizontal', () => {
  it('returns altitude in [-90, 90] and azimuth in [0, 360]', () => {
    const r = equatorialToHorizontal(5.919, 7.407, 13.7563, 100.5018, new Date());
    expect(r.altDeg).toBeGreaterThanOrEqual(-90);
    expect(r.altDeg).toBeLessThanOrEqual(90);
    expect(r.azDeg).toBeGreaterThanOrEqual(0);
    expect(r.azDeg).toBeLessThanOrEqual(360);
  });

  it('puts the celestial pole near the horizon at the equator', () => {
    const r = equatorialToHorizontal(0, 90, 0, 0, new Date());
    expect(Math.abs(r.altDeg)).toBeLessThan(1);
  });

  it('does not return NaN at geographic poles or exact zenith', () => {
    const r = equatorialToHorizontal(0, 90, 90, 0, new Date());
    expect(Number.isFinite(r.altDeg)).toBe(true);
    expect(Number.isFinite(r.azDeg)).toBe(true);
  });
});

describe('altAzToStereographic', () => {
  it('drops below-horizon points', () => {
    expect(altAzToStereographic({ altDeg: -1, azDeg: 0 })).toBeNull();
  });

  it('puts the zenith at the origin', () => {
    const p = altAzToStereographic({ altDeg: 90, azDeg: 0 });
    expect(p).not.toBeNull();
    if (!p) return;
    expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-6);
  });

  it('follows upward-looking star-chart convention (East LEFT, West RIGHT)', () => {
    const east = altAzToStereographic({ altDeg: 10, azDeg: 90 })!;
    const west = altAzToStereographic({ altDeg: 10, azDeg: 270 })!;
    const north = altAzToStereographic({ altDeg: 10, azDeg: 0 })!;
    expect(east.x).toBeLessThan(0);
    expect(west.x).toBeGreaterThan(0);
    expect(north.y).toBeLessThan(0);
  });
});

describe('Solar System ephemerides', () => {
  it('computes valid Sun, Moon phase, and bright planet coordinates', () => {
    const when = new Date(Date.UTC(2026, 10, 26, 12, 0, 0));
    const sun = sunPosition(when);
    expect(sun.raHours).toBeGreaterThanOrEqual(0);
    expect(sun.raHours).toBeLessThan(24);
    expect(sun.decDeg).toBeGreaterThan(-24);
    expect(sun.decDeg).toBeLessThan(24);

    const moon = moonPosition(when);
    expect(moon.illuminationPct).toBeGreaterThanOrEqual(0);
    expect(moon.illuminationPct).toBeLessThanOrEqual(100);
    expect(moon.phaseName.length).toBeGreaterThan(0);

    const planets = brightPlanets(when);
    expect(planets).toHaveLength(4);
    expect(planets.every((p) => Number.isFinite(p.raHours) && Number.isFinite(p.decDeg))).toBe(true);
  });
});

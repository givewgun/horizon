import { describe, expect, it } from 'vitest';
import { solarTerminatorGeoJson, subsolarPoint, TECTONIC_PLATES_GEOJSON } from '../lib/earthGeo.js';
import { bearingBetween } from '../lib/orbits.js';

describe('earthGeo solar terminator & tectonic plates', () => {
  it('computes a valid subsolar point within realistic tropics bounds', () => {
    const pt = subsolarPoint(new Date('2026-06-21T12:00:00Z'));
    expect(pt.lat).toBeGreaterThan(22);
    expect(pt.lat).toBeLessThan(24.5);
    expect(pt.lon).toBeGreaterThan(-5);
    expect(pt.lon).toBeLessThan(5);
  });

  it('produces valid closed night polygon and terminator line GeoJSON', () => {
    const res = solarTerminatorGeoJson(new Date('2026-11-27T15:00:00Z'));
    expect(res.night.features).toHaveLength(1);
    expect(res.line.features).toHaveLength(1);
    const poly = res.night.features[0]!.geometry;
    expect(poly.type).toBe('Polygon');
    if (poly.type === 'Polygon') {
      const ring = poly.coordinates[0]!;
      expect(ring.length).toBeGreaterThan(100);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
    }
  });

  it('ships major tectonic plate boundaries GeoJSON', () => {
    expect(TECTONIC_PLATES_GEOJSON.features.length).toBeGreaterThanOrEqual(8);
  });
});

describe('bearingBetween orbital heading helper', () => {
  it('returns ~90 deg due east along equator and ~0 deg due north', () => {
    expect(bearingBetween(0, 0, 0, 10)).toBeCloseTo(90, 0);
    expect(bearingBetween(0, 0, 10, 0)).toBeCloseTo(0, 0);
    expect(bearingBetween(10, 0, 0, 0)).toBeCloseTo(180, 0);
  });
});

import { describe, expect, it } from 'vitest';
import {
  compassDir,
  footprintRadiusKm,
  metersBetween,
  nextPasses,
  orbitalPeriodMin,
  propagateAt,
  tleToSatrec,
} from '../lib/orbits.js';
import type { TLE } from '@horizon/shared';

const ISS_TLE: TLE = {
  catnr: 25544,
  name: 'ISS (ZARYA)',
  line1: '1 25544U 98067A   24001.50000000  .00010000  00000-0  18000-3 0  9990',
  line2: '2 25544  51.6400 100.0000 0001000  90.0000 270.0000 15.50000000000000',
  fetchedAt: new Date().toISOString(),
};

describe('orbits.propagateAt', () => {
  it('returns a lat/lon/alt for a valid TLE at its epoch', () => {
    const rec = tleToSatrec(ISS_TLE);
    const pos = propagateAt(rec, new Date(Date.UTC(2024, 0, 1, 12, 0, 0)));
    expect(pos).not.toBeNull();
    if (!pos) return;
    expect(pos.lat).toBeGreaterThan(-52);
    expect(pos.lat).toBeLessThan(52);
    expect(pos.lon).toBeGreaterThan(-180);
    expect(pos.lon).toBeLessThan(180);
    expect(pos.altKm).toBeGreaterThan(300);
    expect(pos.altKm).toBeLessThan(500);
  });

  it('produces continuous motion across a short time step', () => {
    const rec = tleToSatrec(ISS_TLE);
    const t0 = new Date(Date.UTC(2024, 0, 1, 12, 0, 0));
    const t1 = new Date(t0.getTime() + 5_000);
    const a = propagateAt(rec, t0);
    const b = propagateAt(rec, t1);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    if (!a || !b) return;
    const d = metersBetween(a, b) / 1000;
    expect(d).toBeGreaterThan(10);
    expect(d).toBeLessThan(80);
  });
});

describe('orbits derived metrics and bisected pass predictions', () => {
  it('computes ISS orbital period, footprint radius, and compass directions', () => {
    const rec = tleToSatrec(ISS_TLE);
    expect(orbitalPeriodMin(rec)).toBeGreaterThan(90);
    expect(orbitalPeriodMin(rec)).toBeLessThan(96);
    expect(footprintRadiusKm(410)).toBeGreaterThan(2100);
    expect(footprintRadiusKm(410)).toBeLessThan(2400);
    expect(compassDir(0)).toBe('N');
    expect(compassDir(225)).toBe('SW');
  });

  it('finds bisected visible passes with peakTime and durationSec', () => {
    const rec = tleToSatrec(ISS_TLE);
    const passes = nextPasses(
      rec,
      { latitudeDeg: 13.7563, longitudeDeg: 100.5018, heightKm: 0 },
      new Date(Date.UTC(2024, 0, 1, 12, 0, 0)),
      { horizonMs: 48 * 3600_000, stepMs: 30_000, minPeakElevationDeg: 10 },
    );
    expect(passes.length).toBeGreaterThan(0);
    const first = passes[0]!;
    expect(first.maxElevationDeg).toBeGreaterThanOrEqual(10);
    expect(first.durationSec).toBeGreaterThan(60);
    expect(first.peakTime).toBeDefined();
  });

  it('returns ~111km for 1 degree of latitude at the equator', () => {
    const m = metersBetween({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
    expect(m).toBeGreaterThan(110_000);
    expect(m).toBeLessThan(112_000);
  });
});

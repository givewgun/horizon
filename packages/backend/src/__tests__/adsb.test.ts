import { describe, expect, it } from 'vitest';
import { normalizeAirspace } from '../proxy/adsb.js';

describe('ADS-B Airspace normalizer', () => {
  it('normalizes live aircraft, computes distance & bearing, and sorts closest airborne first', () => {
    const out = normalizeAirspace(
      13.7563,
      100.5018,
      100,
      {
        ac: [
          {
            hex: '88512a',
            flight: 'THA329  ',
            r: 'HS-TKA',
            t: 'A21N',
            lat: 14.0,
            lon: 100.6,
            alt_baro: 25275,
            gs: 452.6,
            track: 45.2,
            baro_rate: 1200,
            squawk: '3412',
          },
          {
            hex: '880001',
            flight: 'GND01',
            lat: 13.76,
            lon: 100.51,
            alt_baro: 'ground',
            gs: 12,
            track: 180,
          },
        ],
      },
      'adsb.lol',
    );

    expect(out.total).toBe(2);
    expect(out.source).toBe('adsb.lol');
    // Airborne aircraft sorted ahead of ground traffic
    expect(out.aircraft[0]!.callsign).toBe('THA329');
    expect(out.aircraft[0]!.altitudeFt).toBe(25275);
    expect(out.aircraft[0]!.distanceKm).toBeGreaterThan(20);
    expect(out.aircraft[0]!.distanceKm).toBeLessThan(35);
    expect(out.aircraft[0]!.bearingDeg).toBeGreaterThan(0);
    expect(out.aircraft[0]!.bearingDeg).toBeLessThan(45);
    expect(out.aircraft[1]!.onGround).toBe(true);
  });
});

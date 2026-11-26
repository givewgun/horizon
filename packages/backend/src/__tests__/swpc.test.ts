import { describe, expect, it } from 'vitest';
import {
  classifyFlare,
  computeAuroraLikelihood,
  parseKpFeed,
  parseNoaaScales,
  parseRtswMag,
  parseRtswWind,
} from '../proxy/swpc.js';

describe('SWPC parsers', () => {
  it('parses modern SWPC array-of-objects Kp & forecast feeds', () => {
    const obs = parseKpFeed(
      [
        { time_tag: '2026-11-26T00:00:00', Kp: 4.33 },
        { time_tag: '2026-11-26T03:00:00', Kp: 5.0 },
      ],
      'observed',
    );
    expect(obs).toHaveLength(2);
    expect(obs[1]!.kp).toBe(5);
    expect(obs[1]!.kind).toBe('observed');

    const fcst = parseKpFeed(
      [
        { time_tag: '2026-11-26T06:00:00', kp: 5, observed: 'estimated', noaa_scale: 'G1' },
        { time_tag: '2026-11-26T09:00:00', kp: 3.67, observed: 'predicted', noaa_scale: null },
      ],
      'predicted',
    );
    expect(fcst[0]!.kind).toBe('estimated');
    expect(fcst[0]!.noaaScale).toBe('G1');
    expect(fcst[1]!.kind).toBe('predicted');
  });

  it('parses legacy SWPC array-of-arrays Kp feed', () => {
    const legacy = parseKpFeed(
      [
        ['time_tag', 'kp', 'observed', 'noaa_scale'],
        ['2026-11-26 06:00:00', '5.33', 'predicted', 'G1'],
      ],
      'predicted',
    );
    expect(legacy).toHaveLength(1);
    expect(legacy[0]!.kp).toBeCloseTo(5.33);
    expect(legacy[0]!.noaaScale).toBe('G1');
  });

  it('skips null gaps and prefers active RTSW solar wind & magnetometer rows', () => {
    const wind = parseRtswWind([
      { time_tag: '2026-11-26T14:26:00', active: true, source: 'DSCOVR', proton_speed: null, proton_density: null },
      { time_tag: '2026-11-26T14:25:00', active: false, source: 'ACE', proton_speed: 340, proton_density: 2.8 },
      { time_tag: '2026-11-26T14:24:00', active: true, source: 'DSCOVR', proton_speed: 485.2, proton_density: 6.1 },
    ]);
    expect(wind?.source).toBe('DSCOVR');
    expect(wind?.speedKms).toBeCloseTo(485.2);

    const mag = parseRtswMag([
      { time_tag: '2026-11-26T14:27:00', active: true, source: 'SOLAR1', bt: 5.2, bz_gsm: -4.1 },
    ]);
    expect(mag?.bzNt).toBeCloseTo(-4.1);
    expect(mag?.btNt).toBeCloseTo(5.2);
  });

  it('parses NOAA R/S/G scales and classifies GOES X-ray flares', () => {
    const scales = parseNoaaScales({
      '0': {
        DateStamp: '2026-11-26',
        TimeStamp: '14:29:00',
        R: { Scale: '1', Text: 'minor' },
        S: { Scale: '0', Text: 'none' },
        G: { Scale: '2', Text: 'moderate' },
      },
    });
    expect(scales?.r.scale).toBe(1);
    expect(scales?.g.scale).toBe(2);
    expect(classifyFlare(2.3e-4)).toBe('X2.3');
    expect(classifyFlare(1.5e-5)).toBe('M1.5');
    expect(computeAuroraLikelihood(6, 64, -8)).toBeGreaterThanOrEqual(0.65);
    expect(computeAuroraLikelihood(2, 13.7, 2)).toBe(0);
  });
});

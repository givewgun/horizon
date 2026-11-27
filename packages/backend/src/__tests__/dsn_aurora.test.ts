import { describe, expect, it } from 'vitest';
import { parseDsnXml } from '../proxy/dsn.js';
import { isSdoChannel, normalizeOvation } from '../proxy/aurora.js';

const SAMPLE_DSN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<dsn>
  <station name="gdscc" friendlyName="Goldstone" timeUTC="1732700000000" timeZoneOffset="-28800000"/>
  <dish name="DSS14" azimuthAngle="194.2" elevationAngle="38.5" windSpeed="12.4" isMSPA="false" isArray="false" isDDOR="false" activity="Data Receive">
    <downSignal active="true" signalType="data" dataRate="160" frequency="8420432097" power="-158.4" spacecraft="VGR1"/>
    <upSignal active="false" signalType="none" spacecraft="VGR1"/>
    <target id="31" name="VGR1" uplegRange="24900000000" downlegRange="24900000000" rtlt="166114"/>
  </dish>
  <station name="mdscc" friendlyName="Madrid" timeUTC="1732700000000" timeZoneOffset="3600000"/>
  <dish name="DSS63" azimuthAngle="110.0" elevationAngle="52.0" isMSPA="true" isArray="false" isDDOR="false">
    <downSignal active="true" signalType="data" dataRate="12500000" frequency="25900000000" power="-112.1" spacecraft="JWST"/>
    <target id="170" name="JWST" downlegRange="1500000" rtlt="10.0"/>
  </dish>
  <station name="cdscc" friendlyName="Canberra" timeUTC="1732700000000" timeZoneOffset="39600000"/>
  <timestamp>1732700000000</timestamp>
</dsn>`;

describe('NASA DSN XML parser', () => {
  it('parses complexes, dishes, signals, friendly spacecraft names, and bands', () => {
    const snap = parseDsnXml(SAMPLE_DSN_XML);
    expect(snap.stations).toHaveLength(3);
    expect(snap.activeLinks).toBe(2);
    expect(snap.activeSpacecraft).toContain('Voyager 1');
    expect(snap.activeSpacecraft).toContain('James Webb Space Telescope');

    const goldstone = snap.stations.find((s) => s.id === 'gdscc')!;
    expect(goldstone.dishes).toHaveLength(1);
    const dss14 = goldstone.dishes[0]!;
    expect(dss14.name).toBe('DSS14');
    expect(dss14.targets[0]?.name).toBe('Voyager 1');
    expect(dss14.targets[0]?.rtltSec).toBe(166114);
    expect(dss14.signals[0]?.band).toBe('X-Band');
    expect(dss14.signals[0]?.dataRateBps).toBe(160);

    const madrid = snap.stations.find((s) => s.id === 'mdscc')!;
    expect(madrid.dishes[0]?.signals[0]?.band).toBe('Ka-Band');
  });
});

describe('NOAA OVATION aurora & NASA SDO channel helpers', () => {
  it('filters low-probability cells and normalizes longitudes to [-180, 180]', () => {
    const snap = normalizeOvation({
      'Observation Time': '2026-11-27T15:00:00Z',
      'Forecast Time': '2026-11-27T15:35:00Z',
      coordinates: [
        [0, 68, 4],
        [350, 69, 45],
        [20, -70, 22],
        [21, -70, 15], // odd lon with <40 prob should be downsampled
      ],
    });
    expect(snap.maxProbability).toBe(45);
    expect(snap.points).toHaveLength(2);
    expect(snap.points[0]).toEqual({ lat: 69, lon: -10, probability: 45 });
    expect(snap.points[1]).toEqual({ lat: -70, lon: 20, probability: 22 });
  });

  it('validates allowed SDO channels', () => {
    expect(isSdoChannel('aia171')).toBe(true);
    expect(isSdoChannel('hmi')).toBe(true);
    expect(isSdoChannel('invalid')).toBe(false);
  });
});

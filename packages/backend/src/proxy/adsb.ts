/**
 * Live ADS-B Overhead Airspace proxy (100% key-free).
 *
 * Primary: api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{nm}
 * Failover: opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{nm}
 *
 * Cached for 10 seconds per rounded coordinate + radius so multiple viewers
 * share one live transponder sweep without hammering community ADS-B networks.
 */

import type { Aircraft, AirspaceSnapshot } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

const TTL_MS = 10_000;

interface RawAdsbAircraft {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  baro_rate?: number;
  geom_rate?: number;
  squawk?: string;
  emergency?: string;
}

interface RawAdsbResponse {
  ac?: RawAdsbAircraft[];
  aircraft?: RawAdsbAircraft[];
}

function haversineAndBearing(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
): { distanceKm: number; bearingDeg: number } {
  const rad = Math.PI / 180;
  const lat1 = lat1Deg * rad;
  const lat2 = lat2Deg * rad;
  const dLat = (lat2Deg - lat1Deg) * rad;
  const dLon = (lon2Deg - lon1Deg) * rad;

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const distanceKm = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const bearingDeg = (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;

  return {
    distanceKm: Math.round(distanceKm * 10) / 10,
    bearingDeg: Math.round(bearingDeg),
  };
}

export function normalizeAirspace(
  lat: number,
  lon: number,
  radiusNm: number,
  raw: RawAdsbResponse,
  source: AirspaceSnapshot['source'],
): AirspaceSnapshot {
  const list = Array.isArray(raw.ac) ? raw.ac : Array.isArray(raw.aircraft) ? raw.aircraft : [];
  const aircraft: Aircraft[] = [];

  for (const item of list) {
    if (
      typeof item.hex !== 'string' ||
      typeof item.lat !== 'number' ||
      typeof item.lon !== 'number' ||
      !Number.isFinite(item.lat) ||
      !Number.isFinite(item.lon)
    ) {
      continue;
    }

    const onGround = item.alt_baro === 'ground';
    const altitudeFt = onGround
      ? 0
      : typeof item.alt_baro === 'number' && Number.isFinite(item.alt_baro)
        ? Math.round(item.alt_baro)
        : typeof item.alt_geom === 'number' && Number.isFinite(item.alt_geom)
          ? Math.round(item.alt_geom)
          : 0;

    const callsign = (item.flight ?? '').trim() || item.r?.trim() || item.hex.toUpperCase();
    const { distanceKm, bearingDeg } = haversineAndBearing(lat, lon, item.lat, item.lon);
    const vRate =
      typeof item.baro_rate === 'number' && Number.isFinite(item.baro_rate)
        ? Math.round(item.baro_rate)
        : typeof item.geom_rate === 'number' && Number.isFinite(item.geom_rate)
          ? Math.round(item.geom_rate)
          : undefined;
    const emergency =
      typeof item.emergency === 'string' &&
      item.emergency.length > 0 &&
      item.emergency !== 'none'
        ? item.emergency
        : undefined;

    aircraft.push({
      hex: item.hex.toLowerCase(),
      callsign,
      ...(typeof item.r === 'string' && item.r.trim().length > 0 && { registration: item.r.trim() }),
      ...(typeof item.t === 'string' && item.t.trim().length > 0 && { aircraftType: item.t.trim() }),
      lat: item.lat,
      lon: item.lon,
      altitudeFt,
      onGround,
      groundSpeedKts: typeof item.gs === 'number' && Number.isFinite(item.gs) ? Math.round(item.gs) : 0,
      trackDeg:
        typeof item.track === 'number' && Number.isFinite(item.track)
          ? Math.round(((item.track % 360) + 360) % 360)
          : 0,
      ...(vRate !== undefined && { verticalRateFpm: vRate }),
      ...(typeof item.squawk === 'string' && item.squawk.length > 0 && { squawk: item.squawk }),
      ...(emergency !== undefined && { emergency }),
      distanceKm,
      bearingDeg,
    });
  }

  // Sort closest airborne aircraft first (ground traffic after).
  aircraft.sort((a, b) => {
    if (a.onGround !== b.onGround) return a.onGround ? 1 : -1;
    return a.distanceKm - b.distanceKm;
  });

  return {
    center: { lat, lon },
    radiusNm,
    total: aircraft.length,
    aircraft: aircraft.slice(0, 120),
    source,
    fetchedAt: new Date().toISOString(),
  };
}

function cacheKey(lat: number, lon: number, radiusNm: number): string {
  return `adsb:${lat.toFixed(2)}:${lon.toFixed(2)}:${radiusNm}`;
}

export class AdsbClient {
  private cache = new TtlCache<AirspaceSnapshot>(TTL_MS, 80);

  async nearby(
    lat: number,
    lon: number,
    radiusNm = 100,
  ): Promise<{ data: AirspaceSnapshot; ageMs: number }> {
    const clampedNm = Math.min(250, Math.max(10, Math.round(radiusNm)));
    const key = cacheKey(lat, lon, clampedNm);
    return this.cache.get(key, async () => {
      const latS = lat.toFixed(4);
      const lonS = lon.toFixed(4);
      try {
        const json = (await fetchUpstream(
          `https://api.adsb.lol/v2/lat/${latS}/lon/${lonS}/dist/${clampedNm}`,
          { timeoutMs: 7000 },
        )) as RawAdsbResponse;
        return normalizeAirspace(lat, lon, clampedNm, json, 'adsb.lol');
      } catch {
        const json = (await fetchUpstream(
          `https://opendata.adsb.fi/api/v2/lat/${latS}/lon/${lonS}/dist/${clampedNm}`,
          { timeoutMs: 7000 },
        )) as RawAdsbResponse;
        if (!json || (!Array.isArray(json.ac) && !Array.isArray(json.aircraft))) {
          throw new UpstreamError('ADS-B upstreams unavailable');
        }
        return normalizeAirspace(lat, lon, clampedNm, json, 'adsb.fi');
      }
    });
  }

  lastGood(lat: number, lon: number, radiusNm = 100): { data: AirspaceSnapshot; ageMs: number } | undefined {
    const clampedNm = Math.min(250, Math.max(10, Math.round(radiusNm)));
    return this.cache.lastGood(cacheKey(lat, lon, clampedNm));
  }
}

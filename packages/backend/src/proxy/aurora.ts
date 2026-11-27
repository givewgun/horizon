/**
 * NOAA SWPC OVATION Prime real-time Aurora Borealis / Australis grid proxy
 * + NASA SDO (Solar Dynamics Observatory) live Extreme-UV solar disk proxy.
 * Both feeds are 100% free and key-free.
 */

import type { AuroraOvalSnapshot, AuroraPoint, SdoChannel } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

const OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const AURORA_TTL_MS = 5 * 60_000;
const SDO_TTL_MS = 10 * 60_000;

const SDO_CHANNEL_URLS: Record<SdoChannel, string> = {
  aia171: 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_0171.jpg',
  aia304: 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_0304.jpg',
  aia193: 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_0193.jpg',
  hmi: 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_HMIIC.jpg',
};

interface OvationRaw {
  'Observation Time'?: string;
  'Forecast Time'?: string;
  coordinates?: Array<[number, number, number]>;
}

/**
 * Normalize NOAA OVATION raw 1°x1° grid (65k points) into a compact list of
 * active aurora cells (probability >= 10) downsampled by 2° in longitude so
 * the browser renders a lush, fast 3D aurora oval (~1,500-3,500 points).
 */
export function normalizeOvation(body: unknown): AuroraOvalSnapshot {
  const raw = body as OvationRaw;
  const coords = Array.isArray(raw?.coordinates) ? raw.coordinates : [];
  const points: AuroraPoint[] = [];
  let maxProbability = 0;

  for (const row of coords) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const rawLon = Number(row[0]);
    const lat = Number(row[1]);
    const prob = Number(row[2]);
    if (!Number.isFinite(rawLon) || !Number.isFinite(lat) || !Number.isFinite(prob)) continue;
    if (prob > maxProbability) maxProbability = prob;
    if (prob < 10) continue;
    // Downsample slightly (every 2° lon) to keep payload light while visually dense.
    if (Math.abs(Math.round(rawLon)) % 2 !== 0 && prob < 40) continue;
    const lon = rawLon > 180 ? rawLon - 360 : rawLon;
    points.push({ lat, lon, probability: Math.round(prob) });
  }

  return {
    observationTime: raw?.['Observation Time'] ?? new Date().toISOString(),
    forecastTime: raw?.['Forecast Time'] ?? new Date().toISOString(),
    maxProbability: Math.round(maxProbability),
    points,
    fetchedAt: new Date().toISOString(),
  };
}

export function isSdoChannel(val: string): val is SdoChannel {
  return val === 'aia171' || val === 'aia304' || val === 'aia193' || val === 'hmi';
}

export class AuroraSolarClient {
  private auroraCache = new TtlCache<AuroraOvalSnapshot>(AURORA_TTL_MS, 2);
  private sdoCache = new TtlCache<Buffer>(SDO_TTL_MS, 8);

  async aurora(): Promise<{ data: AuroraOvalSnapshot; ageMs: number }> {
    return this.auroraCache.get('ovation', async () => {
      const json = await fetchUpstream(OVATION_URL, { timeoutMs: 10_000 });
      return normalizeOvation(json);
    });
  }

  lastGoodAurora(): { data: AuroraOvalSnapshot; ageMs: number } | undefined {
    return this.auroraCache.lastGood('ovation');
  }

  async sdoImage(channel: SdoChannel): Promise<{ data: Buffer; ageMs: number }> {
    return this.sdoCache.get(channel, async () => {
      const url = SDO_CHANNEL_URLS[channel];
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 10_000);
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Horizon/1.0 (+https://horizon.givewgun.com)' },
          signal: ac.signal,
        });
        if (!res.ok) {
          throw new UpstreamError(`SDO HTTP ${res.status}`, res.status, url);
        }
        const ab = await res.arrayBuffer();
        return Buffer.from(ab);
      } finally {
        clearTimeout(timer);
      }
    });
  }

  lastGoodSdo(channel: SdoChannel): { data: Buffer; ageMs: number } | undefined {
    return this.sdoCache.lastGood(channel);
  }
}

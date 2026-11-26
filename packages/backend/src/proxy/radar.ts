/**
 * RainViewer global precipitation radar metadata proxy (key-free).
 * Returns the latest host + animated radar frame timestamps so the frontend
 * MapLibre GL Earth map can animate live global storms without CORS issues.
 */

import type { RadarFrame, RadarMeta } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

const TTL_MS = 2 * 60_000;
const RAINVIEWER_URL = 'https://api.rainviewer.com/public/weather-maps.json';

interface RainViewerRaw {
  host?: string;
  radar?: {
    past?: Array<{ time?: number; path?: string }>;
    nowcast?: Array<{ time?: number; path?: string }>;
  };
}

function normalizeFrames(raw: Array<{ time?: number; path?: string }> | undefined): RadarFrame[] {
  if (!Array.isArray(raw)) return [];
  const out: RadarFrame[] = [];
  for (const f of raw) {
    if (typeof f.time === 'number' && typeof f.path === 'string' && f.path.length > 0) {
      out.push({ time: f.time, path: f.path });
    }
  }
  return out;
}

export class RadarClient {
  private cache = new TtlCache<RadarMeta>(TTL_MS, 2);

  async meta(): Promise<{ data: RadarMeta; ageMs: number }> {
    return this.cache.get('rainviewer:meta', async () => {
      const json = (await fetchUpstream(RAINVIEWER_URL, { timeoutMs: 8000 })) as RainViewerRaw;
      const host = typeof json?.host === 'string' ? json.host : 'https://tilecache.rainviewer.com';
      const past = normalizeFrames(json?.radar?.past);
      const nowcast = normalizeFrames(json?.radar?.nowcast);
      if (past.length === 0 && nowcast.length === 0) {
        throw new UpstreamError('rainviewer returned no radar frames');
      }
      return { host, past, nowcast, fetchedAt: new Date().toISOString() };
    });
  }

  lastGood(): { data: RadarMeta; ageMs: number } | undefined {
    return this.cache.lastGood('rainviewer:meta');
  }
}

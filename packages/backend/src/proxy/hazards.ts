/**
 * Planetary Hazards proxy:
 *   1. USGS Earthquake Hazards Program (M2.5+ past 24h GeoJSON, key-free)
 *   2. NASA EONET v3 open natural events (wildfires, storms, volcanoes, sea ice, key-free)
 *
 * Both feeds degrade independently; fails only if both fail with no cached data.
 */

import type { EarthHazards, Earthquake, NaturalEvent } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream } from './http.js';

const TTL_MS = 2 * 60_000;
const USGS_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const EONET_URL = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=35';

interface UsgsFeature {
  id?: string;
  properties?: {
    mag?: number | null;
    place?: string | null;
    time?: number | null;
    tsunami?: number | null;
    alert?: string | null;
    url?: string | null;
  };
  geometry?: {
    coordinates?: [number, number, number?];
  };
}

interface EonetEvent {
  id?: string;
  title?: string;
  link?: string;
  categories?: Array<{ title?: string }>;
  geometry?: Array<{
    date?: string;
    type?: string;
    coordinates?: number[] | number[][][];
    magnitudeValue?: number | null;
    magnitudeUnit?: string | null;
  }>;
}

function parseAlert(v: unknown): Earthquake['alert'] {
  if (v === 'green' || v === 'yellow' || v === 'orange' || v === 'red') return v;
  return undefined;
}

export function normalizeUsgs(body: unknown): Earthquake[] {
  const features = (body as { features?: UsgsFeature[] })?.features;
  if (!Array.isArray(features)) return [];
  const out: Earthquake[] = [];
  for (const f of features) {
    const id = f.id;
    const mag = f.properties?.mag;
    const timeMs = f.properties?.time;
    const coords = f.geometry?.coordinates;
    if (
      !id ||
      typeof mag !== 'number' ||
      !Number.isFinite(mag) ||
      typeof timeMs !== 'number' ||
      !Array.isArray(coords) ||
      coords.length < 2
    ) {
      continue;
    }
    const [lon, lat, depth] = coords;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    const alert = parseAlert(f.properties?.alert);
    out.push({
      id,
      magnitude: Math.round(mag * 10) / 10,
      place: f.properties?.place ?? 'Unknown region',
      time: new Date(timeMs).toISOString(),
      lat,
      lon,
      depthKm: typeof depth === 'number' && Number.isFinite(depth) ? Math.round(depth * 10) / 10 : 0,
      tsunami: f.properties?.tsunami === 1,
      ...(alert !== undefined && { alert }),
      ...(typeof f.properties?.url === 'string' && { url: f.properties.url }),
    });
  }
  out.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
  return out;
}

export function normalizeEonet(body: unknown): NaturalEvent[] {
  const events = (body as { events?: EonetEvent[] })?.events;
  if (!Array.isArray(events)) return [];
  const out: NaturalEvent[] = [];
  for (const e of events) {
    if (!e.id || !e.title || !Array.isArray(e.geometry) || e.geometry.length === 0) continue;
    const latest = e.geometry[e.geometry.length - 1];
    if (!latest?.date || !Array.isArray(latest.coordinates)) continue;
    let lon: number | undefined;
    let lat: number | undefined;
    if (latest.type === 'Point' && typeof latest.coordinates[0] === 'number' && typeof latest.coordinates[1] === 'number') {
      lon = latest.coordinates[0];
      lat = latest.coordinates[1];
    } else if (latest.type === 'Polygon') {
      const ring = (latest.coordinates as number[][][])[0];
      if (Array.isArray(ring) && ring.length > 0 && Array.isArray(ring[0])) {
        lon = ring[0][0];
        lat = ring[0][1];
      }
    }
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    const category = e.categories?.[0]?.title ?? 'Natural Event';
    out.push({
      id: e.id,
      title: e.title,
      category,
      lat,
      lon,
      date: new Date(latest.date).toISOString(),
      ...(typeof latest.magnitudeValue === 'number' && { magnitudeValue: latest.magnitudeValue }),
      ...(typeof latest.magnitudeUnit === 'string' && { magnitudeUnit: latest.magnitudeUnit }),
      ...(typeof e.link === 'string' && { link: e.link }),
    });
  }
  out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return out;
}

export class HazardsClient {
  private cache = new TtlCache<EarthHazards>(TTL_MS, 4);

  async get(): Promise<{ data: EarthHazards; ageMs: number }> {
    return this.cache.get('hazards:global', async () => {
      const [usgsRes, eonetRes] = await Promise.allSettled([
        fetchUpstream(USGS_URL, { timeoutMs: 8000 }),
        fetchUpstream(EONET_URL, { timeoutMs: 9000, headers: { Accept: 'application/json' } }),
      ]);
      const earthquakes = usgsRes.status === 'fulfilled' ? normalizeUsgs(usgsRes.value) : [];
      const events = eonetRes.status === 'fulfilled' ? normalizeEonet(eonetRes.value) : [];
      if (usgsRes.status === 'rejected' && eonetRes.status === 'rejected') {
        throw new Error('both USGS and EONET feeds failed');
      }
      return {
        earthquakes: earthquakes.slice(0, 80),
        events: events.slice(0, 35),
        fetchedAt: new Date().toISOString(),
      };
    });
  }

  lastGood(): { data: EarthHazards; ageMs: number } | undefined {
    return this.cache.lastGood('hazards:global');
  }
}

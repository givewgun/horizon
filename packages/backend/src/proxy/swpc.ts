/**
 * NOAA SWPC: planetary K-index, 3-day forecast, RTSW solar-wind plasma + IMF,
 * GOES X-ray flux, NOAA R/S/G space-weather scales, F10.7 cm solar flux, and
 * live SWPC alerts/watches/warnings.
 *
 * Each sub-feed degrades independently. Global telemetry is cached once under
 * `sw:global`, and latitude-specific `auroraLikelihood` is computed cheaply
 * per request so users across different cities never cause redundant SWPC calls.
 */

import type {
  KpReading,
  NoaaScales,
  SolarWindSnapshot,
  SpaceWeather,
  SpaceWeatherAlert,
  XrayFluxSnapshot,
} from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream } from './http.js';

const TTL_MS = 5 * 60_000;

const KP_URLS = [
  'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
  'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json',
];
const KP_FORECAST_URL =
  'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
const RTSW_WIND_URL = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json';
const RTSW_MAG_URL = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json';
const XRAY_URL = 'https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json';
const SCALES_URL = 'https://services.swpc.noaa.gov/products/noaa-scales.json';
const F107_URL = 'https://services.swpc.noaa.gov/json/f107_cm_flux.json';
const ALERTS_URL = 'https://services.swpc.noaa.gov/products/alerts.json';

type Row = (string | number | null)[];

function parseTime(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

function pickNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function findColumn(header: Row, candidates: string[]): number {
  for (let i = 0; i < header.length; i += 1) {
    const name = String(header[i] ?? '').toLowerCase();
    if (candidates.some((c) => name.includes(c))) return i;
  }
  return -1;
}

function normalizeKind(raw: unknown, fallback: KpReading['kind']): KpReading['kind'] {
  const s = String(raw ?? '').toLowerCase();
  if (s === 'observed' || s === 'estimated' || s === 'predicted') return s;
  return fallback;
}

/** Parse either NOAA array-of-arrays OR modern array-of-objects Kp feeds. */
export function parseKpFeed(body: unknown, defaultKind: KpReading['kind']): KpReading[] {
  if (!Array.isArray(body) || body.length === 0) return [];
  const first = body[0];

  // Legacy array-of-arrays: row 0 = column header.
  if (Array.isArray(first)) {
    if (body.length < 2) return [];
    const header = first as Row;
    const rows = body.slice(1) as Row[];
    const tIdx = findColumn(header, ['time']);
    const kIdx = findColumn(header, ['kp']);
    const obsIdx = findColumn(header, ['observed']);
    const scaleIdx = findColumn(header, ['noaa_scale', 'scale']);
    if (tIdx < 0 || kIdx < 0) return [];
    const out: KpReading[] = [];
    for (const row of rows) {
      const time = parseTime(row[tIdx]);
      const kp = pickNumber(row[kIdx]);
      if (!time || kp === null) continue;
      const scaleRaw = scaleIdx >= 0 ? row[scaleIdx] : null;
      const noaaScale = typeof scaleRaw === 'string' && scaleRaw.length > 0 ? scaleRaw : undefined;
      out.push({
        time,
        kp,
        kind: obsIdx >= 0 ? normalizeKind(row[obsIdx], defaultKind) : defaultKind,
        ...(noaaScale !== undefined && { noaaScale }),
      });
    }
    return out;
  }

  // Modern array-of-objects (SWPC v2 format): { time_tag, Kp | kp | estimated_kp | kp_index, observed?, noaa_scale? }
  const out: KpReading[] = [];
  for (const item of body as Array<Record<string, unknown>>) {
    if (!item || typeof item !== 'object') continue;
    const time = parseTime(item.time_tag ?? item.time);
    const kp = pickNumber(item.Kp ?? item.estimated_kp ?? item.kp ?? item.kp_index);
    if (!time || kp === null) continue;
    const noaaScale =
      typeof item.noaa_scale === 'string' && item.noaa_scale.length > 0
        ? item.noaa_scale
        : undefined;
    out.push({
      time,
      kp,
      kind: normalizeKind(item.observed, defaultKind),
      ...(noaaScale !== undefined && { noaaScale }),
    });
  }
  return out;
}

async function fetchKpObserved(): Promise<KpReading[]> {
  for (let i = 0; i < KP_URLS.length; i += 1) {
    const url = KP_URLS[i]!;
    const fallbackKind: KpReading['kind'] = i === 0 ? 'observed' : 'estimated';
    try {
      const body = await fetchUpstream(url);
      const parsed = parseKpFeed(body, fallbackKind);
      if (parsed.length > 0) return parsed;
    } catch {
      // try next mirror
    }
  }
  return [];
}

/**
 * Parse NOAA RTSW 1-minute solar wind JSON (newest-first array of objects).
 * Prefers `active: true` readings with non-null speed & density, falling back
 * to the newest valid reading from any source (ACE / DSCOVR / SOLAR1).
 */
export function parseRtswWind(body: unknown): Omit<SolarWindSnapshot, 'bzNt' | 'btNt'> | null {
  if (!Array.isArray(body) || body.length === 0) return null;
  const rows = body as Array<Record<string, unknown>>;

  const pick = (requireActive: boolean): Omit<SolarWindSnapshot, 'bzNt' | 'btNt'> | null => {
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      if (requireActive && r.active !== true) continue;
      const time = parseTime(r.time_tag);
      const speed = pickNumber(r.proton_speed);
      const density = pickNumber(r.proton_density);
      if (!time || speed === null || density === null) continue;
      const temp = pickNumber(r.proton_temperature);
      const source = typeof r.source === 'string' && r.source.length > 0 ? r.source : undefined;
      return {
        time,
        speedKms: speed,
        densityPcc: density,
        ...(temp !== null && { temperatureK: temp }),
        ...(source !== undefined && { source }),
      };
    }
    return null;
  };

  return pick(true) ?? pick(false);
}

/**
 * Parse NOAA RTSW 1-minute magnetometer JSON (newest-first array of objects).
 */
export function parseRtswMag(body: unknown): { bzNt: number; btNt?: number; time: string; source?: string } | null {
  if (!Array.isArray(body) || body.length === 0) return null;
  const rows = body as Array<Record<string, unknown>>;

  const pick = (requireActive: boolean): { bzNt: number; btNt?: number; time: string; source?: string } | null => {
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      if (requireActive && r.active !== true) continue;
      const time = parseTime(r.time_tag);
      const bz = pickNumber(r.bz_gsm ?? r.bz_gse);
      if (!time || bz === null) continue;
      const bt = pickNumber(r.bt);
      const source = typeof r.source === 'string' && r.source.length > 0 ? r.source : undefined;
      return {
        bzNt: bz,
        ...(bt !== null && { btNt: bt }),
        time,
        ...(source !== undefined && { source }),
      };
    }
    return null;
  };

  return pick(true) ?? pick(false);
}

export function classifyFlare(longWm2: number): string {
  if (!Number.isFinite(longWm2) || longWm2 <= 0) return 'A';
  const tiers: Array<[string, number]> = [
    ['X', 1e-4],
    ['M', 1e-5],
    ['C', 1e-6],
    ['B', 1e-7],
    ['A', 1e-8],
  ];
  for (const [letter, threshold] of tiers) {
    if (longWm2 >= threshold) {
      const scaled = longWm2 / threshold;
      return `${letter}${scaled.toFixed(scaled >= 10 ? 0 : 1)}`;
    }
  }
  return 'A';
}

async function fetchXray(): Promise<XrayFluxSnapshot | null> {
  try {
    const body = (await fetchUpstream(XRAY_URL)) as Array<Record<string, unknown>>;
    if (!Array.isArray(body) || body.length === 0) return null;
    let shortWm2 = NaN;
    let longWm2 = NaN;
    let time = '';
    for (let i = body.length - 1; i >= 0 && (Number.isNaN(shortWm2) || Number.isNaN(longWm2)); i -= 1) {
      const row = body[i];
      if (!row) continue;
      const energy = String(row.energy ?? '').toLowerCase();
      const flux = pickNumber(row.flux);
      if (flux === null) continue;
      const t = parseTime(row.time_tag);
      if (t && !time) time = t;
      if (Number.isNaN(shortWm2) && energy.includes('0.05')) shortWm2 = flux;
      if (Number.isNaN(longWm2) && energy.includes('0.1-0.8')) longWm2 = flux;
    }
    if (!time || Number.isNaN(longWm2)) return null;
    return {
      time,
      shortWm2: Number.isNaN(shortWm2) ? 0 : shortWm2,
      longWm2,
      flareClass: classifyFlare(longWm2),
    };
  } catch {
    return null;
  }
}

export function parseNoaaScales(body: unknown): NoaaScales | null {
  if (!body || typeof body !== 'object') return null;
  const entry = (body as Record<string, Record<string, unknown>>)['0'];
  if (!entry || typeof entry !== 'object') return null;
  const readLevel = (k: 'R' | 'S' | 'G'): { scale: number; text: string } => {
    const v = entry[k] as Record<string, unknown> | undefined;
    const scale = pickNumber(v?.Scale) ?? 0;
    const text = typeof v?.Text === 'string' ? v.Text : 'none';
    return { scale, text };
  };
  const dateStamp = typeof entry.DateStamp === 'string' ? entry.DateStamp : '';
  const timeStamp = typeof entry.TimeStamp === 'string' ? entry.TimeStamp : '';
  const updatedAt = dateStamp && timeStamp ? parseTime(`${dateStamp}T${timeStamp}Z`) ?? undefined : undefined;
  return {
    r: readLevel('R'),
    s: readLevel('S'),
    g: readLevel('G'),
    ...(updatedAt !== undefined && { updatedAt }),
  };
}

async function fetchF107(): Promise<number | null> {
  try {
    const body = (await fetchUpstream(F107_URL)) as Array<Record<string, unknown>>;
    if (!Array.isArray(body) || body.length === 0) return null;
    for (const row of body) {
      const flux = pickNumber(row?.flux);
      if (flux !== null && flux > 0) return Math.round(flux * 10) / 10;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchAlerts(): Promise<SpaceWeatherAlert[]> {
  try {
    const body = (await fetchUpstream(ALERTS_URL)) as Array<Record<string, unknown>>;
    if (!Array.isArray(body)) return [];
    const out: SpaceWeatherAlert[] = [];
    for (const item of body.slice(0, 8)) {
      const msg = String(item?.message ?? '');
      const issuedAt = parseTime(item?.issue_datetime);
      if (!msg || !issuedAt) continue;
      const lines = msg
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      const headline =
        lines.find((l) => /^(WATCH|WARNING|ALERT|SUMMARY|EXTENDED WARNING):/i.test(l)) ??
        lines[3] ??
        lines[0] ??
        'SWPC Advisory';
      const upper = headline.toUpperCase();
      const category: SpaceWeatherAlert['category'] = upper.includes('WARNING')
        ? 'WARNING'
        : upper.includes('ALERT')
          ? 'ALERT'
          : upper.includes('WATCH')
            ? 'WATCH'
            : 'SUMMARY';
      out.push({
        id: `${String(item?.product_id ?? 'swpc')}-${issuedAt}`,
        issuedAt,
        summary: headline.replace(/^(WATCH|WARNING|ALERT|SUMMARY|EXTENDED WARNING):\s*/i, ''),
        category,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function computeAuroraLikelihood(
  kp: number,
  latAbs: number,
  bz: number | null | undefined,
): number {
  const bzBonus = bz !== null && bz !== undefined && bz < -3 ? 4 : bz !== null && bz !== undefined && bz < 0 ? 2 : 0;
  const boundary = Math.max(38, 67 - kp * 2.2 - bzBonus);
  if (latAbs >= boundary + 5) return 0.9;
  if (latAbs >= boundary) return 0.65;
  if (latAbs >= boundary - 5) return 0.3;
  if (latAbs >= boundary - 10) return 0.1;
  return 0;
}

type GlobalSpaceWeather = Omit<SpaceWeather, 'auroraLikelihood'>;

export class SwpcClient {
  private cache = new TtlCache<GlobalSpaceWeather>(TTL_MS, 4);

  private withAurora(data: GlobalSpaceWeather, latitude: number): SpaceWeather {
    return {
      ...data,
      auroraLikelihood: computeAuroraLikelihood(
        data.current.kp,
        Math.abs(latitude),
        data.solarWind?.bzNt ?? null,
      ),
    };
  }

  async get(latitude = 13.7563): Promise<{ data: SpaceWeather; ageMs: number }> {
    const res = await this.cache.get('sw:global', async () => {
      const [observed, fcstJson, windJson, magJson, xray, scalesJson, f107, alerts] =
        await Promise.all([
          fetchKpObserved(),
          fetchUpstream(KP_FORECAST_URL).catch(() => [] as unknown),
          fetchUpstream(RTSW_WIND_URL).catch(() => [] as unknown),
          fetchUpstream(RTSW_MAG_URL).catch(() => [] as unknown),
          fetchXray(),
          fetchUpstream(SCALES_URL).catch(() => null as unknown),
          fetchF107(),
          fetchAlerts(),
        ]);

      const forecastAll = parseKpFeed(fcstJson, 'predicted');
      let latestNonPredicted: KpReading | undefined;
      for (let i = forecastAll.length - 1; i >= 0; i -= 1) {
        if (forecastAll[i]!.kind !== 'predicted') {
          latestNonPredicted = forecastAll[i];
          break;
        }
      }
      const current = observed.at(-1) ?? latestNonPredicted ?? forecastAll[0];
      if (!current) throw new Error('swpc: no Kp readings available');

      const nowMs = Date.now();
      const future = forecastAll.filter((r) => new Date(r.time).getTime() > nowMs);
      const recentKp = observed.slice(-12);

      const plasma = parseRtswWind(windJson);
      const mag = parseRtswMag(magJson);
      const wind: SolarWindSnapshot | undefined =
        plasma !== null
          ? {
              ...plasma,
              bzNt: mag?.bzNt ?? 0,
              ...(mag?.btNt !== undefined && { btNt: mag.btNt }),
            }
          : mag !== null
            ? {
                time: mag.time,
                speedKms: 0,
                densityPcc: 0,
                bzNt: mag.bzNt,
                ...(mag.btNt !== undefined && { btNt: mag.btNt }),
                ...(mag.source !== undefined && { source: mag.source }),
              }
            : undefined;

      const noaaScales = parseNoaaScales(scalesJson);

      return {
        current,
        forecast: future.slice(0, 24),
        ...(recentKp.length > 0 && { recentKp }),
        ...(wind !== undefined && { solarWind: wind }),
        ...(xray !== null && { xray }),
        ...(noaaScales !== null && { noaaScales }),
        ...(f107 !== null && { f107Flux: f107 }),
        ...(alerts.length > 0 && { alerts }),
        fetchedAt: new Date().toISOString(),
      };
    });

    return { data: this.withAurora(res.data, latitude), ageMs: res.ageMs };
  }

  lastGood(latitude = 13.7563): { data: SpaceWeather; ageMs: number } | undefined {
    const cached = this.cache.lastGood('sw:global');
    if (!cached) return undefined;
    return { data: this.withAurora(cached.data, latitude), ageMs: cached.ageMs };
  }
}

/**
 * Open-Meteo weather + Air Quality proxy (free, no API key).
 * 10 min cache. Normalizes to shared Forecast type with true UTC timestamps
 * and a forward-looking 24-hour window starting from current local time.
 */

import type {
  AirQualitySnapshot,
  CurrentWeather,
  DailyForecastPoint,
  Forecast,
  HourlyForecastPoint,
} from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

const FORECAST_TTL_MS = 10 * 60 * 1000;

export interface OpenMeteoCurrentWeather {
  temperature_2m?: number;
  apparent_temperature?: number;
  relative_humidity_2m?: number;
  surface_pressure?: number;
  cloud_cover?: number;
  weather_code?: number;
  wind_speed_10m?: number;
  wind_direction_10m?: number;
  is_day?: number;
  time?: string;
}

export interface OpenMeteoHourly {
  time?: string[];
  temperature_2m?: number[];
  precipitation_probability?: number[];
  weather_code?: number[];
  wind_speed_10m?: number[];
}

export interface OpenMeteoDaily {
  time?: string[];
  weather_code?: number[];
  temperature_2m_max?: number[];
  temperature_2m_min?: number[];
  precipitation_probability_max?: number[];
  uv_index_max?: number[];
  sunrise?: string[];
  sunset?: string[];
}

export interface OpenMeteoResponse {
  latitude?: number;
  longitude?: number;
  timezone?: string;
  utc_offset_seconds?: number;
  current?: OpenMeteoCurrentWeather;
  hourly?: OpenMeteoHourly;
  daily?: OpenMeteoDaily;
}

interface OpenMeteoAirQualityResponse {
  current?: {
    us_aqi?: number;
    pm2_5?: number;
    pm10?: number;
    uv_index?: number;
  };
}

/**
 * Convert an Open-Meteo local naive ISO string (e.g. "2026-11-26T14:00") into a
 * true UTC ISO-8601 string using `utc_offset_seconds`. If the string already
 * carries an explicit timezone offset or "Z", parse as-is.
 */
export function localIsoToUtc(raw: string, utcOffsetSeconds: number): string {
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? raw : d.toISOString();
  }
  // Treat naive string as UTC components, then subtract utc_offset_seconds to get true UTC.
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return raw;
  const [, y, mo, da, h, mi, s] = m;
  const ms =
    Date.UTC(Number(y), Number(mo) - 1, Number(da), Number(h), Number(mi), Number(s ?? 0)) -
    utcOffsetSeconds * 1000;
  return new Date(ms).toISOString();
}

export function normalizeForecast(
  lat: number,
  lon: number,
  src: OpenMeteoResponse,
  airQuality?: AirQualitySnapshot,
): Forecast {
  const now = new Date().toISOString();
  const offset = typeof src.utc_offset_seconds === 'number' ? src.utc_offset_seconds : 0;
  const current = src.current ?? {};
  const hourly = src.hourly ?? {};
  const daily = src.daily ?? {};

  const currentAtUtc =
    typeof current.time === 'string' ? localIsoToUtc(current.time, offset) : now;
  const currentMs = new Date(currentAtUtc).getTime();

  const currentWeather: CurrentWeather = {
    temperatureC: typeof current.temperature_2m === 'number' ? current.temperature_2m : 0,
    ...(typeof current.apparent_temperature === 'number' && {
      apparentTemperatureC: current.apparent_temperature,
    }),
    ...(typeof current.relative_humidity_2m === 'number' && {
      humidityPct: current.relative_humidity_2m,
    }),
    ...(typeof current.surface_pressure === 'number' && {
      pressureHpa: current.surface_pressure,
    }),
    ...(typeof current.cloud_cover === 'number' && {
      cloudCoverPct: current.cloud_cover,
    }),
    windKph: typeof current.wind_speed_10m === 'number' ? current.wind_speed_10m : 0,
    ...(typeof current.wind_direction_10m === 'number' && {
      windDirectionDeg: current.wind_direction_10m,
    }),
    ...(typeof current.is_day === 'number' && { isDay: current.is_day === 1 }),
    weatherCode: typeof current.weather_code === 'number' ? current.weather_code : 0,
    at: currentAtUtc,
  };

  // Pick the NEXT 24 hours starting at the current hour (not midnight 00:00 of today).
  const hourlyPoints: HourlyForecastPoint[] = [];
  if (Array.isArray(hourly.time) && Array.isArray(hourly.temperature_2m)) {
    const maxLen = Math.min(hourly.time.length, hourly.temperature_2m.length);
    const cutoffMs = Number.isFinite(currentMs) ? currentMs - 59 * 60_000 : -Infinity;
    let startIdx = 0;
    for (let i = 0; i < maxLen; i += 1) {
      const t = hourly.time[i];
      if (typeof t === 'string') {
        const ms = new Date(localIsoToUtc(t, offset)).getTime();
        if (ms >= cutoffMs) {
          startIdx = i;
          break;
        }
      }
    }
    for (let i = startIdx; i < maxLen && hourlyPoints.length < 24; i += 1) {
      const rawAt = hourly.time[i];
      const temp = hourly.temperature_2m[i];
      const precip = hourly.precipitation_probability?.[i] ?? 0;
      const wCode = hourly.weather_code?.[i];
      const wind = hourly.wind_speed_10m?.[i];
      if (typeof rawAt === 'string' && typeof temp === 'number') {
        hourlyPoints.push({
          at: localIsoToUtc(rawAt, offset),
          temperatureC: temp,
          precipProbability: typeof precip === 'number' ? precip : 0,
          ...(typeof wCode === 'number' && { weatherCode: wCode }),
          ...(typeof wind === 'number' && { windKph: wind }),
        });
      }
    }
  }

  const dailyPoints: DailyForecastPoint[] = [];
  if (Array.isArray(daily.time) && Array.isArray(daily.weather_code)) {
    const maxLen = Math.min(daily.time.length, daily.weather_code.length);
    for (let i = 0; i < maxLen && dailyPoints.length < 7; i += 1) {
      const date = daily.time[i];
      const code = daily.weather_code[i];
      const tMax = daily.temperature_2m_max?.[i];
      const tMin = daily.temperature_2m_min?.[i];
      const pMax = daily.precipitation_probability_max?.[i];
      const uvMax = daily.uv_index_max?.[i];
      const sr = daily.sunrise?.[i];
      const ss = daily.sunset?.[i];
      if (typeof date === 'string' && typeof code === 'number') {
        dailyPoints.push({
          date,
          weatherCode: code,
          tMaxC: typeof tMax === 'number' ? tMax : 0,
          tMinC: typeof tMin === 'number' ? tMin : 0,
          ...(typeof pMax === 'number' && { precipProbabilityMax: pMax }),
          ...(typeof uvMax === 'number' && { uvIndexMax: uvMax }),
          ...(typeof sr === 'string' && { sunrise: localIsoToUtc(sr, offset) }),
          ...(typeof ss === 'string' && { sunset: localIsoToUtc(ss, offset) }),
        });
      }
    }
  }

  return {
    location: { lat, lon },
    current: currentWeather,
    hourly: hourlyPoints,
    daily: dailyPoints,
    ...(airQuality !== undefined && { airQuality }),
    ...(typeof src.timezone === 'string' && { timezone: src.timezone }),
    utcOffsetSeconds: offset,
    fetchedAt: now,
  };
}

function cacheKey(lat: number, lon: number): string {
  return `forecast:${lat.toFixed(2)}:${lon.toFixed(2)}`;
}

export class OpenMeteoClient {
  private cache = new TtlCache<Forecast>(FORECAST_TTL_MS, 250);
  private base = 'https://api.open-meteo.com/v1';
  private aqBase = 'https://air-quality-api.open-meteo.com/v1';

  private async fetchAirQuality(lat: number, lon: number): Promise<AirQualitySnapshot | undefined> {
    try {
      const url = new URL(`${this.aqBase}/air-quality`);
      url.searchParams.set('latitude', lat.toFixed(4));
      url.searchParams.set('longitude', lon.toFixed(4));
      url.searchParams.set('current', 'us_aqi,pm2_5,pm10,uv_index');
      const json = (await fetchUpstream(url.toString(), { timeoutMs: 5000 })) as OpenMeteoAirQualityResponse;
      const cur = json?.current;
      if (!cur || typeof cur.us_aqi !== 'number') return undefined;
      return {
        usAqi: Math.round(cur.us_aqi),
        pm25: typeof cur.pm2_5 === 'number' ? Math.round(cur.pm2_5 * 10) / 10 : 0,
        pm10: typeof cur.pm10 === 'number' ? Math.round(cur.pm10 * 10) / 10 : 0,
        ...(typeof cur.uv_index === 'number' && { uvIndex: Math.round(cur.uv_index * 10) / 10 }),
      };
    } catch {
      return undefined;
    }
  }

  async forecast(
    lat: number,
    lon: number,
  ): Promise<{ data: Forecast; ageMs: number }> {
    const key = cacheKey(lat, lon);
    return this.cache.get(key, async () => {
      const url = new URL(`${this.base}/forecast`);
      url.searchParams.set('latitude', lat.toFixed(4));
      url.searchParams.set('longitude', lon.toFixed(4));
      url.searchParams.set(
        'current',
        'temperature_2m,apparent_temperature,relative_humidity_2m,surface_pressure,cloud_cover,weather_code,wind_speed_10m,wind_direction_10m,is_day',
      );
      url.searchParams.set(
        'hourly',
        'temperature_2m,precipitation_probability,weather_code,wind_speed_10m',
      );
      url.searchParams.set(
        'daily',
        'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset',
      );
      url.searchParams.set('timezone', 'auto');

      const [json, aq] = await Promise.all([
        fetchUpstream(url.toString()) as Promise<OpenMeteoResponse>,
        this.fetchAirQuality(lat, lon),
      ]);
      if (
        typeof json.latitude !== 'number' ||
        typeof json.longitude !== 'number'
      ) {
        throw new UpstreamError('invalid Open-Meteo response');
      }
      return normalizeForecast(json.latitude, json.longitude, json, aq);
    });
  }

  lastGood(lat: number, lon: number): { data: Forecast; ageMs: number } | undefined {
    return this.cache.lastGood(cacheKey(lat, lon));
  }
}

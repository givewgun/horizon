/**
 * SpaceX Command Center aggregator.
 *
 * Combines:
 *   1. LL2 SpaceX upcoming & previous launches (booster serials, flight numbers,
 *      drone ship / RTLS / tower catch recovery zones, cadence analytics)
 *   2. LL2 Starship Dashboard (active Super Heavy boosters & Ships, Starbase
 *      24/7 live YouTube pad cameras, road closures & FAA/Starbase notices)
 *   3. Open-Meteo real-time launch commit weather evaluation across all 4
 *      SpaceX launch complexes (Starbase TX, LC-39A FL, SLC-40 FL, SLC-4E CA)
 */

import type {
  BoosterSummary,
  Launch,
  PadWeatherVerdict,
  SpaceXDashboard,
  SpaceXNotice,
  SpaceXPadWeather,
  SpaceXStats,
  SpaceXStream,
  StarshipVehicle,
} from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream } from './http.js';
import { normalizeLaunch, type LL2Client, type LL2StarshipDashboardRaw } from './ll2.js';
import type { YouTubeLiveClient } from './youtube.js';

const DASHBOARD_TTL_MS = 10 * 60_000;

interface SpaceXPadSpec {
  id: SpaceXPadWeather['id'];
  name: string;
  site: string;
  role: string;
  lat: number;
  lon: number;
}

export const SPACEX_PADS: readonly SpaceXPadSpec[] = [
  {
    id: 'starbase',
    name: 'Starbase OLM-A / B',
    site: 'Boca Chica, TX',
    role: 'Starship / Super Heavy',
    lat: 25.9972,
    lon: -97.1566,
  },
  {
    id: 'lc39a',
    name: 'LC-39A',
    site: 'Kennedy Space Center, FL',
    role: 'Crew Dragon · Falcon Heavy · Starship',
    lat: 28.6084,
    lon: -80.6043,
  },
  {
    id: 'slc40',
    name: 'SLC-40',
    site: 'Cape Canaveral SFS, FL',
    role: 'Falcon 9 East Coast',
    lat: 28.5618,
    lon: -80.5772,
  },
  {
    id: 'slc4e',
    name: 'SLC-4E',
    site: 'Vandenberg SFB, CA',
    role: 'Falcon 9 Polar / Starlink West',
    lat: 34.6321,
    lon: -120.6106,
  },
];

interface PadMeteoResponse {
  current?: {
    time?: string;
    temperature_2m?: number;
    wind_speed_10m?: number;
    wind_gusts_10m?: number;
    wind_direction_10m?: number;
    cloud_cover?: number;
    weather_code?: number;
  };
  hourly?: {
    precipitation_probability?: number[];
  };
}

/**
 * Evaluate real-world simplified SpaceX Launch Weather Commit Criteria:
 *   - NO-GO: thunderstorm (WMO 95-99), heavy rain/hail (65/67/82), wind >= 46 km/h, gusts >= 58 km/h
 *   - CAUTION: wind >= 32 km/h, gusts >= 42 km/h, precip >= 50%, overcast >= 85%, or drizzle/rain
 *   - GO: clear of violations
 */
export function evaluatePadWeather(
  spec: SpaceXPadSpec,
  reading: {
    temperatureC: number;
    windKph: number;
    windGustKph: number;
    windDirectionDeg: number;
    cloudCoverPct: number;
    precipProbability: number;
    weatherCode: number;
    updatedAt: string;
  },
): SpaceXPadWeather {
  const reasons: string[] = [];
  let verdict: PadWeatherVerdict = 'GO';

  const setLevel = (level: PadWeatherVerdict, reason: string): void => {
    reasons.push(reason);
    if (level === 'NO-GO' || verdict === 'GO') {
      verdict = level;
    }
  };

  if (reading.weatherCode >= 95) {
    setLevel('NO-GO', 'Lightning / thunderstorm activity in range');
  } else if ([65, 67, 82].includes(reading.weatherCode)) {
    setLevel('NO-GO', 'Heavy precipitation cell overhead');
  } else if (reading.weatherCode >= 51) {
    setLevel('CAUTION', 'Active precipitation / thick cloud layer');
  }

  if (reading.windKph >= 46) {
    setLevel('NO-GO', `Surface winds ${reading.windKph.toFixed(0)} km/h exceed limit`);
  } else if (reading.windKph >= 32) {
    setLevel('CAUTION', `Elevated surface winds (${reading.windKph.toFixed(0)} km/h)`);
  }

  if (reading.windGustKph >= 58) {
    setLevel('NO-GO', `Wind gusts ${reading.windGustKph.toFixed(0)} km/h exceed limit`);
  } else if (reading.windGustKph >= 42) {
    setLevel('CAUTION', `Wind gusts ${reading.windGustKph.toFixed(0)} km/h`);
  }

  if (reading.precipProbability >= 60) {
    setLevel('CAUTION', `Precip probability ${reading.precipProbability}%`);
  }

  if (reading.cloudCoverPct >= 90 && verdict === 'GO') {
    setLevel('CAUTION', `Thick cloud deck (${reading.cloudCoverPct}% cover)`);
  }

  if (reasons.length === 0) {
    reasons.push('All surface weather commit criteria green');
  }

  return {
    ...spec,
    ...reading,
    verdict,
    reasons,
  };
}

function classifyVehicle(serial: string, rocketName: string): BoosterSummary['vehicleType'] {
  if (/^booster/i.test(serial) || /starship/i.test(rocketName)) return 'Super Heavy';
  if (/heavy/i.test(rocketName)) return 'Falcon Heavy';
  return 'Falcon 9';
}

export function buildBoosterFleet(upcoming: Launch[], recent: Launch[]): BoosterSummary[] {
  const map = new Map<string, BoosterSummary>();

  // Recent launches (newest first in LL2 previous feed) establish last flight + landing result.
  for (const launch of recent) {
    for (const st of launch.stages ?? []) {
      if (!st.serial) continue;
      const existing = map.get(st.serial);
      const flight = st.flightNumber ?? 1;
      if (!existing) {
        map.set(st.serial, {
          serial: st.serial,
          vehicleType: classifyVehicle(st.serial, launch.rocket.name),
          maxFlight: flight,
          lastMission: launch.name,
          lastLaunchAt: launch.net,
          ...(st.landingLocation !== undefined && { lastLandingZone: st.landingLocation }),
          ...(st.landingType !== undefined && { lastLandingType: st.landingType }),
          ...(st.landingSuccess !== undefined && { lastLandingSuccess: st.landingSuccess }),
        });
      } else if (flight > existing.maxFlight) {
        existing.maxFlight = flight;
      }
    }
  }

  // Upcoming launches attach next scheduled flight & recovery target.
  for (const launch of upcoming) {
    for (const st of launch.stages ?? []) {
      if (!st.serial) continue;
      const existing = map.get(st.serial);
      const flight = st.flightNumber ?? 1;
      if (!existing) {
        map.set(st.serial, {
          serial: st.serial,
          vehicleType: classifyVehicle(st.serial, launch.rocket.name),
          maxFlight: Math.max(0, flight - 1),
          upcomingMission: launch.name,
          upcomingNet: launch.net,
          ...(st.landingLocation !== undefined && { upcomingLandingZone: st.landingLocation }),
        });
      } else {
        if (!existing.upcomingNet) {
          existing.upcomingMission = launch.name;
          existing.upcomingNet = launch.net;
          if (st.landingLocation !== undefined) {
            existing.upcomingLandingZone = st.landingLocation;
          }
        }
        if (flight - 1 > existing.maxFlight) {
          existing.maxFlight = flight - 1;
        }
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => b.maxFlight - a.maxFlight);
}

export function computeSpaceXStats(
  recent: Launch[],
  boosters: BoosterSummary[],
  nowMs = Date.now(),
): SpaceXStats {
  const cutoff30d = nowMs - 30 * 86_400_000;
  const last30d = recent.filter((l) => {
    const t = new Date(l.net).getTime();
    return Number.isFinite(t) && t >= cutoff30d && t <= nowMs;
  });

  let avgDaysBetweenLaunches: number | undefined;
  if (recent.length >= 2) {
    const times = recent
      .map((l) => new Date(l.net).getTime())
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => b - a);
    if (times.length >= 2) {
      const spanDays = (times[0]! - times[times.length - 1]!) / 86_400_000;
      if (spanDays > 0) {
        avgDaysBetweenLaunches = Math.round((spanDays / (times.length - 1)) * 10) / 10;
      }
    }
  }

  let attempts = 0;
  let successes = 0;
  const landingZoneCounts: Record<string, number> = {};

  for (const launch of recent) {
    for (const st of launch.stages ?? []) {
      if (st.landingLocation) {
        landingZoneCounts[st.landingLocation] = (landingZoneCounts[st.landingLocation] ?? 0) + 1;
      }
      if (st.landingAttempt && typeof st.landingSuccess === 'boolean') {
        attempts += 1;
        if (st.landingSuccess) successes += 1;
      }
    }
  }

  const leader = boosters[0];

  return {
    launchesLast30d: last30d.length,
    ...(avgDaysBetweenLaunches !== undefined && { avgDaysBetweenLaunches }),
    recentLandingSuccesses: successes,
    recentLandingAttempts: attempts,
    ...(attempts > 0 && {
      recentLandingSuccessRatePct: Math.round((successes / attempts) * 1000) / 10,
    }),
    ...(leader && {
      fleetHighFlightSerial: leader.serial,
      fleetHighFlightCount: leader.maxFlight,
    }),
    landingZoneCounts,
  };
}

function extractYoutubeId(url: string): string | undefined {
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|live\/|embed\/))([\w-]{11})/);
  return m?.[1];
}

function normalizeStarship(raw: LL2StarshipDashboardRaw | null): SpaceXDashboard['starship'] {
  if (!raw) {
    return { upcoming: [], previous: [], vehicles: [], streams: [], notices: [] };
  }
  const upcoming = (raw.upcoming?.launches ?? []).map(normalizeLaunch);
  const previous = (raw.previous?.launches ?? []).map(normalizeLaunch).reverse();

  const statusName = (s: { name?: string } | string | undefined): string =>
    typeof s === 'string' ? s : s?.name ?? 'Unknown';

  const isRetired = (st: string): boolean =>
    /scrapped|destroyed|expended|retired|lost/i.test(st);

  const vehicles: StarshipVehicle[] = [];
  for (const v of raw.vehicles ?? []) {
    if (!v.serial_number || /^unknown/i.test(v.serial_number)) continue;
    const st = statusName(v.status);
    if (isRetired(st)) continue;
    vehicles.push({
      serial: v.serial_number,
      kind: 'Booster',
      status: st,
      ...(typeof v.flights === 'number' && { flights: v.flights }),
      ...(typeof v.details === 'string' && v.details.length > 0 && { details: v.details }),
    });
  }
  for (const o of raw.orbiters ?? []) {
    if (!o.serial_number || /^unknown/i.test(o.serial_number)) continue;
    const st = statusName(o.status);
    if (isRetired(st)) continue;
    vehicles.push({
      serial: o.serial_number,
      kind: 'Ship',
      status: st,
      ...(typeof o.flights === 'number' && { flights: o.flights }),
      ...(typeof o.details === 'string' && o.details.length > 0 && { details: o.details }),
    });
  }

  const streams: SpaceXStream[] = [];
  for (const s of raw.live_streams ?? []) {
    if (!s.url || !s.title) continue;
    const videoId = extractYoutubeId(s.url);
    streams.push({
      title: s.title,
      url: s.url,
      ...(videoId !== undefined && { videoId }),
    });
  }

  const notices: SpaceXNotice[] = [];
  for (const c of raw.road_closures ?? []) {
    if (!c.title) continue;
    const st = statusName(c.status);
    notices.push({
      title: c.title,
      ...(c.window_start !== undefined && { from: c.window_start }),
      ...(c.window_end !== undefined && { to: c.window_end }),
      status: st,
      kind: 'closure',
    });
  }
  for (const n of raw.notices ?? []) {
    if (!n.title) continue;
    notices.push({
      title: n.title,
      ...(n.date !== undefined && { from: n.date }),
      status: statusName(n.type),
      kind: 'notice',
    });
  }

  return {
    upcoming,
    previous: previous.slice(0, 12),
    vehicles: vehicles.slice(-16).reverse(),
    streams: streams.slice(0, 6),
    notices: notices.slice(0, 10),
  };
}

async function fetchPadWeather(spec: SpaceXPadSpec): Promise<SpaceXPadWeather | null> {
  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(spec.lat));
    url.searchParams.set('longitude', String(spec.lon));
    url.searchParams.set(
      'current',
      'temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover',
    );
    url.searchParams.set('hourly', 'precipitation_probability');
    url.searchParams.set('forecast_days', '1');
    url.searchParams.set('timezone', 'GMT');

    const json = (await fetchUpstream(url.toString(), { timeoutMs: 7000 })) as PadMeteoResponse;
    const cur = json?.current;
    if (!cur || typeof cur.temperature_2m !== 'number') return null;

    const hourIdx = new Date().getUTCHours();
    const precip = json.hourly?.precipitation_probability?.[hourIdx] ?? 0;

    return evaluatePadWeather(spec, {
      temperatureC: cur.temperature_2m,
      windKph: cur.wind_speed_10m ?? 0,
      windGustKph: cur.wind_gusts_10m ?? cur.wind_speed_10m ?? 0,
      windDirectionDeg: cur.wind_direction_10m ?? 0,
      cloudCoverPct: cur.cloud_cover ?? 0,
      precipProbability: typeof precip === 'number' ? precip : 0,
      weatherCode: cur.weather_code ?? 0,
      updatedAt: cur.time ? `${cur.time}Z` : new Date().toISOString(),
    });
  } catch {
    return null;
  }
}

export class SpaceXClient {
  private cache = new TtlCache<SpaceXDashboard>(DASHBOARD_TTL_MS, 4);

  constructor(
    private readonly ll2: LL2Client,
    private readonly youtube?: YouTubeLiveClient,
  ) {}

  async dashboard(): Promise<{ data: SpaceXDashboard; ageMs: number }> {
    return this.cache.get('spacex:dashboard', async () => {
      const [upRes, prevRes, starshipRes, ...padRes] = await Promise.allSettled([
        this.ll2.spacexUpcoming(25),
        this.ll2.spacexPrevious(30),
        this.ll2.starshipDashboard(),
        ...SPACEX_PADS.map((p) => fetchPadWeather(p)),
      ]);

      // Never wipe out manifest data on transient LL2 429s: fall back to per-feed lastGood,
      // and if upcoming is still empty, filter SpaceX missions from the global upcoming feed.
      let upcoming =
        upRes.status === 'fulfilled'
          ? upRes.value.data
          : (this.ll2.lastGoodSpacexUpcoming(25)?.data ?? []);

      if (upcoming.length === 0) {
        const globalCached = this.ll2.lastGoodUpcoming(20)?.data;
        if (globalCached) {
          upcoming = globalCached.filter((l) => /spacex/i.test(l.provider.name));
        }
      }

      const recent =
        prevRes.status === 'fulfilled'
          ? prevRes.value.data
          : (this.ll2.lastGoodSpacexPrevious(30)?.data ?? []);

      const starshipRaw =
        starshipRes.status === 'fulfilled'
          ? starshipRes.value.data
          : (this.ll2.lastGoodStarshipDashboard()?.data ?? null);

      const padsWeather: SpaceXPadWeather[] = [];
      for (const r of padRes) {
        if (r.status === 'fulfilled' && r.value !== null) {
          padsWeather.push(r.value);
        }
      }

      // Guard against cache poisoning: never cache an empty manifest when launches failed,
      // and don't silently cache empty `recent` if `spacexPrevious` failed (causes 0/— KPIs).
      if (upcoming.length === 0 && recent.length === 0) {
        throw new Error('spacex: launch manifest feeds unavailable');
      }
      if (prevRes.status === 'rejected' && recent.length === 0 && starshipRaw?.previous?.launches?.length) {
        recent.push(...starshipRaw.previous.launches.map(normalizeLaunch));
      }

      const boosters = buildBoosterFleet(upcoming, recent);
      const stats = computeSpaceXStats(recent, boosters);
      const starship = normalizeStarship(starshipRaw);

      // If LL2 Starship dashboard has no live streams, populate Starbase 24/7 cams via YouTubeLiveClient.
      if (starship.streams.length === 0 && this.youtube) {
        const [nsfRes, labRes] = await Promise.allSettled([
          this.youtube.live('UCSUu1lih2RifWkKtDOJdsBA'),
          this.youtube.live('@LabPadre'),
        ]);
        const fallbackStreams: SpaceXStream[] = [];
        for (const res of [nsfRes, labRes]) {
          if (res.status !== 'fulfilled') continue;
          for (const st of res.value.data.streams ?? []) {
            fallbackStreams.push({
              title: st.title,
              url: `https://www.youtube.com/watch?v=${st.videoId}`,
              videoId: st.videoId,
            });
          }
        }
        starship.streams = fallbackStreams.slice(0, 6);
      }

      return {
        upcoming,
        recent,
        boosters,
        padsWeather,
        stats,
        starship,
        fetchedAt: new Date().toISOString(),
      };
    });
  }

  lastGood(): { data: SpaceXDashboard; ageMs: number } | undefined {
    return this.cache.lastGood('spacex:dashboard');
  }
}

/**
 * The Space Devs (Launch Library 2) proxy + normalizer.
 *
 * Projects detailed LL2 payloads into our shared `Launch` shape (including
 * first-stage booster serials, flight counts, and landing zone/type/outcome)
 * and serves both global upcoming feeds and SpaceX / Starship dedicated feeds.
 */

import type { Launch, LaunchNetPrecision, LaunchStage, Webcast } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

// Respect LL2's 15 req/hr free production tier across all endpoints combined.
const UPCOMING_TTL_MS = 10 * 60_000;
const SPACEX_UPCOMING_TTL_MS = 12 * 60_000;
const DETAIL_TTL_MS = 5 * 60_000;
const PREVIOUS_TTL_MS = 30 * 60_000;
const STARSHIP_TTL_MS = 30 * 60_000;

const LL2_DEV_FALLBACK_BASE = 'https://lldev.thespacedevs.com/2.3.0';
const SPACEX_LSP_ID = 121;

const PRECISION_MAP: Record<string, LaunchNetPrecision> = {
  second: 'Second',
  minute: 'Minute',
  hour: 'Hour',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  year: 'Year',
};

interface LL2Pad {
  name?: string;
  location?: {
    name?: string;
    country_code?: string;
    country?: { alpha_3_code?: string; alpha_2_code?: string };
  };
  latitude?: number | string | null;
  longitude?: number | string | null;
}
interface LL2VidUrl {
  url?: string;
  type?: { name?: string } | string;
  source?: string;
  priority?: number;
  title?: string;
}
interface LL2Image {
  image_url?: string;
  thumbnail_url?: string;
}
interface LL2LauncherStage {
  reused?: boolean | null;
  launcher_flight_number?: number | null;
  launcher?: {
    serial_number?: string | null;
    flights?: number | null;
  } | null;
  landing?: {
    attempt?: boolean | null;
    success?: boolean | null;
    type?: { abbrev?: string; name?: string } | null;
    landing_location?: { abbrev?: string; name?: string } | null;
  } | null;
}
export interface LL2Launch {
  id?: string;
  name?: string;
  net?: string;
  window_start?: string | null;
  window_end?: string | null;
  net_precision?: { name?: string; abbrev?: string } | string;
  status?: { abbrev?: string; name?: string };
  launch_service_provider?: { name?: string; type?: { name?: string } | string };
  rocket?: {
    configuration?: { name?: string; full_name?: string };
    launcher_stage?: LL2LauncherStage[];
  };
  mission?: {
    name?: string;
    description?: string;
    orbit?: { name?: string } | string;
    type?: string;
  };
  pad?: LL2Pad;
  webcast_live?: boolean;
  vid_urls?: LL2VidUrl[];
  vidURLs?: LL2VidUrl[];
  weather_concerns?: string | null;
  image?: LL2Image | string | null;
  url?: string;
  slug?: string;
}
interface LL2UpcomingEnvelope {
  results?: LL2Launch[];
}

export interface LL2StarshipDashboardRaw {
  upcoming?: { launches?: LL2Launch[] };
  previous?: { launches?: LL2Launch[] };
  vehicles?: Array<{
    serial_number?: string;
    status?: { name?: string } | string;
    flights?: number | null;
    details?: string | null;
  }>;
  orbiters?: Array<{
    serial_number?: string;
    status?: { name?: string } | string;
    flights?: number | null;
    details?: string | null;
  }>;
  live_streams?: Array<{
    title?: string;
    url?: string;
  }>;
  road_closures?: Array<{
    title?: string;
    status?: { name?: string } | string;
    window_start?: string;
    window_end?: string;
  }>;
  notices?: Array<{
    title?: string;
    date?: string;
    type?: { name?: string } | string;
  }>;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function pickPrecision(raw: LL2Launch['net_precision']): LaunchNetPrecision {
  const name =
    typeof raw === 'string' ? raw : typeof raw?.name === 'string' ? raw.name : '';
  return PRECISION_MAP[name.toLowerCase()] ?? 'Hour';
}

function pickWebcasts(raw: LL2VidUrl[] | undefined): Webcast[] {
  if (!Array.isArray(raw)) return [];
  const out: Webcast[] = [];
  for (const v of raw) {
    if (!v || typeof v.url !== 'string' || v.url.length === 0) continue;
    const type =
      typeof v.type === 'string'
        ? v.type
        : typeof v.type?.name === 'string'
          ? v.type.name
          : (v.source ?? 'webcast');
    out.push({
      url: v.url,
      type,
      ...(typeof v.title === 'string' && { title: v.title }),
      ...(typeof v.priority === 'number' && { priority: v.priority }),
    });
  }
  out.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  return out;
}

function pickStages(raw: LL2LauncherStage[] | undefined): LaunchStage[] {
  if (!Array.isArray(raw)) return [];
  const out: LaunchStage[] = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    const serialRaw = s.launcher?.serial_number?.trim();
    const serial = serialRaw && !/^unknown/i.test(serialRaw) ? serialRaw : undefined;
    const flightNumber =
      typeof s.launcher_flight_number === 'number' && s.launcher_flight_number > 0
        ? s.launcher_flight_number
        : typeof s.launcher?.flights === 'number' && s.launcher.flights > 0
          ? s.launcher.flights
          : undefined;
    const landingLocation =
      s.landing?.landing_location?.abbrev?.trim() ||
      s.landing?.landing_location?.name?.trim() ||
      undefined;
    const landingType =
      s.landing?.type?.abbrev?.trim() || s.landing?.type?.name?.trim() || undefined;
    const stage: LaunchStage = {
      ...(serial !== undefined && { serial }),
      ...(flightNumber !== undefined && { flightNumber }),
      ...(typeof s.reused === 'boolean' && { reused: s.reused }),
      ...(landingLocation !== undefined && { landingLocation }),
      ...(landingType !== undefined && { landingType }),
      ...(typeof s.landing?.attempt === 'boolean' && { landingAttempt: s.landing.attempt }),
      ...(s.landing?.success !== undefined && { landingSuccess: s.landing.success }),
    };
    if (Object.keys(stage).length > 0) out.push(stage);
  }
  return out;
}

function pickImageUrl(img: LL2Launch['image']): string | undefined {
  if (typeof img === 'string' && img.startsWith('http')) return img;
  if (img && typeof img === 'object') {
    const candidate = img.thumbnail_url ?? img.image_url;
    if (typeof candidate === 'string' && candidate.startsWith('http')) return candidate;
  }
  return undefined;
}

function pickCanonicalUrl(src: LL2Launch): string | undefined {
  if (typeof src.slug === 'string' && src.slug.length > 0) {
    return `https://nextspaceflight.com/launches/details/?search=${encodeURIComponent(src.name ?? src.slug)}`;
  }
  if (typeof src.url === 'string' && src.url.length > 0 && !src.url.includes('/2.3.0/launches/')) {
    return src.url;
  }
  if (typeof src.id === 'string' && src.id.length > 0) {
    return `https://thespacedevs.com/launch/${src.id}`;
  }
  return src.url;
}

export function normalizeLaunch(src: LL2Launch): Launch {
  const provider = src.launch_service_provider?.name ?? 'Unknown';
  const providerType =
    typeof src.launch_service_provider?.type === 'string'
      ? src.launch_service_provider.type
      : src.launch_service_provider?.type?.name;
  const rocketName =
    src.rocket?.configuration?.full_name ?? src.rocket?.configuration?.name ?? 'Unknown rocket';
  const orbit =
    typeof src.mission?.orbit === 'string'
      ? src.mission.orbit
      : src.mission?.orbit?.name;
  const countryCode =
    src.pad?.location?.country_code ??
    src.pad?.location?.country?.alpha_3_code ??
    src.pad?.location?.country?.alpha_2_code;
  const rawVids = Array.isArray(src.vid_urls) ? src.vid_urls : src.vidURLs;
  const stages = pickStages(src.rocket?.launcher_stage);
  const imageUrl = pickImageUrl(src.image);
  const canonicalUrl = pickCanonicalUrl(src);

  return {
    id: src.id ?? 'unknown',
    name: src.name ?? 'Unnamed launch',
    net: src.net ?? new Date().toISOString(),
    netPrecision: pickPrecision(src.net_precision),
    ...(typeof src.window_start === 'string' && src.window_start.length > 0 && { windowStart: src.window_start }),
    ...(typeof src.window_end === 'string' && src.window_end.length > 0 && { windowEnd: src.window_end }),
    status: {
      abbrev: src.status?.abbrev ?? 'TBD',
      name: src.status?.name ?? 'To Be Determined',
    },
    provider: {
      name: provider,
      ...(providerType !== undefined && { type: providerType }),
    },
    rocket: { name: rocketName },
    ...(stages.length > 0 && { stages }),
    ...(src.mission && {
      mission: {
        ...(src.mission.name !== undefined && { name: src.mission.name }),
        ...(src.mission.description !== undefined && { description: src.mission.description }),
        ...(orbit !== undefined && { orbit }),
        ...(src.mission.type !== undefined && { type: src.mission.type }),
      },
    }),
    pad: (() => {
      const lat = asNumber(src.pad?.latitude);
      const lon = asNumber(src.pad?.longitude);
      return {
        name: src.pad?.name ?? 'Unknown pad',
        ...(src.pad?.location?.name !== undefined && { locationName: src.pad.location.name }),
        ...(countryCode !== undefined && { countryCode }),
        ...(lat !== undefined && { latitude: lat }),
        ...(lon !== undefined && { longitude: lon }),
      };
    })(),
    webcastLive: src.webcast_live === true,
    webcasts: pickWebcasts(rawVids),
    ...(typeof src.weather_concerns === 'string' && src.weather_concerns.length > 0 && {
      weatherConcerns: src.weather_concerns,
    }),
    ...(imageUrl !== undefined && { imageUrl }),
    ...(canonicalUrl !== undefined && { url: canonicalUrl }),
  };
}

export class LL2Client {
  private upcomingCache = new TtlCache<Launch[]>(UPCOMING_TTL_MS, 20);
  private spacexUpcomingCache = new TtlCache<Launch[]>(SPACEX_UPCOMING_TTL_MS, 10);
  private previousCache = new TtlCache<Launch[]>(PREVIOUS_TTL_MS, 20);
  private detailCache = new TtlCache<Launch>(DETAIL_TTL_MS, 100);
  private starshipCache = new TtlCache<LL2StarshipDashboardRaw>(STARSHIP_TTL_MS, 4);

  constructor(private readonly base: string) {}

  /**
   * Fetch from configured LL2_BASE, automatically failing over to the
   * rate-limit-free `lldev.thespacedevs.com` mirror if prod returns 429 or 5xx.
   */
  private async fetchLL2<T>(path: string, timeoutMs = 10_000): Promise<T> {
    try {
      return (await fetchUpstream(`${this.base}${path}`, { timeoutMs })) as T;
    } catch (err) {
      const status = err instanceof UpstreamError ? err.status : undefined;
      const canFallback =
        !this.base.includes('lldev.thespacedevs.com') &&
        (status === 429 || (status !== undefined && status >= 500) || status === undefined);
      if (!canFallback) throw err;
      return (await fetchUpstream(`${LL2_DEV_FALLBACK_BASE}${path}`, { timeoutMs })) as T;
    }
  }

  async upcoming(limit = 20): Promise<{ data: Launch[]; ageMs: number }> {
    const key = `upcoming:${limit}`;
    return this.upcomingCache.get(key, async () => {
      const json = await this.fetchLL2<LL2UpcomingEnvelope>(
        `/launches/upcoming/?limit=${limit}&mode=detailed`,
      );
      const results = Array.isArray(json.results) ? json.results : [];
      return results.map(normalizeLaunch);
    });
  }

  async spacexUpcoming(limit = 25): Promise<{ data: Launch[]; ageMs: number }> {
    const key = `spacex:upcoming:${limit}`;
    return this.spacexUpcomingCache.get(key, async () => {
      const json = await this.fetchLL2<LL2UpcomingEnvelope>(
        `/launches/upcoming/?lsp__id=${SPACEX_LSP_ID}&limit=${limit}&mode=detailed`,
      );
      const results = Array.isArray(json.results) ? json.results : [];
      return results.map(normalizeLaunch);
    });
  }

  async spacexPrevious(limit = 30): Promise<{ data: Launch[]; ageMs: number }> {
    const key = `spacex:previous:${limit}`;
    return this.previousCache.get(key, async () => {
      const json = await this.fetchLL2<LL2UpcomingEnvelope>(
        `/launches/previous/?lsp__id=${SPACEX_LSP_ID}&limit=${limit}&mode=detailed`,
      );
      const results = Array.isArray(json.results) ? json.results : [];
      return results.map(normalizeLaunch);
    });
  }

  async starshipDashboard(): Promise<{ data: LL2StarshipDashboardRaw; ageMs: number }> {
    return this.starshipCache.get('starship:dashboard', async () => {
      return this.fetchLL2<LL2StarshipDashboardRaw>('/dashboard/starship/');
    });
  }

  async detail(id: string): Promise<{ data: Launch; ageMs: number }> {
    if (!/^[A-Za-z0-9-]{4,}$/.test(id)) {
      throw new UpstreamError(`invalid launch id`, 400);
    }
    const key = `detail:${id}`;
    return this.detailCache.get(key, async () => {
      const json = await this.fetchLL2<LL2Launch>(`/launches/${id}/?mode=detailed`);
      return normalizeLaunch(json);
    });
  }

  lastGoodUpcoming(limit = 20): { data: Launch[]; ageMs: number } | undefined {
    return this.upcomingCache.lastGood(`upcoming:${limit}`);
  }

  lastGoodSpacexUpcoming(limit = 25): { data: Launch[]; ageMs: number } | undefined {
    return this.spacexUpcomingCache.lastGood(`spacex:upcoming:${limit}`);
  }

  lastGoodSpacexPrevious(limit = 30): { data: Launch[]; ageMs: number } | undefined {
    return this.previousCache.lastGood(`spacex:previous:${limit}`);
  }

  lastGoodStarshipDashboard(): { data: LL2StarshipDashboardRaw; ageMs: number } | undefined {
    return this.starshipCache.lastGood('starship:dashboard');
  }

  lastGoodDetail(id: string): { data: Launch; ageMs: number } | undefined {
    return this.detailCache.lastGood(`detail:${id}`);
  }
}

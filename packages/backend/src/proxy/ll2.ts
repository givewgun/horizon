/**
 * The Space Devs (Launch Library 2) proxy + normalizer.
 *
 * Upstream returns a `detailed` shape that's bigger than we want to ship to the
 * browser. `normalizeLaunch` projects it to the shared `Launch` type and is
 * the only thing the frontend ever sees, so any LL2 field rename only touches
 * this file.
 *
 * Supports both LL2 v2.3.0 (`vid_urls`, `image.image_url`) and legacy v2.2
 * (`vidURLs`, string `image`) schemas transparently.
 */

import type { Launch, LaunchNetPrecision, Webcast } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

const UPCOMING_TTL_MS = 60_000;
const DETAIL_TTL_MS = 30_000;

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
  location?: { name?: string; country_code?: string; country?: { alpha_3_code?: string; alpha_2_code?: string } };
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
interface LL2Launch {
  id?: string;
  name?: string;
  net?: string;
  window_start?: string | null;
  window_end?: string | null;
  net_precision?: { name?: string; abbrev?: string } | string;
  status?: { abbrev?: string; name?: string };
  launch_service_provider?: { name?: string; type?: { name?: string } | string };
  rocket?: { configuration?: { name?: string; full_name?: string } };
  mission?: {
    name?: string;
    description?: string;
    orbit?: { name?: string } | string;
    type?: string;
  };
  pad?: LL2Pad;
  webcast_live?: boolean;
  /** LL2 v2.3.0 snake_case field */
  vid_urls?: LL2VidUrl[];
  /** LL2 v2.2 legacy camelCase field */
  vidURLs?: LL2VidUrl[];
  weather_concerns?: string | null;
  image?: LL2Image | string | null;
  url?: string;
  slug?: string;
}
interface LL2UpcomingEnvelope {
  results?: LL2Launch[];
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
  // Lower priority number = higher importance in LL2.
  out.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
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
  // LL2's `url` field points to the API JSON endpoint in v2.3.0; prefer human web page if slug present.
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
  private detailCache = new TtlCache<Launch>(DETAIL_TTL_MS, 100);

  constructor(private readonly base: string) {}

  async upcoming(limit = 20): Promise<{ data: Launch[]; ageMs: number }> {
    const key = `upcoming:${limit}`;
    return this.upcomingCache.get(key, async () => {
      const json = (await fetchUpstream(
        `${this.base}/launches/upcoming/?limit=${limit}&mode=detailed`,
      )) as LL2UpcomingEnvelope;
      const results = Array.isArray(json.results) ? json.results : [];
      return results.map(normalizeLaunch);
    });
  }

  async detail(id: string): Promise<{ data: Launch; ageMs: number }> {
    if (!/^[A-Za-z0-9-]{4,}$/.test(id)) {
      throw new UpstreamError(`invalid launch id`, 400);
    }
    const key = `detail:${id}`;
    return this.detailCache.get(key, async () => {
      const json = (await fetchUpstream(
        `${this.base}/launches/${id}/?mode=detailed`,
      )) as LL2Launch;
      return normalizeLaunch(json);
    });
  }

  lastGoodUpcoming(limit = 20): { data: Launch[]; ageMs: number } | undefined {
    return this.upcomingCache.lastGood(`upcoming:${limit}`);
  }

  lastGoodDetail(id: string): { data: Launch; ageMs: number } | undefined {
    return this.detailCache.lastGood(`detail:${id}`);
  }
}

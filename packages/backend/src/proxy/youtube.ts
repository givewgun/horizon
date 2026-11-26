/**
 * YouTube live-stream & 24/7 global webcam resolver.
 *
 * Strictly verifies that a broadcast is ACTIVELY live and embeddable before
 * returning a videoId — never falls back to arbitrary `videoId` regex matches
 * on non-live channel home pages (which previously played random/offline videos).
 */

import type { LiveCamCategory, LiveCamera, LiveWebcamFeed } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { UpstreamError } from './http.js';

const LIVE_TTL_MS = 60_000;
const WEBCAM_CATALOG_TTL_MS = 10 * 60_000;

export interface ExtractedStream {
  videoId: string;
  title: string;
}

export interface LiveLookup {
  /** YouTube video id of the primary active live broadcast, or null if offline. */
  videoId: string | null;
  /** Title of the active live broadcast, if live. */
  title?: string;
  /** Convenience boolean for the route's JSON payload. */
  isLive: boolean;
  /** All currently active live streams on this channel (for multi-cam channels like NSF/LabPadre/NASA). */
  streams?: ExtractedStream[];
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface PlayerResponseShape {
  playabilityStatus?: {
    status?: string;
    playableInEmbed?: boolean;
  };
  videoDetails?: {
    videoId?: string;
    title?: string;
    channelId?: string;
    isLive?: boolean;
    isUpcoming?: boolean;
  };
}

/**
 * Strictly parse `ytInitialPlayerResponse` from a `/live` page.
 * Returns `{ videoId, title }` ONLY when the video is actively live, playable,
 * embeddable, not an upcoming premiere, and (if a channelId is provided) belongs
 * to that exact channel.
 */
export function extractActiveLiveStream(
  html: string,
  expectedChannelId?: string,
): ExtractedStream | null {
  const m = html.match(/var ytInitialPlayerResponse = (\{[\s\S]*?\});/);
  if (!m?.[1]) return null;
  let parsed: PlayerResponseShape;
  try {
    parsed = JSON.parse(m[1]) as PlayerResponseShape;
  } catch {
    return null;
  }

  const ps = parsed.playabilityStatus;
  const vd = parsed.videoDetails;
  if (!ps || !vd) return null;
  if (ps.status !== 'OK') return null;
  if (ps.playableInEmbed === false) return null;
  if (vd.isLive !== true || vd.isUpcoming === true) return null;
  if (typeof vd.videoId !== 'string' || !/^[\w-]{11}$/.test(vd.videoId)) return null;
  if (
    expectedChannelId &&
    expectedChannelId.startsWith('UC') &&
    vd.channelId &&
    vd.channelId !== expectedChannelId
  ) {
    return null;
  }

  return {
    videoId: vd.videoId,
    title: typeof vd.title === 'string' && vd.title.trim().length > 0 ? vd.title.trim() : 'Live Broadcast',
  };
}

/** Convenience wrapper returning only the verified live videoId (or null). */
export function extractActiveLiveVideoId(
  html: string,
  expectedChannelId?: string,
): string | null {
  return extractActiveLiveStream(html, expectedChannelId)?.videoId ?? null;
}

/**
 * Extract all actively live streams from a YouTube `/<channel>/streams` HTML page.
 * Handles both modern `lockupViewModel` and legacy `videoRenderer` schemas.
 */
export function extractLiveStreamsFromPage(html: string): ExtractedStream[] {
  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!m?.[1]) return [];
  let root: unknown;
  try {
    root = JSON.parse(m[1]);
  } catch {
    return [];
  }

  const out: ExtractedStream[] = [];
  const seen = new Set<string>();

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;

    if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
      const vm = obj.lockupViewModel as Record<string, unknown>;
      const id = vm.contentId;
      if (typeof id === 'string' && /^[\w-]{11}$/.test(id) && !seen.has(id)) {
        const serialized = JSON.stringify(vm);
        const isLive =
          (serialized.includes('watching') || serialized.includes('"LIVE"')) &&
          !serialized.includes('"UPCOMING"');
        if (isLive) {
          seen.add(id);
          const meta = vm.metadata as
            | { lockupMetadataViewModel?: { title?: { content?: string } } }
            | undefined;
          const title = meta?.lockupMetadataViewModel?.title?.content?.trim() || 'Live Camera';
          out.push({ videoId: id, title });
        }
      }
      return;
    }

    if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
      const vr = obj.videoRenderer as Record<string, unknown>;
      const id = vr.videoId;
      if (typeof id === 'string' && /^[\w-]{11}$/.test(id) && !seen.has(id)) {
        const serialized = JSON.stringify(vr);
        const isLive =
          (serialized.includes('watching') || serialized.includes('"LIVE"')) &&
          !serialized.includes('"UPCOMING"');
        if (isLive) {
          seen.add(id);
          const titleObj = vr.title as { runs?: Array<{ text?: string }> } | undefined;
          const title =
            titleObj?.runs
              ?.map((r) => r.text ?? '')
              .join('')
              .trim() || 'Live Camera';
          out.push({ videoId: id, title });
        }
      }
      return;
    }

    for (const v of Object.values(obj)) walk(v);
  };

  walk(root);
  return out;
}

export interface SearchLiveResult {
  videoId: string;
  title: string;
  channel: string;
}

/**
 * Extract actively live broadcast results from a YouTube search page filtered
 * with `sp=EgJAAQ%253D%253D` ("Live now"). Rejects upcoming/non-live items.
 */
export function extractLiveSearchResults(html: string): SearchLiveResult[] {
  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!m?.[1]) return [];
  let root: unknown;
  try {
    root = JSON.parse(m[1]);
  } catch {
    return [];
  }

  const out: SearchLiveResult[] = [];
  const seen = new Set<string>();

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
      const vr = obj.videoRenderer as Record<string, unknown>;
      const id = vr.videoId;
      if (typeof id === 'string' && /^[\w-]{11}$/.test(id) && !seen.has(id)) {
        const badgeStr =
          JSON.stringify(vr.badges ?? []) + JSON.stringify(vr.thumbnailOverlays ?? []);
        const isLive =
          (badgeStr.includes('"LIVE"') || badgeStr.includes('BADGE_STYLE_TYPE_LIVE_NOW')) &&
          !badgeStr.includes('"UPCOMING"');
        if (isLive) {
          seen.add(id);
          const titleObj = vr.title as { runs?: Array<{ text?: string }> } | undefined;
          const ownerObj = vr.ownerText as { runs?: Array<{ text?: string }> } | undefined;
          const title =
            titleObj?.runs
              ?.map((r) => r.text ?? '')
              .join('')
              .trim() || 'Live Webcam';
          const channel =
            ownerObj?.runs
              ?.map((r) => r.text ?? '')
              .join('')
              .trim() || 'Live Cam';
          out.push({ videoId: id, title, channel });
        }
      }
      return;
    }
    for (const v of Object.values(obj)) walk(v);
  };

  walk(root);
  return out;
}

const MAJOR_CITY_QUERIES: Record<string, string[]> = {
  thailand: ['Bangkok live webcam', 'Phuket Pattaya Samui Chiang Mai live cam'],
  japan: ['Tokyo Shibuya Shinjuku live webcam', 'Osaka Kyoto Fuji live webcam'],
  'united states': ['New York Times Square live webcam', 'Miami Los Angeles live webcam'],
  usa: ['New York Times Square live webcam', 'Miami Los Angeles live webcam'],
  'united kingdom': ['London live webcam', 'Edinburgh UK live webcam'],
  uk: ['London live webcam', 'Edinburgh UK live webcam'],
  france: ['Paris Eiffel Tower live webcam', 'Nice Marseille France live webcam'],
  germany: ['Berlin Munich live webcam', 'Hamburg Frankfurt live webcam'],
  italy: ['Venice Rome live webcam', 'Milan Naples Italy live webcam'],
  iceland: ['Reykjavik Iceland live webcam', 'Iceland aurora volcano live cam'],
  singapore: ['Singapore Marina Bay live webcam', 'Singapore live camera'],
  'south korea': ['Seoul live webcam', 'Busan Korea live webcam'],
  australia: ['Sydney Harbour live webcam', 'Melbourne Gold Coast live webcam'],
};

const CAM_KEEP_RE = /cam|webcam|live|beach|street|river|city|harbour|harbor|skyline|view|road|square|bay|bridge|station|airport|walk|4k|hd|soi|sukhumvit|samui|phuket|bangkok|pattaya|phangan|chiang/i;
const CAM_SPAM_RE = /news\s*anchor|podcast|talk\s*show|forex|crypto|trading|bitcoin|gaming|valorant|minecraft|fortnite|lofi\s*hip\s*hop\s*radio|asmr|prayer|sermon/i;

interface WebcamSourceSpec {
  handle: string;
  source: string;
  region: string;
  category: LiveCamCategory;
  maxItems: number;
  includePattern?: RegExp;
  excludePattern?: RegExp;
}

const LIVE_CAM_SOURCES: readonly WebcamSourceSpec[] = [
  {
    handle: '@SkylineWebcams',
    source: 'SkylineWebcams',
    region: 'Global Cities',
    category: 'cities',
    maxItems: 4,
  },
  {
    handle: '@EarthCam',
    source: 'EarthCam',
    region: 'Americas & Europe',
    category: 'cities',
    maxItems: 6,
  },
  {
    handle: '@tbsnewsdig',
    source: 'TBS Tokyo Cams',
    region: 'Tokyo, Japan',
    category: 'asia',
    maxItems: 4,
    includePattern: /ライブカメラ|shinjuku|shibuya|haneda|tokyo|airport|fuji|camera/i,
  },
  {
    handle: '@weathernews',
    source: 'Weathernews',
    region: 'Alaska / Japan',
    category: 'aurora',
    maxItems: 3,
    includePattern: /オーロラ|aurora|alaska|地震|earthquake|weather|sky/i,
  },
  {
    handle: '@NASA',
    source: 'NASA ISS',
    region: 'Low Earth Orbit',
    category: 'space',
    maxItems: 2,
  },
  {
    handle: '@NASASpaceflight',
    source: 'NASASpaceflight',
    region: 'Starbase & Space Coast',
    category: 'space',
    maxItems: 3,
  },
  {
    handle: '@LabPadre',
    source: 'LabPadre',
    region: 'Starbase TX & KSC',
    category: 'space',
    maxItems: 3,
  },
];

function channelBaseUrl(channelOrHandle: string): string {
  if (channelOrHandle.startsWith('@')) {
    return `https://www.youtube.com/${channelOrHandle}`;
  }
  return `https://www.youtube.com/channel/${channelOrHandle}`;
}

export class YouTubeLiveClient {
  private cache = new TtlCache<LiveLookup>(LIVE_TTL_MS, 50);
  private camsCache = new TtlCache<LiveCamera[]>(WEBCAM_CATALOG_TTL_MS, 4);
  private countryCamsCache = new TtlCache<LiveCamera[]>(WEBCAM_CATALOG_TTL_MS, 40);

  async live(channelOrHandle: string): Promise<{ data: LiveLookup; ageMs: number }> {
    if (!/^(@[A-Za-z0-9._-]{2,40}|[A-Za-z0-9_-]{10,40})$/.test(channelOrHandle)) {
      throw new UpstreamError('invalid YouTube channel id or handle', 400);
    }
    return this.cache.get(`yt:${channelOrHandle}`, async () => {
      const base = channelBaseUrl(channelOrHandle);
      const headers = {
        'User-Agent': UA,
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: 'CONSENT=YES+1',
      };

      const [liveRes, streamsRes] = await Promise.allSettled([
        fetch(`${base}/live`, { headers, redirect: 'follow', signal: AbortSignal.timeout(7000) }),
        fetch(`${base}/streams`, { headers, redirect: 'follow', signal: AbortSignal.timeout(7000) }),
      ]);

      let primary: ExtractedStream | null = null;
      if (liveRes.status === 'fulfilled' && liveRes.value.ok) {
        const html = await liveRes.value.text();
        primary = extractActiveLiveStream(html, channelOrHandle);
      }

      let streams: ExtractedStream[] = [];
      if (streamsRes.status === 'fulfilled' && streamsRes.value.ok) {
        const html = await streamsRes.value.text();
        streams = extractLiveStreamsFromPage(html).slice(0, 6);
      }

      // Merge primary + streams deduplicated so multi-stream channels expose all active feeds.
      const merged: ExtractedStream[] = [];
      const seen = new Set<string>();
      if (primary) {
        merged.push(primary);
        seen.add(primary.videoId);
      }
      for (const s of streams) {
        if (!seen.has(s.videoId)) {
          merged.push(s);
          seen.add(s.videoId);
        }
      }

      const chosen = merged[0] ?? null;
      return {
        videoId: chosen?.videoId ?? null,
        ...(chosen?.title !== undefined && { title: chosen.title }),
        isLive: chosen !== null,
        ...(merged.length > 0 && { streams: merged }),
      };
    });
  }

  lastGood(channelOrHandle: string): { data: LiveLookup; ageMs: number } | undefined {
    return this.cache.lastGood(`yt:${channelOrHandle}`);
  }

  async liveWebcams(): Promise<{ data: LiveCamera[]; ageMs: number }> {
    return this.camsCache.get('yt:live-webcams', async () => {
      const results = await Promise.allSettled(
        LIVE_CAM_SOURCES.map(async (spec) => {
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), 8000);
          try {
            const res = await fetch(`https://www.youtube.com/${spec.handle}/streams`, {
              headers: {
                'User-Agent': UA,
                'Accept-Language': 'en-US,en;q=0.9',
                Cookie: 'CONSENT=YES+1',
              },
              signal: ac.signal,
            });
            if (!res.ok) return [] as LiveCamera[];
            const html = await res.text();
            const extracted = extractLiveStreamsFromPage(html);
            const filtered = extracted.filter((e) => {
              if (spec.includePattern && !spec.includePattern.test(e.title)) return false;
              if (spec.excludePattern && spec.excludePattern.test(e.title)) return false;
              return true;
            });
            return filtered.slice(0, spec.maxItems).map<LiveCamera>((item) => ({
              id: `yt-${item.videoId}`,
              videoId: item.videoId,
              title: item.title,
              source: spec.source,
              region: spec.region,
              category: spec.category,
              thumbnailUrl: `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`,
              watchUrl: `https://www.youtube.com/watch?v=${item.videoId}`,
            }));
          } finally {
            clearTimeout(timer);
          }
        }),
      );

      const seen = new Set<string>();
      const out: LiveCamera[] = [];
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        for (const cam of r.value) {
          if (seen.has(cam.videoId)) continue;
          seen.add(cam.videoId);
          out.push(cam);
        }
      }
      if (out.length === 0) {
        throw new UpstreamError('no live webcams resolved');
      }
      return out;
    });
  }

  lastGoodWebcams(): { data: LiveCamera[]; ageMs: number } | undefined {
    return this.camsCache.lastGood('yt:live-webcams');
  }

  /**
   * Resolve live 24/7 city/beach/street webcams for any country (e.g. Thailand:
   * Bangkok, Koh Samui, Koh Phangan, Phuket, Pattaya, Chiang Mai; or major cities
   * in whichever country the observer is currently viewing).
   */
  async countryWebcams(country: string, city?: string): Promise<LiveCamera[]> {
    const cleanCountry = country.trim() || 'Thailand';
    const cleanCity = city?.trim() ?? '';
    const key = `yt:country:${cleanCountry.toLowerCase()}:${cleanCity.toLowerCase()}`;

    const res = await this.countryCamsCache.get(key, async () => {
      const preset = MAJOR_CITY_QUERIES[cleanCountry.toLowerCase()];
      const queries = preset
        ? preset
        : [
            cleanCity ? `${cleanCity} ${cleanCountry} live webcam` : `${cleanCountry} live webcam`,
            `${cleanCountry} city live camera`,
          ];

      const results = await Promise.allSettled(
        queries.map(async (q) => {
          const url =
            `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgJAAQ%253D%253D`;
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), 8000);
          try {
            const r = await fetch(url, {
              headers: {
                'User-Agent': UA,
                'Accept-Language': 'en-US,en;q=0.9',
                Cookie: 'CONSENT=YES+1',
              },
              signal: ac.signal,
            });
            if (!r.ok) return [] as SearchLiveResult[];
            return extractLiveSearchResults(await r.text());
          } finally {
            clearTimeout(timer);
          }
        }),
      );

      const seen = new Set<string>();
      const out: LiveCamera[] = [];
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        for (const item of r.value) {
          if (seen.has(item.videoId)) continue;
          if (CAM_SPAM_RE.test(item.title)) continue;
          if (!CAM_KEEP_RE.test(item.title) && !CAM_KEEP_RE.test(item.channel)) continue;
          seen.add(item.videoId);
          out.push({
            id: `yt-${item.videoId}`,
            videoId: item.videoId,
            title: item.title,
            source: item.channel,
            region: cleanCountry,
            category: 'local',
            thumbnailUrl: `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`,
            watchUrl: `https://www.youtube.com/watch?v=${item.videoId}`,
          });
          if (out.length >= 10) break;
        }
        if (out.length >= 10) break;
      }
      return out;
    });

    return res.data;
  }

  /** Combined feed: country-specific major city live cams first, followed by global 24/7 cams. */
  async liveWebcamFeed(country = 'Thailand', city?: string): Promise<{ data: LiveWebcamFeed; ageMs: number }> {
    const cleanCountry = country.trim() || 'Thailand';
    const [localRes, globalRes] = await Promise.allSettled([
      this.countryWebcams(cleanCountry, city),
      this.liveWebcams(),
    ]);

    const localCams = localRes.status === 'fulfilled' ? localRes.value : [];
    const globalCams = globalRes.status === 'fulfilled' ? globalRes.value.data : [];
    const ageMs = globalRes.status === 'fulfilled' ? globalRes.value.ageMs : 0;

    const seen = new Set<string>();
    const merged: LiveCamera[] = [];
    for (const c of [...localCams, ...globalCams]) {
      if (seen.has(c.videoId)) continue;
      seen.add(c.videoId);
      merged.push(c);
    }

    if (merged.length === 0) {
      throw new UpstreamError('no live webcams resolved');
    }

    return {
      data: {
        country: cleanCountry,
        cameras: merged,
        fetchedAt: new Date().toISOString(),
      },
      ageMs,
    };
  }
}

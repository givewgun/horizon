/**
 * YouTube live-stream & 24/7 global webcam resolver.
 *
 * Supports:
 *   1. Single-channel `/channel/<CID>/live` detection (for LiveStreams tabs)
 *   2. Multi-stream `/<@handle>/streams` extraction parsing YouTube's modern
 *      `lockupViewModel` + legacy `videoRenderer` JSON trees so 24/7 multi-cam
 *      networks (EarthCam, SkylineWebcams, TBS Tokyo, Weathernews Aurora, NASA,
 *      NSF, LabPadre) always resolve to actively-live videoIds with zero API key.
 */

import type { LiveCamCategory, LiveCamera } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { UpstreamError } from './http.js';

const LIVE_TTL_MS = 60_000;
const WEBCAM_CATALOG_TTL_MS = 10 * 60_000;

export interface LiveLookup {
  /** YouTube video id of the current live broadcast, or null if the channel is not live. */
  videoId: string | null;
  /** Convenience boolean for the route's JSON payload. */
  isLive: boolean;
}

export interface ExtractedStream {
  videoId: string;
  title: string;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export function extractActiveLiveVideoId(html: string, finalUrl = ''): string | null {
  const isUpcoming = /"isUpcoming"\s*:\s*true/.test(html);
  const activelyLive =
    /"isLiveNow"\s*:\s*true/.test(html) ||
    (/"isLive"\s*:\s*true/.test(html) && !isUpcoming);

  if (!activelyLive) return null;

  const idFromUrl = finalUrl.match(/[?&]v=([\w-]{11})/);
  if (idFromUrl) return idFromUrl[1]!;

  const canonical = html.match(
    /<link\s+rel="canonical"\s+href="https?:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})/i,
  );
  if (canonical) return canonical[1]!;

  const og = html.match(
    /<meta\s+property="og:url"\s+content="https?:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})/i,
  );
  if (og) return og[1]!;

  const idMatch = html.match(/"videoId"\s*:\s*"([\w-]{11})"/);
  return idMatch ? idMatch[1]! : null;
}

/**
 * Extract all actively live streams from a YouTube `/@handle/streams` HTML page.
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

interface WebcamSourceSpec {
  handle: string;
  source: string;
  region: string;
  category: LiveCamCategory;
  maxItems: number;
  /** Optional regex to keep only actual webcam/live-view streams (skip studio news desks). */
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

export class YouTubeLiveClient {
  private cache = new TtlCache<LiveLookup>(LIVE_TTL_MS, 50);
  private camsCache = new TtlCache<LiveCamera[]>(WEBCAM_CATALOG_TTL_MS, 4);

  async live(channelId: string): Promise<{ data: LiveLookup; ageMs: number }> {
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(channelId)) {
      throw new UpstreamError('invalid YouTube channel id', 400);
    }
    return this.cache.get(`yt:${channelId}`, async () => {
      const url = `https://www.youtube.com/channel/${channelId}/live`;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 7000);
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': UA,
            'Accept-Language': 'en-US,en;q=0.9',
            Cookie: 'CONSENT=YES+1',
          },
          redirect: 'follow',
          signal: ac.signal,
        });
        if (!res.ok) {
          throw new UpstreamError(`youtube ${res.status}`, res.status, url);
        }
        const finalUrl = res.url;
        const html = await res.text();
        const videoId = extractActiveLiveVideoId(html, finalUrl);
        return { videoId, isLive: !!videoId };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  lastGood(channelId: string): { data: LiveLookup; ageMs: number } | undefined {
    return this.cache.lastGood(`yt:${channelId}`);
  }

  /**
   * Resolve actively-live 24/7 global city, Tokyo, Aurora, and Space cameras
   * dynamically from YouTube's `/streams` pages. Never returns dead/stale IDs.
   */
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
}

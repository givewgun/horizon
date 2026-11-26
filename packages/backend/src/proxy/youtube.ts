/**
 * Resolve the *current* live video id for a YouTube channel by scraping its
 * `/live` page server-side.
 *
 * Guards against false positives from scheduled upcoming premieres (`isUpcoming: true`)
 * so we only report `isLive: true` when a broadcast is actively streaming.
 */

import { TtlCache } from './cache.js';
import { UpstreamError } from './http.js';

const TTL_MS = 60_000;

export interface LiveLookup {
  /** YouTube video id of the current live broadcast, or null if the channel is not live. */
  videoId: string | null;
  /** Convenience boolean for the route's JSON payload. */
  isLive: boolean;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export function extractActiveLiveVideoId(html: string, finalUrl = ''): string | null {
  // Reject scheduled-but-not-yet-live premieres/streams.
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

export class YouTubeLiveClient {
  private cache = new TtlCache<LiveLookup>(TTL_MS, 50);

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
}
